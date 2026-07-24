# Informe nocturno · Panel de administración de horarios

Rama: `feat/admin-horarios` · Base: `main` · 18 commits · 58 archivos · +23.606 líneas
CI: **verde** (Tests · Sintaxis · HTML · Secretos · Archivos pesados)
Pruebas: **163/163** en verde · `main` **sin tocar**

---

## 0. Hallazgo que cambió el punto de partida

El `index.html` publicado en `main` (commit `dbd4ec3`) era **anterior a los sprints
ya aprobados**. Le faltaban mandala y logo reales, navegación radial, tarjetas-pétalo
del horario, sección Eventos, microvídeos y tema noche. El encargo daba todo eso por
existente: se había subido un paquete antiguo.

**Acción:** el primer commit de la rama (`a42537c`) restaura la versión aprobada, y
sobre ella se construye todo lo demás. No se rediseñó nada.

---

## 1. Resumen ejecutivo

La propietaria puede entrar en `/admin/` desde el móvil y gestionar el horario sin
tocar código: crear y editar clases, cancelar una sesión suelta, copiar una semana,
marcar festivos, gestionar eventos y **publicar cuando quiera**. Lo que edita no se ve
en la web hasta que pulsa *Publicar cambios*.

Dos decisiones sostienen el diseño:

1. **Recurrencia con excepciones.** Una clase semanal es *una fila*; las sesiones se
   calculan al vuelo. Cancelar un martes concreto no toca la serie ni genera miles de
   filas futuras.
2. **Instantánea publicada.** La web pública no lee las tablas vivas: lee una
   instantánea que solo cambia al publicar. De ahí sale gratis el flujo borrador →
   publicado, y la web sigue siendo estática y rápida.

**Estado:** todo el código está escrito y probado. Falta **un solo paso externo**:
crear el proyecto de Supabase y pegar dos valores en un archivo. Mientras tanto el
panel funciona en modo demostración con datos de ejemplo, y el ciclo completo
—crear, cancelar, publicar, verlo en la web— **se ha verificado funcionando**.

---

## 2. Arquitectura implementada

```
Sitio público (raíz · GitHub Pages · estático · sin dependencias)
  index.html
    └── js/public/schedule-data.js
          ├─1─► Supabase REST (solo la versión publicada)  fetch directo, sin SDK
          ├─2─► caché localStorage (< 24 h)
          ├─3─► data/horario-publicado.json  (fallback versionado)
          └─4─► patrón semanal incrustado    (último recurso, incluso con file://)

Panel privado (/admin/ · no se carga nunca desde la web pública)
  admin/index.html
    ├── admin/js/{app,auth,router,ui}.js
    ├── admin/js/views/{dashboard,classes,calendar,events,publications}.js
    └── js/data/repository.js
          ├── SupabaseScheduleRepository  (PostgREST + sesión + RLS)
          └── LocalScheduleRepository     (localStorage · demostración)

Núcleo compartido y testeable
  js/shared/schedule-core.js   ← expansión, excepciones, cierres, snapshot, diff
  js/shared/constants.js
```

Sin bundler, sin framework, sin dependencias de producción. El SDK de Supabase solo
se carga en `/admin/`, y por CDN.

---

## 3. Archivos creados (58 en total)

**Núcleo y datos**
`js/shared/schedule-core.js` (1.340 líneas) · `js/shared/constants.js` ·
`js/data/repository.js` · `js/data/supabase-repository.js` ·
`js/data/local-repository.js` · `js/data/demo-seed.js` ·
`js/config/supabase-config.js` · `js/config/supabase-config.example.js` ·
`js/public/schedule-data.js` · `data/horario-publicado.json` ·
`scripts/generar-horario-publicado.mjs`

**Panel**
`admin/index.html` · `admin/css/admin.css` · `admin/js/app.js` · `admin/js/auth.js` ·
`admin/js/router.js` · `admin/js/ui.js` · `admin/js/views/dashboard.js` ·
`classes.js` (1.616 líneas) · `calendar.js` (1.960) · `events.js` · `publications.js`

**Base de datos**
`supabase/migrations/0001_schema.sql` · `0002_rls.sql` · `0003_functions.sql` ·
`supabase/seed.sql` · `supabase/config.toml` · `.env.example`

**Pruebas y CI**
`tests/schedule-core.test.js` · `recurrence.test.js` · `publication.test.js` ·
`validation.test.js` · `tests/README.md` · `.github/workflows/ci.yml` ·
`package.json` · `.gitignore`

**Documentación**
`docs/CONTRATO-DATOS.md` (normativo) · `ARQUITECTURA-ADMIN.md` · `SEGURIDAD.md` ·
`CONFIGURAR-SUPABASE.md` · `DESPLIEGUE.md` · `GUIA-PROPIETARIA.md` ·
`PLAN-ADMIN-HORARIOS.md` · `README.md` · este informe

## 4. Archivos modificados

