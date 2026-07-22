# Plan · Panel de administración de horarios

Rama: `feat/admin-horarios` · Base: `main` (GitHub Pages, legacy build, raíz)

## 0. Hallazgo previo (importante)

El `index.html` publicado en `main` es **anterior** a los últimos sprints aprobados.
No contiene: mandala real, navegación radial, tarjetas-pétalo del horario, sección
Eventos, microvídeos en pétalos ni tema noche. El encargo describe esas piezas como
base existente, así que se subió un paquete antiguo.

**Decisión:** el primer commit de esta rama restaura la versión aprobada (Sprint 1 +
sprint de vídeo) y **sobre ella** se construye la capa de datos. Motivo: construir el
adaptador contra el HTML viejo obligaría a rehacerlo al actualizar. No se rediseña
nada: es trabajo ya validado en sesiones anteriores.

## 1. Objetivo

Que la propietaria gestione el horario desde el móvil sin tocar código, con
borrador → publicación, y que la web pública lea **solo lo publicado**.

## 2. Arquitectura

```
Sitio público (raíz, estático, GitHub Pages)
  index.html  ──►  js/public/schedule-data.js  ──►  ScheduleRepository
                                                     ├── SupabaseScheduleRepository (producción)
                                                     └── LocalScheduleRepository  (demo/fallback)
                        └──► data/horario-publicado.json  (fallback estático versionado)

Panel privado (/admin/, estático, mismo dominio)
  admin/index.html + js/admin/*.js  ──►  Supabase (auth + PostgREST + RLS)
```

Sin bundler, sin framework: ES modules nativos y `@supabase/supabase-js` desde CDN
solo en `/admin/`. La web pública no carga ni el SDK ni el panel.

### Modelo de datos (recurrencia + excepciones)

No se materializan sesiones futuras. Una clase recurrente + sus excepciones generan
las sesiones al vuelo dentro de una ventana de fechas:

- `recurring_classes` — la serie semanal (día, hora, duración, práctica, vigencia).
- `schedule_exceptions` — desvíos de una fecha concreta: `cancelled`, `moved`,
  `modified`, `extra`.
- `closures` — cierres por rango de fechas (festivos, vacaciones).
- `publication_versions` — instantánea JSON de lo publicado + historial.

"Esta sesión / esta y siguientes / toda la serie" se resuelve así:
- *solo esta* → excepción para esa fecha.
- *esta y siguientes* → se cierra la serie (`end_date` = día anterior) y se crea una
  serie nueva desde esa fecha con los valores nuevos.
- *toda la serie* → se edita la fila de `recurring_classes`.

### Publicación

El panel escribe en las tablas de trabajo (borrador). "Publicar" serializa el horario
vigente a `publication_versions` (JSONB) y marca esa versión como actual. La web
pública lee **únicamente** la versión publicada (o el JSON estático de fallback).

## 3. Fases

1. Restaurar la versión aprobada del sitio público (Sprint 1 + vídeos).
2. SQL: migraciones, RLS, seed de demostración.
3. Capa de datos compartida + adaptadores + fallback estático.
4. Web pública consumiendo la capa (sin perder tarjetas-pétalo ni ficha lateral).
5. Panel: auth, dashboard, clases, calendario/excepciones, copiar semana, festivos,
   eventos, publicaciones.
6. Tests (recurrencias, excepciones, festivos, copia, publicación, permisos).
7. CI: validación, tests, detección de secretos, archivos pesados.
8. Documentación + `INFORME-NOCTURNO.md`.

## 4. Seguridad

- Solo `anon key` en el navegador (pública por diseño; la protección real es RLS).
- `service_role` nunca en el frontend.
- Sin registro público: los usuarios los crea la propietaria desde Supabase.
- Público: `SELECT` solo sobre la versión publicada.
- `viewer` lee · `editor` gestiona horarios y eventos · `owner` todo.

## 5. Límite conocido

Sin proyecto Supabase ni credenciales en esta sesión: se entrega todo el código y las
migraciones, el panel funciona en modo demo local (persistencia en `localStorage`), y
se documenta la activación en `docs/CONFIGURAR-SUPABASE.md` (10–15 min).
