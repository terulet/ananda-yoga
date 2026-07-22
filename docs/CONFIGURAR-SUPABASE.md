# Configurar Supabase (10–15 minutos)

Procedimiento para pasar del **modo demostración** (datos en `localStorage`) al
**modo producción** (Supabase real). Se hace una sola vez.

Todo lo que hay que tener a mano:

- Una cuenta en <https://supabase.com> (el plan gratuito basta para este uso).
- El repositorio clonado en local.
- El correo electrónico de la propietaria.

> Mientras no se complete esto, el panel funciona igual pero guarda en el navegador y
> muestra el aviso «modo demostración». Nada de lo que se haga en modo demo se sube a
> Supabase ni se publica.

---

## Paso 1 · Crear el proyecto (3 min)

1. Entrar en <https://supabase.com/dashboard> → **New project**.
2. Rellenar:
   - **Name:** `ananda-yoga`
   - **Database Password:** generar una larga y guardarla en un gestor de contraseñas.
     **No se guarda en el repositorio.** Solo hace falta si alguna vez se usa `psql`.
   - **Region:** `West EU (Ireland)` o `Central EU (Frankfurt)`. Cualquiera de las dos va
     bien desde España; lo importante es que no sea una región americana.
3. **Create new project** y esperar a que termine de aprovisionar (1–2 minutos).

## Paso 2 · Desactivar el registro público (1 min)

Antes de cargar nada, cerrar la puerta.

1. **Authentication** → **Sign In / Providers** → **Email**.
2. Desactivar **Enable sign ups** (o *Allow new users to sign up*), y guardar.
3. Comprobar que **Confirm email** queda como esté; da igual, porque las cuentas se
   crearán confirmadas desde el panel.

Motivo en `docs/SEGURIDAD.md` §6: los usuarios los crea la propietaria a mano.

## Paso 3 · Ejecutar las migraciones y el seed (4 min)

Hay dos caminos. **Si es la primera vez, usa el A (SQL Editor).** No requiere instalar
nada y es más difícil equivocarse.

Los archivos están en el repositorio:

```
supabase/migrations/   ← las migraciones, se aplican en ORDEN ALFABÉTICO
supabase/seed.sql      ← datos de demostración (opcional)
```

Ver la lista exacta y su orden:

```powershell
# PowerShell (Windows)
Get-ChildItem supabase\migrations | Sort-Object Name | Select-Object Name
```

```bash
# bash / macOS / Linux
ls -1 supabase/migrations
```

El orden es el alfabético del nombre de archivo, y se corresponde con:

| Orden | Archivo | Contenido |
|---|---|---|
| 1.º | `0001_schema.sql` | Tablas, tipos, restricciones e índices del contrato de datos |
| 2.º | `0002_rls.sql` | Activación de RLS y políticas por rol |
| 3.º | `0003_functions.sql` | Funciones y disparadores: `updated_at`, publicación, auditoría |
| 4.º | `seed.sql` | Prácticas, profesoras y clases de **demostración** (no validadas). Opcional |

Si al listar la carpeta aparecen archivos con nombres distintos a estos, manda el orden
alfabético real de la carpeta, no esta tabla.

### Camino A · SQL Editor (recomendado)

Para **cada** archivo, en orden:

1. Abrir el archivo en el editor de texto y copiar **todo** su contenido.
2. En Supabase: **SQL Editor** → **New query**.
3. Pegar y pulsar **Run** (o `Ctrl` + `Enter`).
4. Debe aparecer `Success. No rows returned`. Si aparece un error, **parar** y mirar el
   apartado «Si algo falla».

Repetir con la 2.ª y la 3.ª migración, y por último con `supabase/seed.sql` si se quieren
los datos de ejemplo.

> No ejecutar los cuatro archivos pegados de una vez. Si algo falla, es mucho más difícil
> saber dónde.

### Camino B · CLI de Supabase

Requiere Node 18+ y haber iniciado sesión.

