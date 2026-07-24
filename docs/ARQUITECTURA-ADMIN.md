# Arquitectura del panel de administración

Documento técnico. Explica **cómo** está montado el sistema y, sobre todo, **por qué**
está montado así. El contrato de datos (`docs/CONTRATO-DATOS.md`) es normativo; este
documento no lo contradice, lo desarrolla.

---

## 1. Vista general

```
┌──────────────────────────────────────────────────────────────────────┐
│  NAVEGADOR DE UNA VISITANTE            (dominio público, sin login)  │
│                                                                      │
│  index.html                                                          │
│      │  ES modules nativos, sin SDK, sin bundler                     │
│      ▼                                                               │
│  js/public/schedule-data.js                                          │
│      │                                                               │
│      ├─(1)─► GET publication_versions where is_current  ──────────┐  │
│      │        (PostgREST + anon key, solo lectura)                │  │
│      │                                                            │  │
│      └─(2)─► data/horario-publicado.json   ← fallback estático    │  │
│               versionado en el repo, si (1) falla o no hay red    │  │
└───────────────────────────────────────────────────────────────────┼──┘
                                                                    │
                                    ┌───────────────────────────────▼──────┐
                                    │  SUPABASE (PostgreSQL + PostgREST)   │
                                    │                                      │
                                    │  Tablas de trabajo (borrador):       │
                                    │    practices · teachers              │
                                    │    recurring_classes                 │
                                    │    schedule_exceptions               │
                                    │    closures · events                 │
                                    │                                      │
                                    │  Tabla publicada (solo lectura       │
                                    │  para anónimos):                     │
                                    │    publication_versions.snapshot     │
                                    │                                      │
                                    │  audit_log · profiles                │
                                    │                                      │
                                    │  RLS activo en TODAS las tablas      │
                                    └───────────────▲──────────────────────┘
                                                    │
                                                    │ sesión autenticada
                                                    │ (JWT de Supabase Auth)
┌───────────────────────────────────────────────────┼──────────────────┐
│  NAVEGADOR DE LA PROPIETARIA          (/admin/, mismo dominio)       │
│                                                                      │
│  admin/index.html                                                    │
│      │  + @supabase/supabase-js desde CDN (SOLO aquí)                │
│      ▼                                                               │
│  js/admin/*.js  ──►  ScheduleRepository                              │
│                        ├── SupabaseScheduleRepository  (producción)  │
│                        └── LocalScheduleRepository     (demo local)  │
│                                                                      │
│  js/shared/schedule-core.js  ← lógica pura compartida con el público │
└──────────────────────────────────────────────────────────────────────┘
```

Flujo completo de un cambio:

```
La propietaria edita en /admin/
        │
        ▼
  escribe en las tablas de trabajo (esto es el BORRADOR: nadie lo ve todavía)
        │
        ▼
  pulsa «Publicar»
        │
        ▼
  buildSnapshot() expande el horario a sesiones concretas
        │
        ▼
  INSERT en publication_versions (snapshot jsonb, is_current = true)
        │
        ▼
  la web pública sirve ese snapshot en la siguiente carga
```

---

## 2. Decisiones de diseño (y por qué)

### 2.1 Recurrencia + excepciones, no sesiones materializadas

**Decisión:** la base de datos guarda la *regla* (`recurring_classes`), no las sesiones.
Las sesiones se generan al vuelo con `expandSchedule()` dentro de una ventana de fechas.

**Alternativa descartada:** materializar una fila por cada sesión futura (por ejemplo,
un año por delante).

**Por qué:**

- *Coste de un cambio.* Cambiar la hora de «Yin, jueves 18:30» a 19:00 es un `UPDATE`
  de una fila. Con sesiones materializadas serían ~52 filas, y habría que decidir qué
  hacer con las ya pasadas.
- *Horizonte infinito.* Una serie sin `end_date` no tiene número de filas conocido.
  Materializar obliga a elegir un horizonte arbitrario y a un proceso periódico que lo
  vaya extendiendo. Eso es un cron que puede fallar en silencio; aquí no hay ninguno.
- *Volumen.* El centro tiene del orden de decenas de clases semanales. La expansión de
  tres meses son unos cientos de objetos: se calcula en milisegundos en un móvil.
- *La verdad está en un solo sitio.* Con materialización conviven la regla y las copias,
  y en cuanto se desincronizan nadie sabe cuál manda.

**Coste asumido:** los desvíos puntuales necesitan una tabla aparte
(`schedule_exceptions`) y un orden de aplicación estricto (contrato §3). Ese orden está
fijado y cubierto por tests; no se improvisa en cada vista.

Las tres operaciones típicas se resuelven así:

| La propietaria quiere… | Qué se escribe |
|---|---|
| Cancelar **solo el jueves que viene** | Una fila en `schedule_exceptions` (`type='cancelled'`) |
| Cambiar la hora **desde ahora en adelante** | `end_date` de la serie = día anterior + serie nueva desde esa fecha (`splitSeriesForFuture`) |
| Cambiar **toda la serie**, también el pasado | `UPDATE` sobre la fila de `recurring_classes` |

