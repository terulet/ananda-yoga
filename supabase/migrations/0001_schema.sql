-- ============================================================================
-- Ananda Yoga · 0001_schema.sql
-- Esquema base de gestión de horarios (contrato de datos §1).
-- PostgreSQL 15 / Supabase.
--
-- Convenciones: claves UUID, fechas ISO (date), horas 24 h (time),
-- día de la semana ISO 1 = lunes … 7 = domingo, zona horaria Europe/Madrid
-- resuelta en la capa de aplicación (aquí solo timestamptz en UTC).
--
-- Los "enums" se modelan como CHECK sobre texto: añadir un valor nuevo es un
-- ALTER TABLE trivial, sin los bloqueos ni la fragilidad de los tipos ENUM.
--
-- gen_random_uuid() es nativo desde PostgreSQL 13: no hace falta extensión.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- profiles · perfil de cada usuario autenticado (no hay registro público)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  role        text not null default 'viewer'
              constraint profiles_role_chk check (role in ('owner', 'editor', 'viewer')),
  created_at  timestamptz not null default now()
);

comment on table public.profiles is
  'Perfil y rol de cada usuario autenticado. El id coincide con auth.users.id. No existe registro público: las cuentas las crea la propietaria.';
comment on column public.profiles.role is
  'owner (todo) | editor (gestiona horarios y eventos, puede publicar) | viewer (solo lectura).';

create index if not exists profiles_role_idx on public.profiles (role);