```bash
# 1. Instalar (o usar npx en cada comando)
npm install -g supabase

# 2. Autenticarse: abre el navegador y pide un token
supabase login

# 3. Enlazar la carpeta local con el proyecto remoto.
#    El REF es el identificador del proyecto: está en la URL del dashboard
#    (https://supabase.com/dashboard/project/<REF>) y en Project Settings → General.
supabase link --project-ref TU_PROJECT_REF

# 4. Aplicar TODAS las migraciones pendientes al proyecto remoto
supabase db push

# 5. Comprobar qué se ha aplicado
supabase migration list
```

El seed **no** lo aplica `db push`. Para cargarlo en el proyecto remoto:

```bash
# La cadena está en Project Settings → Database → Connection string → URI.
# Sustituye [YOUR-PASSWORD] por la contraseña del Paso 1.
psql "postgresql://postgres:[YOUR-PASSWORD]@db.TU_PROJECT_REF.supabase.co:5432/postgres" -f supabase/seed.sql
```

Si no hay `psql` instalado, copiar y pegar `seed.sql` en el SQL Editor: es equivalente.

> ⚠️ **No uses `supabase db reset` contra el proyecto remoto.** Borra todos los datos.
> Sirve solo para el entorno local (`supabase start`).

## Paso 4 · Crear el usuario de la propietaria y darle rol `owner` (2 min)

1. **Authentication** → **Users** → **Add user** → **Create new user**.
2. Rellenar:
   - **Email:** el correo de la propietaria.
   - **Password:** una contraseña provisional larga.
   - Marcar **Auto Confirm User**.
3. **Create user**.
4. Ir a **SQL Editor** → **New query**, pegar esto **sustituyendo el correo y el nombre**,
   y ejecutar:

```sql
insert into public.profiles (id, email, full_name, role)
select u.id, u.email, 'Nombre de la propietaria', 'owner'
from auth.users u
where u.email = 'correo-de-la-propietaria@ejemplo.com'
on conflict (id) do update
  set role = 'owner',
      full_name = excluded.full_name;
```

5. Verificar que ha quedado bien:

```sql
select email, full_name, role from public.profiles;
```

Debe aparecer una fila con `role = 'owner'`. Si devuelve 0 filas, el correo del `where`
no coincide exactamente con el del usuario creado (revisar mayúsculas y espacios).

Para dar de alta al resto del equipo (`editor` o `viewer`), mismo procedimiento; está
detallado en `docs/SEGURIDAD.md` §7.

## Paso 5 · Copiar URL y anon key al proyecto (2 min)

1. En Supabase: **Project Settings** → **API**.
2. Copiar:
   - **Project URL** → algo como `https://abcdefghijklmno.supabase.co`
   - **anon public** (en *Project API keys*) → una cadena larga que empieza por `eyJ…`
3. Abrir `js/config/supabase-config.js` y rellenar **solo los dos valores**, sin cambiar
   el nombre de la exportación ni el de las propiedades. El archivo llega con las dos
   cadenas vacías, que es lo que activa el modo demostración:

```js
// js/config/supabase-config.js
export const supabaseConfig = {
  url: 'https://abcdefghijklmno.supabase.co',
  anonKey: 'eyJ…',   // la clave real es muy larga: tres bloques separados por puntos
};
```

`js/config/supabase-config.example.js` es la plantilla de referencia: no se toca, sirve
para recordar la forma del archivo si alguien lo estropea.

> ⚠️ **Copia la clave `anon public`, nunca la `service_role`.** La `service_role` se salta
> todas las políticas de seguridad y no debe salir jamás del panel de Supabase. Si la
> clave que has copiado lleva la palabra `service_role` en la interfaz, es la equivocada.

Que la anon key esté en el repositorio es correcto y necesario: es pública por diseño y
la protección real es RLS. Explicado en `docs/SEGURIDAD.md` §3.

## Paso 6 · Verificar que funciona (2 min)

**a) La configuración se ha detectado**

```powershell
node servidor-preview.js
```

Abrir <http://localhost:4173/admin/index.html>. El aviso de «modo demostración» debe
haber **desaparecido**.