### 2.2 Snapshot publicado, no lectura de tablas vivas

**Decisión:** la web pública lee **una sola fila**: `publication_versions` con
`is_current = true`. Nunca consulta `recurring_classes` ni `schedule_exceptions`.

**Por qué:**

- *Borrador de verdad.* La propietaria puede pasar media hora reordenando el horario sin
  que nadie vea estados intermedios. Sin snapshot, cada `UPDATE` sería inmediatamente
  público.
- *La web pública no ejecuta lógica de recurrencia.* Recibe sesiones ya expandidas. Si
  mañana hay un fallo en las reglas de expansión, el sitio público no se rompe: sigue
  sirviendo el último snapshot correcto.
- *Superficie de ataque mínima.* Los anónimos solo tienen `SELECT` sobre una tabla, y de
  esa tabla solo sobre la fila publicada. Las tablas de gestión son inaccesibles sin
  sesión. Ver `docs/SEGURIDAD.md`.
- *Rollback trivial.* El historial de versiones está ahí. Volver atrás es marcar
  `is_current` en otra fila; no hay que deshacer ediciones una a una.
- *Rendimiento.* Una petición, un JSON, sin joins. En una conexión móvil mediocre eso se
  nota.

**Coste asumido:** un cambio no se ve hasta pulsar «Publicar». Es un coste deliberado: es
exactamente la garantía que se buscaba.

### 2.3 Sin bundler, sin framework

**Decisión:** ES modules nativos (`import`/`export`), sin npm en tiempo de ejecución, sin
paso de compilación. Única dependencia externa: `@supabase/supabase-js` por CDN, y solo
dentro de `/admin/`.

**Por qué:**

- *GitHub Pages sirve la rama tal cual.* Este sitio se publica desde `main`, raíz, con
  `.nojekyll`. Lo que hay en el repo es lo que se sirve. Con un bundler habría que
  commitear `dist/` (dos fuentes de verdad) o montar una GitHub Action de build (una
  pieza más que se puede romper un domingo por la tarde).
- *Auditabilidad.* El archivo que se depura en el navegador es el archivo que está en el
  repo. Sin sourcemaps, sin transpilación, sin sorpresas.
- *Longevidad.* Este proyecto se toca cada pocos meses. Una cadena de herramientas npm
  sin mantener se pudre; `import` nativo no.
- *La web pública no carga el SDK de Supabase.* `index.html` hace `fetch` contra
  PostgREST (una URL REST normal) o lee el JSON estático. Ni una línea de dependencia
  externa en la página que ve el público.

**Coste asumido:** sin JSX, sin TypeScript, sin árbol de dependencias. A cambio, el
código es más explícito y la lógica delicada (expansión de horarios) vive en funciones
puras con tests.

### 2.4 Núcleo puro compartido

`js/shared/schedule-core.js` no toca DOM ni red. Lo usan tres consumidores:

1. el panel, para previsualizar la semana antes de publicar;
2. el proceso de publicación, para construir el snapshot;
3. los tests, que es donde realmente se comprueba que las reglas se cumplen.

Que sea puro es lo que permite tener tests sin navegador ni base de datos.

### 2.5 Dos implementaciones del repositorio

`ScheduleRepository` (contrato §4) tiene dos implementaciones intercambiables:

- `SupabaseScheduleRepository` — producción. RLS hace cumplir los roles en el servidor.
- `LocalScheduleRepository` — `localStorage`. Permite abrir el panel y probarlo sin
  credenciales. Los datos van marcados `demo: true` y el panel muestra un aviso visible
  de «modo demostración».

La selección es automática: si `js/config/supabase-config.js` tiene URL y anon key
válidas, se usa Supabase; si no, el modo local.

Esto no es un capricho: permite desarrollar y revisar el panel sin proyecto Supabase, y
evita que un fallo de configuración deje una pantalla en blanco sin explicación.

---

## 3. Estructura de carpetas