- `index.html` — el horario pasa a alimentarse de la versión publicada.
- `servidor-preview.js` — reescrito como módulo ES; sirve también `/admin/`.
- `.nojekyll`, `.claude/launch.json` — añadidos.

---

## 5. Funciones terminadas

| Apartado del encargo | Estado |
|---|---|
| A · Autenticación, roles, rutas protegidas | ✅ (real con Supabase; simulada en demo) |
| B · Dashboard con próxima clase, pendientes, festivos | ✅ |
| C · CRUD de clases, filtros, búsqueda, duplicar, activar | ✅ |
| D · Recurrencias y excepciones, «esta / esta y siguientes / toda la serie» | ✅ |
| E · Copiar semana con previsualización y sin duplicados | ✅ |
| F · Festivos y cierres, con aviso de cuántas sesiones caen | ✅ |
| G · Borrador, publicación, historial y restaurar versión | ✅ |
| H · Web pública leyendo solo lo publicado, con fallback | ✅ |
| I · Eventos: crear, editar, duplicar, publicar, cancelar, archivar | ✅ |
| J · Auditoría y exportación JSON/CSV | ✅ |
| K · Esquema, RLS, índices, triggers, funciones | ✅ |
| L · Configuración de Supabase documentada | ✅ |
| M · Panel responsive con la identidad de la marca | ✅ |
| N · Accesibilidad | ✅ (ver §7) |
| O · Pruebas | ✅ 163 |
| P · CI sin secretos | ✅ verde |
| Q · Documentación | ✅ |

## 6. Funciones parciales

- **Profesoras** y **Configuración**: enlaces marcados «Próximamente». No eran
  imprescindibles; el modelo de datos (`teachers`) ya existe.
- **Supabase en producción**: código completo, sin conectar (falta el proyecto).
- **Recuperación de contraseña**: implementada; solo funciona con Supabase real.

---

## 7. Pruebas ejecutadas y resultados

**Automáticas — 163/163 en verde** (`npm test`, runner nativo de Node, sin dependencias):
expansión de series, excepciones de los cuatro tipos, cierres solapados, próxima
sesión, copia de semana, división de serie, construcción de instantánea, diferencias,
validaciones, y bordes (cambio de año, año bisiesto, series sin fin, excepción
huérfana, horario vacío).

**En navegador — ciclo completo verificado de verdad:**

| Prueba | Resultado |
|---|---|
| Panel carga sin errores de consola | ✅ |
| Crear clase (domingo 11:00) | ✅ 17 → 18 clases |
| Cancelar sesión concreta con motivo | ✅ aparece cancelada con su motivo |
| Marcar festivo (rango de 7 días) | ✅ 18 sesiones canceladas, series intactas |
| Publicar | ✅ versión 1, 222 sesiones, historial |
| La web recoge lo publicado | ✅ 222 sesiones, la clase nueva aparece |
| Rejilla semanal completa | ✅ Lun 3 · Mar 3 · Mié 3 · Jue 3 · Vie 3 · Sáb 2 |
| Filtros e intenciones en la web | ✅ |
| Recomendador emocional | ✅ «Yin Yoga» para *soltar tensión* |
| Móvil 375 px: sin scroll horizontal | ✅ |
| Botones ≥ 44 px | ✅ 20 de 20 |
| Inputs a 16 px (sin zoom en iOS) | ✅ 5 de 5 |
| Barra inferior fija con safe-area | ✅ |
| Etiquetas de formulario | ✅ ninguna huérfana |
| Un `h1` por vista | ✅ (corregido, ver §8) |
| Regiones vivas para avisos | ✅ 8 |

**CI en GitHub:** Tests · Sintaxis de JavaScript · HTML · Secretos · Archivos pesados
→ los cinco en verde.

---

## 8. Bugs encontrados y corregidos durante la sesión

1. **`diffAgainstSnapshot` no detectaba el cambio de motivo de un cierre.** Se pasaba
   `['reason']` a una función que espera pares `[clave, etiqueta]`: de la cadena salía
   la clave `"r"`. Consecuencia: cambiar «Vacaciones» por «Obras» sin tocar las fechas
   habría hecho decir al panel que no había nada que publicar. Lo detectó la batería de
   pruebas, que lo dejó marcado como bug conocido; corregido y el test queda activo.
2. **`servidor-preview.js` no arrancaba.** `package.json` declara `"type": "module"` y
   el servidor usaba `require()`. Reescrito con imports.
3. **`node --test tests/`** no funciona en Node 24; se usa un patrón glob.
4. **El validador de HTML del CI** rechazaba `<circle></circle>`, que es válido en SVG.
5. **La demostración enseñaba una semana coja**: las series de ejemplo empezaban hoy,
   así que los días ya pasados de la semana salían vacíos. Ahora arrancan tres semanas
   atrás, en lunes.
6. **Aviso engañoso en la web**: tras publicar en demostración decía «puede que no
   incluya cambios muy recientes» mostrando justo lo recién publicado.