-- ----------------------------------------------------------------------------
-- practices · catálogo de prácticas
-- ----------------------------------------------------------------------------
create table if not exists public.practices (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique
                    constraint practices_slug_chk check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name              text not null,
  short_description text,
  full_description  text,
  intention         text not null
                    constraint practices_intention_chk
                    check (intention in ('activar', 'equilibrar', 'cuidar', 'soltar', 'calmar')),
  default_intensity smallint not null default 2
                    constraint practices_intensity_chk check (default_intensity between 1 and 3),
  level             text,
  color_variant     text,
  active            boolean not null default true,
  sort_order        smallint not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.practices is
  'Catálogo de prácticas del centro (Hatha, Yin, Nidra…). Define nombre, descripciones, intención e intensidad por defecto.';
comment on column public.practices.intention is
  'Familia de intención con la que se agrupa la práctica en la web pública.';
comment on column public.practices.default_intensity is
  'Intensidad orientativa 1 (suave) a 3 (dinámica). Cada clase puede sobrescribirla.';

-- Consulta real: catálogo activo ordenado para la web y el panel.
create index if not exists practices_active_sort_idx
  on public.practices (active, sort_order, name);

-- ----------------------------------------------------------------------------
-- teachers · profesoras y profesores
-- ----------------------------------------------------------------------------
create table if not exists public.teachers (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique
             constraint teachers_slug_chk check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name       text not null,
  bio        text,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.teachers is
  'Personas que imparten las clases. Puede usarse una ficha genérica de equipo mientras no se detalle el profesorado.';

create index if not exists teachers_active_idx on public.teachers (active, name);

-- ----------------------------------------------------------------------------
-- recurring_classes · la serie semanal
-- ----------------------------------------------------------------------------
create table if not exists public.recurring_classes (
  id              uuid primary key default gen_random_uuid(),
  practice_id     uuid not null references public.practices (id) on delete restrict,
  teacher_id      uuid references public.teachers (id) on delete set null,
  title           text,
  weekday         smallint not null
                  constraint recurring_classes_weekday_chk check (weekday between 1 and 7),
  start_time      time not null,
  duration_min    smallint not null
                  constraint recurring_classes_duration_chk check (duration_min > 0),
  intensity       smallint not null default 2
                  constraint recurring_classes_intensity_chk check (intensity between 1 and 3),
  level           text,
  capacity        smallint
                  constraint recurring_classes_capacity_chk check (capacity is null or capacity >= 0),
  spots_available smallint
                  constraint recurring_classes_spots_chk check (spots_available is null or spots_available >= 0),
  location        text,
  color_variant   text,
  status          text not null default 'active'
                  constraint recurring_classes_status_chk
                  check (status in ('active', 'inactive', 'archived')),
  visible         boolean not null default true,
  start_date      date not null default current_date,
  end_date        date,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references public.profiles (id) on delete set null,
  constraint recurring_classes_date_range_chk
    check (end_date is null or end_date >= start_date)
);

comment on table public.recurring_classes is
  'Serie semanal de clases. No se materializan sesiones futuras: se expanden al vuelo a partir de esta tabla, las excepciones y los cierres.';
comment on column public.recurring_classes.weekday is
  'Día ISO-8601: 1 = lunes … 7 = domingo.';
comment on column public.recurring_classes.title is
  'Título propio de la clase. Si es NULL se usa practices.name.';
comment on column public.recurring_classes.end_date is
  'Último día de vigencia. NULL = serie indefinida. Cerrar una serie ("esta y siguientes") consiste en fijar aquí el día anterior al cambio.';

-- La expansión recorre las clases publicables por día de la semana.
create index if not exists recurring_classes_public_idx
  on public.recurring_classes (weekday, start_time)
  where status = 'active' and visible;

-- Vigencia: filtra por rango [start_date, end_date].
create index if not exists recurring_classes_validity_idx
  on public.recurring_classes (start_date, end_date);

create index if not exists recurring_classes_practice_idx on public.recurring_classes (practice_id);
create index if not exists recurring_classes_teacher_idx  on public.recurring_classes (teacher_id);

-- ----------------------------------------------------------------------------
-- schedule_exceptions · desvíos de una fecha concreta
-- ----------------------------------------------------------------------------
create table if not exists public.schedule_exceptions (
  id                  uuid primary key default gen_random_uuid(),
  recurring_class_id  uuid references public.recurring_classes (id) on delete cascade,
  exception_date      date not null,
  type                text not null
                      constraint schedule_exceptions_type_chk
                      check (type in ('cancelled', 'moved', 'modified', 'extra')),
  new_start_time      time,
  new_duration_min    smallint
                      constraint schedule_exceptions_duration_chk
                      check (new_duration_min is null or new_duration_min > 0),
  new_teacher_id      uuid references public.teachers (id) on delete set null,
  new_capacity        smallint
                      constraint schedule_exceptions_capacity_chk
                      check (new_capacity is null or new_capacity >= 0),
  new_spots_available smallint
                      constraint schedule_exceptions_spots_chk
                      check (new_spots_available is null or new_spots_available >= 0),
  practice_id         uuid references public.practices (id) on delete restrict,
  title               text,
  reason              text,
  created_at          timestamptz not null default now(),
  created_by          uuid references public.profiles (id) on delete set null,
  -- recurring_class_id solo puede ser NULL en las sesiones sueltas
  constraint schedule_exceptions_target_chk
    check (recurring_class_id is not null or type = 'extra'),
  -- una sesión suelta necesita saber qué práctica es
  constraint schedule_exceptions_extra_practice_chk
    check (type <> 'extra' or practice_id is not null)
);

comment on table public.schedule_exceptions is
  'Desvíos puntuales sobre una fecha: cancelar, mover, modificar o añadir una sesión suelta. No altera la serie semanal.';
comment on column public.schedule_exceptions.type is
  'cancelled (no se hace) | moved (cambia la hora) | modified (cambia duración, profesora o plazas) | extra (sesión suelta sin serie).';
comment on column public.schedule_exceptions.reason is
  'Motivo visible en la web («festivo», «formación»…).';

-- Una sola excepción por clase y fecha; las sesiones sueltas quedan fuera.
create unique index if not exists schedule_exceptions_class_date_uidx
  on public.schedule_exceptions (recurring_class_id, exception_date)
  where recurring_class_id is not null;

create index if not exists schedule_exceptions_date_idx
  on public.schedule_exceptions (exception_date);

-- ----------------------------------------------------------------------------
-- closures · cierres del centro
-- ----------------------------------------------------------------------------
create table if not exists public.closures (
  id         uuid primary key default gen_random_uuid(),
  start_date date not null,
  end_date   date not null,
  reason     text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  constraint closures_range_chk check (end_date >= start_date)
);

comment on table public.closures is
  'Cierres del centro por rango de fechas (festivos, vacaciones). Cancelan las sesiones del rango sin borrar ninguna serie.';

create index if not exists closures_range_idx on public.closures (start_date, end_date);

-- ----------------------------------------------------------------------------
-- events · actividades puntuales
-- ----------------------------------------------------------------------------
create table if not exists public.events (
  id           uuid primary key default gen_random_uuid(),
  title        text not null,
  slug         text not null unique
               constraint events_slug_chk check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  summary      text,
  description  text,
  starts_at    timestamptz not null,
  duration_min smallint
               constraint events_duration_chk check (duration_min is null or duration_min > 0),
  location     text,
  capacity     smallint
               constraint events_capacity_chk check (capacity is null or capacity >= 0),
  price_cents  integer
               constraint events_price_chk check (price_cents is null or price_cents >= 0),
  image_url    text,
  booking_url  text,
  status       text not null default 'draft'
               constraint events_status_chk
               check (status in ('draft', 'published', 'cancelled', 'archived')),
  visible      boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references public.profiles (id) on delete set null
);

comment on table public.events is
  'Actividades puntuales fuera del horario semanal: talleres, baños de sonido, retiros.';
comment on column public.events.price_cents is
  'Precio en céntimos de euro para evitar decimales. NULL = sin precio publicado.';

create index if not exists events_starts_at_idx on public.events (starts_at);

-- Agenda pública: próximos eventos publicados.
create index if not exists events_public_idx
  on public.events (starts_at)
  where status = 'published' and visible;

-- ----------------------------------------------------------------------------
-- publication_versions · instantáneas publicadas
-- ----------------------------------------------------------------------------
create table if not exists public.publication_versions (
  id           uuid primary key default gen_random_uuid(),
  version      integer not null unique generated by default as identity,
  snapshot     jsonb not null
               constraint publication_versions_snapshot_chk
               check (jsonb_typeof(snapshot) = 'object'),
  published_by uuid references public.profiles (id) on delete set null,
  published_at timestamptz not null default now(),
  note         text,
  is_current   boolean not null default false
);

comment on table public.publication_versions is
  'Historial de publicaciones. La instantánea JSONB con las sesiones ya expandidas es lo único que lee la web pública.';
comment on column public.publication_versions.is_current is
  'Marca la versión vigente. Un índice único parcial garantiza que solo haya una.';

-- Solo puede existir una versión vigente.
create unique index if not exists publication_versions_current_uidx
  on public.publication_versions (is_current)
  where is_current;

create index if not exists publication_versions_published_at_idx
  on public.publication_versions (published_at desc);

-- ----------------------------------------------------------------------------
-- audit_log · registro de actividad
-- ----------------------------------------------------------------------------
create table if not exists public.audit_log (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid references public.profiles (id) on delete set null,
  actor_email text,
  action      text not null
              constraint audit_log_action_chk
              check (action in ('create', 'update', 'delete', 'publish', 'rollback',
                                'cancel', 'restore', 'copy_week', 'close')),
  entity      text not null,
  entity_id   uuid,
  summary     text,
  created_at  timestamptz not null default now()
);

comment on table public.audit_log is
  'Registro de quién hizo qué y cuándo. Nunca guarda contraseñas ni tokens: solo un resumen legible.';

create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);
create index if not exists audit_log_entity_idx     on public.audit_log (entity, entity_id);
