# Seguridad

Cómo se protege este sistema, qué se asume y qué no. Documento operativo: la
checklist del final se usa antes de cada despliegue.

---

## 1. Qué hay que proteger

Este no es un sistema con datos sensibles. No hay pagos, no hay historiales médicos, no
hay datos de alumnas. Lo que hay que proteger es:

1. **La integridad del horario público.** Que nadie pueda cambiar lo que ve la gente.
2. **Las credenciales de acceso** de la propietaria y del equipo.
3. **La continuidad del servicio.** Que un error no deje la web sin horario.

Dimensionar bien esto importa: sobreproteger un horario de yoga con arquitecturas
complicadas añade piezas que se rompen, y eso perjudica más que el riesgo que evita.

## 2. Modelo de amenazas

| # | Amenaza | Realista | Mitigación |
|---|---|---|---|
| 1 | Alguien lee la anon key del código fuente y escribe en la base de datos | Sí, es trivial leerla | RLS: la anon key sin sesión solo puede hacer `SELECT` sobre la versión publicada. Cualquier `INSERT`/`UPDATE`/`DELETE` es rechazado por PostgreSQL |
| 2 | Alguien encuentra `/admin/` (no está oculto de verdad) | Sí | Sin sesión válida no se carga ninguna vista, y aunque se cargara, el servidor rechaza toda escritura |
| 3 | Fuerza bruta contra el login | Sí | Supabase Auth aplica límite de intentos. Contraseña larga y única, gestor de contraseñas |
| 4 | Filtración de contraseña por reutilización o phishing | Sí, es el riesgo real más alto | Contraseña única + revisión periódica de `profiles`. La propietaria puede revocar sesiones desde Supabase |
| 5 | Alguien commitea por error una `service_role key` | Sí, ocurre en muchos proyectos | Regla absoluta: `service_role` no existe en este repo. CI con detección de secretos. Ver §7 |
| 6 | Un `editor` publica algo incorrecto o borra una serie | Sí, es el error más probable del día a día | Historial de `publication_versions` + rollback. `audit_log` con quién hizo qué |
| 7 | Supabase caído o sin red en el móvil de la visitante | Sí | Fallback estático `data/horario-publicado.json` |
| 8 | XSS en el sitio público | Bajo (sitio estático, sin comentarios ni entrada de usuarios) | El contenido del snapshot se inserta como texto, nunca con `innerHTML` sobre datos |
| 9 | Ataque dirigido con recursos serios | No | Fuera de alcance. Si eso pasa, el problema no es el horario |

## 3. Por qué la anon key es pública y por qué no es un agujero

La anon key va en `js/config/supabase-config.js`, que está en el repositorio y se sirve
en abierto. Cualquiera puede leerla con «Ver código fuente». **Es correcto.**

- La anon key **identifica el proyecto, no autoriza nada.** Es equivalente al nombre de
  un servidor. Le dice a PostgREST «esta petición viene del proyecto X con el rol
  `anon`».
- Quien decide qué puede hacer ese rol es **RLS (Row Level Security)**, que se evalúa en
  PostgreSQL, en el servidor, en cada fila y en cada consulta. No es una comprobación del
  navegador y no se puede saltar desde el navegador.
- Con RLS activo y una política que solo permite `SELECT` sobre `publication_versions
  where is_current`, la anon key sirve exactamente para lo que sirve la propia web: leer
  el horario publicado. Nada más.

**La condición es que RLS esté activo en todas las tablas.** Una tabla sin RLS y con la
anon key publicada es una tabla abierta al mundo, para leer y para escribir. Por eso la
checklist del §8 lo comprueba explícitamente. Comando de verificación:

```sql
-- Debe devolver CERO filas. Cualquier fila aquí es un agujero abierto.
select tablename
from pg_tables
where schemaname = 'public' and rowsecurity = false;
```

La migración `0002_rls.sql` termina con un bloque de verificación que **hace fallar la
propia migración** si alguna tabla del esquema se queda sin RLS o si el rol anónimo puede
leer algo que no sea la versión publicada. Es decir: no se puede desplegar el esquema en
un estado inseguro sin que la instalación dé error. La consulta de arriba sirve para
volver a comprobarlo más adelante, cuando se añadan tablas nuevas.

La clave que **jamás** puede aparecer en el navegador es la `service_role`: esa sí se
salta RLS por completo. No se usa en este proyecto, ni en frontend ni en scripts del
repo.

## 4. Permisos por rol

Los roles viven en `profiles.role` y las políticas RLS los consultan.