7. **Sin `h1` en el panel**: los títulos de vista eran `h2`.
8. **Placeholders con forma de JWT** en la documentación, que habrían hecho saltar el
   escáner de secretos.

---

## 9. Decisiones técnicas

| Decisión | Motivo |
|---|---|
| Recurrencia + excepciones, sin materializar sesiones | Evita filas infinitas y hace trivial cambiar una serie |
| Instantánea publicada en vez de leer tablas vivas | Da el flujo borrador→publicado gratis y mantiene la web rápida |
| Sin bundler ni framework | GitHub Pages sirve archivos tal cual; nada que compilar |
| SDK de Supabase solo en `/admin/` | La web pública sigue sin dependencias: usa `fetch` a PostgREST |
| «Enums» como CHECK de texto | Añadir un valor es una migración trivial |
| Rollback copia a versión nueva | Nunca se reescribe historial: se puede deshacer el deshacer |
| Bloqueo consultivo al publicar | Dos publicaciones a la vez no se pisan |
| Patrón semanal incrustado como último recurso | La web funciona incluso abierta con `file://` |
| Fechas como texto ISO y aritmética UTC | Evita sorpresas de zona horaria |
| Publicar en demo escribe en la clave que lee la web | Permite probar el ciclo entero sin Supabase |

---

## 10. Riesgos conocidos

- **Nada está probado contra un Supabase real.** Las migraciones y el repositorio se
  han revisado con cuidado, pero hasta que no se ejecuten contra un proyecto de verdad
  pueden aparecer detalles (nombres de columna en PostgREST, formato de `time`).
- **Sin dispositivo iOS real.** El panel se ha comprobado a 375 px y cumple los
  requisitos conocidos de iOS (16 px en inputs, `safe-area`, `viewport-fit=cover`),
  pero conviene una pasada en un iPhone físico.
- **Los datos de ejemplo son verosímiles.** Si alguien mira el panel sin leer los
  avisos, podría tomarlos por reales. Están marcados en el seed, en el panel y en la web.
- **El logo sigue siendo raster.** No afecta al panel; sí a impresión y animación.

---

## 11. Datos de demostración

Horario, aforos, salas, niveles, eventos y terapias son **ejemplos no validados**,
copiados del prototipo. Marcados con `demo: true`, con cabecera de advertencia en
`supabase/seed.sql`, aviso permanente en el panel y `"_aviso"` en
`data/horario-publicado.json`.

Sin datos personales reales: la profesora es «Equipo Ananda» y el usuario de
demostración, `demostracion@ananda.local`.

---

## 12. Paso manual pendiente (único)

**Crear el proyecto de Supabase y pegar dos valores.** Unos 15 minutos, paso a paso en
[`docs/CONFIGURAR-SUPABASE.md`](docs/CONFIGURAR-SUPABASE.md):

1. Crear proyecto en supabase.com.
2. Desactivar el registro público.
3. Ejecutar `0001`, `0002`, `0003` y `seed.sql` (SQL Editor o CLI).
4. Crear el usuario de la propietaria y darle rol `owner` (el `UPDATE` está en el doc).
5. Copiar *Project URL* y *anon key* en `js/config/supabase-config.js`.
6. Recargar `/admin/`: el aviso de demostración desaparece solo.

Variables: `SUPABASE_URL` y `SUPABASE_ANON_KEY` (`.env.example`). La `anon key` es
pública por diseño; la seguridad la aplica RLS. **`service_role` nunca en el navegador**
— el repositorio incluso rechaza la clave si detecta que es de ese tipo.

---

## 13. Cómo probarlo ahora mismo

```bash
git checkout feat/admin-horarios
node servidor-preview.js
```

- Web: <http://localhost:4173> (`?noche=1` tema noche · `?quieto=1` sin animaciones)
- Panel: <http://localhost:4173/admin/>

En el panel: cambia algo → **Publicaciones** → *Publicar cambios* → recarga la web y
verás el horario nuevo. Todo en el mismo navegador, sin configurar nada.

---

## 14. Checklist para revisar por la mañana

- [ ] Abrir el panel en el **móvil de verdad** y crear una clase.
- [ ] Comprobar que la guía ([`docs/GUIA-PROPIETARIA.md`](docs/GUIA-PROPIETARIA.md))
      se entiende sin ayuda; ajustar el lenguaje si algo chirría.
- [ ] Decidir si se hace el paso de Supabase ahora o se enseña primero la demostración.
- [ ] Repasar con la propietaria: horario real, precios, terapias por confirmar
      (Reiki, Sanación LNT, cristaloterapia), primera clase gratuita, teléfono.
- [ ] Revisar el PR y fusionar si convence (Pages se actualiza solo al fusionar).
- [ ] Pendiente de sprints anteriores: vectorizar el logo y rodar los 5 microvídeos
      que faltan (masaje y sala deben ser del centro real).

---

*Sesión del 22 de julio de 2026. Trabajo autónomo sobre `feat/admin-horarios`.
`main` no se ha modificado en ningún momento.*