```
ananda-yoga/
├─ .nojekyll                  Desactiva Jekyll en GitHub Pages. Sin esto, Pages
│                             ignora carpetas que empiezan por «_» y puede
│                             reescribir rutas. No borrar nunca.
├─ index.html                 Sitio público completo (mandala, horario, eventos).
│                             Autocontenido salvo por los módulos de js/.
├─ admin/
│  └─ index.html              Panel privado. Carga el SDK de Supabase por CDN.
│                             No indexable, no enlazado desde el sitio público.
├─ js/
│  ├─ shared/
│  │  ├─ schedule-core.js     Lógica pura: expansión, cierres, copia de semana,
│  │  │                       construcción del snapshot, validaciones.
│  │  │                       Sin DOM, sin red, sin estado global.
│  │  └─ constants.js         Vocabularios cerrados del contrato: días, roles,
│  │                          estados, tipos de excepción, intenciones.
│  ├─ data/
│  │  ├─ repository.js        Interfaz ScheduleRepository + selección de
│  │  │                       implementación.
│  │  ├─ supabase-repository.js   Implementación PostgREST autenticada.
│  │  └─ local-repository.js      Implementación localStorage (demo).
│  ├─ config/
│  │  ├─ supabase-config.js   URL + anon key. Público por diseño (ver SEGURIDAD).
│  │  │                       Vacío = modo demostración.
│  │  │                       NUNCA service_role aquí ni en ningún otro sitio.
│  │  └─ supabase-config.example.js   Plantilla de referencia. No se edita.
│  ├─ public/
│  │  └─ schedule-data.js     Lo único que usa index.html: lee el snapshot
│  │                          publicado y, si falla, el JSON estático.
│  └─ admin/                  Vistas del panel: auth, dashboard, clases,
│                             calendario, copiar semana, cierres, eventos,
│                             publicaciones.
├─ data/
│  └─ horario-publicado.json  Fallback estático versionado. Se actualiza a mano
│                             o exportándolo desde el panel. Garantiza que el
│                             sitio muestre horario aunque Supabase no responda.
├─ supabase/
│  ├─ migrations/             SQL, se aplica en orden alfabético:
│  │                            0001_schema.sql     tablas y restricciones
│  │                            0002_rls.sql        políticas por rol
│  │                            0003_functions.sql  triggers y publicación
│  └─ seed.sql                Datos de demostración. Marcados como no validados.
├─ tests/                     Tests del núcleo puro y de las reglas de negocio.
├─ docs/                      Esta documentación.
├─ ananda-assets/             Imágenes, mandala, vídeos de los pétalos.
├─ servidor-preview.js        Servidor estático mínimo para pruebas locales.
└─ launch.json                Configuración del servidor de preview (puerto 4173).
```

Regla de oro: **la web pública nunca importa nada de `js/admin/`**, y `js/admin/` nunca
escribe directamente en `publication_versions` sin pasar por `buildSnapshot()`.

---

## 4. Cómo añadir una vista nueva al panel

Ejemplo: una vista «Profesoras» para gestionar `teachers`.

**Paso 1 — ¿lo aguanta el modelo de datos?**

Si la vista necesita columnas o tablas nuevas, primero se actualiza
`docs/CONTRATO-DATOS.md` y se añade una migración. El contrato va delante del código,
no detrás.

**Paso 2 — métodos en el repositorio**

Añadir los métodos a la interfaz y **a las dos implementaciones**. Si solo se implementa
en Supabase, el modo demo se rompe en silencio.

```js
// js/data/repository.js  (interfaz)
async listTeachers() { throw new Error('No implementado'); }
async createTeacher(input) { throw new Error('No implementado'); }
async updateTeacher(id, patch) { throw new Error('No implementado'); }
```

**Paso 3 — validación en el núcleo**

Si la entidad se edita en formulario, su validación va en `js/shared/schedule-core.js`
junto a `validateClass` / `validateEvent`, devolviendo la misma forma
`{ ok, errors: { campo: 'mensaje en castellano' } }`. Así la validación se testea sin
navegador y el mensaje es idéntico en el panel y en los tests.

**Paso 4 — el módulo de la vista**

Un archivo por vista en `js/admin/`, con la misma forma que las existentes: recibe el
contenedor y el contexto (repositorio, usuario, rol), pinta, y devuelve una función de
limpieza si registra escuchadores.

```js
// js/admin/view-teachers.js
export const meta = {
  id: 'teachers',
  label: 'Profesoras',      // texto de interfaz: castellano
  minRole: 'owner'          // según la tabla de permisos de SEGURIDAD.md
};

export async function render(container, ctx) {
  const teachers = await ctx.repo.listTeachers();
  // …pintar…
  return () => { /* limpieza de escuchadores */ };
}
```

**Paso 5 — registrar la vista**

Añadirla al mapa de rutas del panel y al menú de navegación. La navegación debe filtrar
por rol usando `meta.minRole`: si la usuaria no tiene permiso, la entrada no aparece.

**Paso 6 — permisos de verdad**

Ocultar un botón no es seguridad. La vista solo es segura si hay políticas RLS que
impidan la operación en el servidor. Añadir o revisar las políticas de esa tabla en la
migración correspondiente y comprobarlas con un usuario de cada rol.

**Paso 7 — ¿entra en el snapshot?**

Si la entidad afecta a lo que ve el público, hay que incluirla en `buildSnapshot()` y en
el apartado 2 del contrato de datos. Si no aparece en el snapshot, no llegará nunca a la
web pública por mucho que se guarde bien.

**Paso 8 — auditoría y tests**

Registrar la acción con `logAudit()` (sin datos sensibles) y añadir tests de la
validación y de cualquier regla nueva que afecte a la expansión.

**Lista rápida:** contrato → migración → repositorio (×2) → validación → vista → menú →
RLS → snapshot → auditoría → tests.