**b) El acceso funciona**

Entrar con el correo y la contraseña provisional del Paso 4. Debe cargarse el panel
completo (clases, calendario, cierres, eventos, publicaciones).

**c) Los permisos funcionan**

Con sesión de `owner` deben verse todas las secciones, incluida la de publicaciones con
rollback.

**d) El ciclo completo**

1. Crear una clase de prueba.
2. Pulsar **Publicar**.
3. Abrir <http://localhost:4173/> y comprobar que la clase aparece en el horario.
4. Borrar la clase de prueba y volver a publicar.

**e) Comprobación de seguridad (SQL Editor)**

```sql
-- Debe devolver CERO filas. Si devuelve alguna, esa tabla está desprotegida.
select tablename
from pg_tables
where schemaname = 'public' and rowsecurity = false;
```

**f) La propietaria cambia su contraseña provisional** desde el panel.

---

## Si algo falla

| Síntoma | Causa probable | Solución |
|---|---|---|
| El panel sigue diciendo «modo demostración» | `url` o `anonKey` siguen vacíos, o el navegador tiene el archivo en caché | Revisar el archivo y recargar con `Ctrl` + `F5` |
| `Invalid login credentials` | Contraseña mal copiada, o el usuario no se creó con *Auto Confirm* | Restablecer la contraseña en *Authentication → Users → …→ Send password recovery*, o borrar el usuario y recrearlo marcando **Auto Confirm User** |
| Entra, pero todas las listas salen vacías | Falta la fila en `profiles`, o el rol no está bien | Ejecutar de nuevo el SQL del Paso 4 y comprobar con `select * from public.profiles;` |
| `new row violates row-level security policy` | El rol del usuario no permite esa operación | Comprobar la tabla de permisos de `docs/SEGURIDAD.md` §4 y el valor de `profiles.role` |
| `relation "public.recurring_classes" does not exist` | La 1.ª migración no llegó a ejecutarse | Volver al Paso 3 y ejecutar las migraciones en orden |
| `permission denied for table …` | RLS activo sin políticas: se ejecutó la migración de esquema pero no la de RLS | Ejecutar la 2.ª migración |
| `duplicate key value violates unique constraint` al cargar el seed | El seed ya se había ejecutado | Es inofensivo: los datos ya están. Comprobar con `select count(*) from practices;` |
| `Failed to fetch` / error de CORS en el navegador | La URL del proyecto está mal escrita (sobra la barra final o falta `https://`) | Copiarla otra vez tal cual de *Project Settings → API* |
| Errores tipo `syntax error at or near` al pegar SQL | Se copió el archivo a medias | Copiar el archivo entero, desde la primera línea |
| `supabase db push` dice que hay migraciones remotas desconocidas | Se ejecutaron migraciones a mano por el SQL Editor y el CLI no lo sabe | Seguir por el Camino A, o sincronizar con `supabase migration repair --status applied <version>` |
| El horario público no cambia después de publicar | No hay versión marcada como actual | `select version, is_current, published_at from publication_versions order by version desc;` — debe haber exactamente una con `is_current = true` |

Si el proyecto queda en un estado confuso durante la instalación inicial, la salida más
rápida es **borrar el proyecto de Supabase y repetir desde el Paso 1**: son 15 minutos y
todavía no hay datos reales que perder. Esa opción deja de existir en cuanto la
propietaria empieza a cargar el horario de verdad.

---

## Después de configurar

- **Guardar en un gestor de contraseñas:** acceso a Supabase, contraseña de la base de
  datos, y el acceso de la propietaria a `/admin/`.
- **Commitear** `js/config/supabase-config.js` con la URL y la anon key, y desplegar
  siguiendo `docs/DESPLIEGUE.md`.
- **Sustituir los datos de demostración** por el horario real, y publicar.
- **Exportar el fallback estático** a `data/horario-publicado.json` cuando el horario
  real esté publicado, para que el sitio siga funcionando si Supabase no responde.