| Operación | anónimo | `viewer` | `editor` | `owner` |
|---|:--:|:--:|:--:|:--:|
| Leer la versión publicada | ✅ | ✅ | ✅ | ✅ |
| Leer tablas de gestión (clases, excepciones, cierres, eventos) | ❌ | ✅ | ✅ | ✅ |
| Crear/editar/borrar clases recurrentes | ❌ | ❌ | ✅ | ✅ |
| Crear/borrar excepciones (cancelar, mover, extra) | ❌ | ❌ | ✅ | ✅ |
| Crear/borrar cierres | ❌ | ❌ | ✅ | ✅ |
| Crear/editar/borrar eventos | ❌ | ❌ | ✅ | ✅ |
| Publicar una versión nueva | ❌ | ❌ | ✅ | ✅ |
| Rollback a una versión anterior | ❌ | ❌ | ❌ | ✅ |
| Gestionar `practices` y `teachers` | ❌ | ❌ | ❌ | ✅ |
| Gestionar `profiles` (altas, cambios de rol) | ❌ | ❌ | ❌ | ✅ |
| Leer `audit_log` | ❌ | ✅ | ✅ | ✅ |
| Añadir una entrada a `audit_log` | ❌ | ✅ | ✅ | ✅ |
| Modificar o borrar `audit_log` | ❌ | ❌ | ❌ | ❌ |

Notas:

- **El historial de auditoría no se reescribe.** Se puede añadir (y solo con el propio
  `actor_id`: la política impide firmar una entrada en nombre de otra persona), pero no
  existe ninguna política de `UPDATE` ni de `DELETE` sobre `audit_log`. Un registro que
  se puede alterar no sirve de nada.
- **Nadie puede cambiar su propio rol.** Solo `owner` toca `profiles.role`. Si un
  `editor` pudiera ascenderse, la tabla de permisos sería decorativa.
- **Un `owner` no puede borrarse a sí mismo** (`id <> auth.uid()` en la política de
  borrado de `profiles`), para no dejar el sistema sin ninguna persona con permisos
  completos.
- **La interfaz oculta lo que no corresponde al rol, pero eso es comodidad, no
  seguridad.** La seguridad real está en las políticas. Toda operación nueva necesita su
  política; si no la tiene, no está protegida por mucho que el botón no se vea.

## 5. Qué pasa si alguien abre `/admin/` sin sesión

`/admin/index.html` es un archivo estático servido por GitHub Pages: cualquiera puede
descargarlo. No hay contraseña «delante de la página» y no la puede haber en un hosting
estático. La protección no está en ocultar la página, está en el servidor de datos.

Secuencia real:

1. Se carga `admin/index.html` y el SDK de Supabase.
2. El panel pregunta por la sesión (`supabase.auth.getSession()`).
3. Sin sesión → se muestra el formulario de acceso y **no se pinta ninguna vista ni se
   lanza ninguna consulta de gestión**.
4. Si alguien fuerza la carga de una vista desde la consola del navegador, las consultas
   salen con el rol `anon`, y RLS las devuelve vacías. Cualquier escritura devuelve error
   de política.
5. Con sesión válida pero rol insuficiente (`viewer` intentando publicar), la escritura
   la rechaza PostgreSQL, no el JavaScript.

Es decir: **el peor caso de un `/admin/` visible es que alguien vea un formulario de
acceso.** Aun así, la página no está enlazada desde el sitio público y lleva
`<meta name="robots" content="noindex, nofollow">` para no aparecer en buscadores. Eso
es higiene, no una medida de seguridad.

## 6. Por qué no hay registro público

No existe pantalla de «crear cuenta» y el registro por email está **desactivado** en el
proyecto de Supabase. Las razones:

- Los usuarios legítimos son dos o tres personas conocidas. Un formulario de registro
  solo abre la puerta a cuentas que no debería haber.
- Con registro abierto, cualquiera obtiene un JWT autenticado. Aunque su rol fuese el
  mínimo, la superficie de ataque crece sin ninguna ventaja.
- Las altas son un hecho excepcional: pasan una vez al año. No merecen automatización.

Consecuencia operativa: **las cuentas las crea la propietaria desde el panel de
Supabase**, no desde la web.

## 7. Crear usuarios desde el panel de Supabase

1. Entrar en <https://supabase.com/dashboard> con la cuenta de la propietaria.
2. Proyecto → **Authentication** → **Users** → **Add user** → *Create new user*.
3. Rellenar email y una contraseña provisional larga. Marcar **Auto Confirm User** (si no,
   la persona tendrá que confirmar por correo).
4. Copiar el **UUID** que aparece en la lista de usuarios.
5. Ir a **SQL Editor** y asignar el perfil y el rol:

```sql
-- Sustituye el correo y el nombre. El rol debe ser: 'owner', 'editor' o 'viewer'.
insert into public.profiles (id, email, full_name, role)
select u.id, u.email, 'Nombre Apellido', 'editor'
from auth.users u
where u.email = 'persona@ejemplo.com'
on conflict (id) do update
  set role = excluded.role,
      full_name = excluded.full_name;
```

6. Comprobar:

```sql
select email, full_name, role from public.profiles order by created_at;
```

7. Pedir a la persona que entre en `/admin/` y **cambie la contraseña provisional**.

Para **retirar** el acceso a alguien: **Authentication → Users → Delete user**, y después
borrar su fila de `profiles`. Cambiar el rol a `viewer` no basta si la persona ya no debe
entrar.

## 8. Qué NUNCA debe subirse al repositorio

Este repositorio es **público** y se sirve entero por GitHub Pages. Todo lo que se
commitea es visible, y sigue siéndolo en el historial de git aunque se borre después.

Prohibido, sin excepciones:

- La **`service_role key`** de Supabase (empieza por `eyJ…` y contiene
  `"role":"service_role"`). Se salta RLS. Si aparece alguna vez, hay que **rotarla
  inmediatamente** desde *Project Settings → API → Rotate*.
- La **contraseña de la base de datos** o cadenas `postgresql://…:contraseña@…`.
- Tokens personales de GitHub, claves SSH, `.env` con secretos.
- Volcados de la base de datos con datos reales de personas.
- Cualquier dato personal de alumnas: nombres, teléfonos, correos, listas de asistencia.
- Capturas de pantalla del panel de Supabase donde se vean claves.

Permitido y necesario:

- La **URL del proyecto** y la **anon key** en `js/config/supabase-config.js` (§3).
- Las migraciones SQL y el seed de demostración.
- El JSON del horario publicado (`data/horario-publicado.json`): es información pública.

Si un secreto llega a subirse: **rotarlo primero, limpiar el historial después.** Borrarlo
con un commit nuevo no sirve de nada; sigue en el historial y probablemente ya esté
indexado.

## 9. Checklist antes de cada despliegue

Ejecutar sobre la rama que se va a fusionar. Si algo falla, no se fusiona.

**Secretos**

```bash
# Debe devolver 0 resultados
git grep -nE "service_role|SUPABASE_SERVICE|postgresql://|BEGIN (RSA|OPENSSH) PRIVATE KEY" -- . ':!docs/'
```

- [ ] El comando anterior no devuelve nada.
- [ ] `js/config/supabase-config.js` contiene solo URL + anon key.
- [ ] No hay archivos `.env`, `.pem`, `.key` ni volcados `.sql` con datos reales.

**Base de datos**

- [ ] `rowsecurity = false` no devuelve ninguna tabla (consulta del §3).
- [ ] Toda tabla nueva de esta rama tiene sus políticas escritas y probadas.
- [ ] `select role, count(*) from profiles group by role;` da lo esperado: sin cuentas
      desconocidas y sin `owner` de más.

**Acceso**

- [ ] `/admin/` sin sesión muestra el formulario de acceso y nada más.
- [ ] Probado con un usuario `viewer`: no puede publicar ni editar.
- [ ] El registro público sigue desactivado en *Authentication → Providers*.

**Público**

- [ ] `index.html` no importa nada de `js/admin/`.
- [ ] El sitio público no carga el SDK de Supabase.
- [ ] Con Supabase apagado (o el navegador sin red), la web sigue mostrando horario
      desde `data/horario-publicado.json`.

**Datos**

- [ ] Los datos de demostración están marcados como no validados y no se han colado
      teléfonos, precios ni nombres inventados como si fueran reales.
- [ ] La versión publicada es la que la propietaria ha revisado.

## 10. Si algo va mal

| Síntoma | Primera acción |
|---|---|
| Una clave `service_role` se ha filtrado | Rotarla en *Project Settings → API*. Después revisar `audit_log` y los datos |
| Se ha publicado un horario incorrecto | Rollback a la versión anterior desde el panel (rol `owner`) |
| Una cuenta puede estar comprometida | Borrar el usuario en *Authentication → Users* y crear otro. Eso invalida sus sesiones |
| El sitio público no muestra horario | Comprobar que existe una fila con `is_current = true`. Mientras tanto, el fallback estático cubre |
| Sospecha de escrituras no autorizadas | Revisar `audit_log` por `actor_email` y fecha, y comprobar el §3 (RLS activo en todas las tablas) |
