-- ============================================================================
-- Ananda Yoga · 0002_rls.sql
-- Row Level Security y políticas por rol (contrato de datos §5).
--
--   anónimo  → SELECT únicamente sobre publication_versions donde is_current
--   viewer   → SELECT en todas las tablas de gestión
--   editor   → + INSERT/UPDATE/DELETE en clases, excepciones, cierres y eventos;
--              puede publicar
--   owner    → + gestión de profiles, practices, teachers y rollback
--
-- La anon key es pública por diseño: la protección real es este archivo.
-- service_role jamás viaja al navegador.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Funciones auxiliares de rol
--
-- SECURITY DEFINER a propósito: leen profiles desde dentro de las políticas y,
-- sin ello, la política de profiles se llamaría a sí misma (recursión infinita).
-- search_path fijado para que no se pueda secuestrar con esquemas del usuario.
-- ----------------------------------------------------------------------------
create or replace function public.auth_role()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.role from public.profiles p where p.id = auth.uid();
$$;

comment on function public.auth_role() is
  'Rol del usuario autenticado según profiles, o NULL si no tiene perfil.';

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.auth_role() in ('owner', 'editor', 'viewer'), false);
$$;

comment on function public.is_staff() is 'Cualquier rol con acceso al panel (lectura).';

create or replace function public.can_edit()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.auth_role() in ('owner', 'editor'), false);
$$;

comment on function public.can_edit() is 'Roles que pueden modificar horarios y eventos y publicar.';

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(public.auth_role() = 'owner', false);
$$;

comment on function public.is_owner() is 'Solo la propietaria: perfiles, catálogo y rollback.';

revoke execute on function public.auth_role() from public;
revoke execute on function public.is_staff() from public;
revoke execute on function public.can_edit() from public;
revoke execute on function public.is_owner() from public;
grant execute on function public.auth_role() to authenticated;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.can_edit() to authenticated;
grant execute on function public.is_owner() to authenticated;

-- ----------------------------------------------------------------------------
-- RLS activada en TODAS las tablas
-- ----------------------------------------------------------------------------
alter table public.profiles             enable row level security;
alter table public.practices            enable row level security;
alter table public.teachers             enable row level security;
alter table public.recurring_classes    enable row level security;
alter table public.schedule_exceptions  enable row level security;
alter table public.closures             enable row level security;
alter table public.events               enable row level security;
alter table public.publication_versions enable row level security;
alter table public.audit_log            enable row level security;

-- ----------------------------------------------------------------------------
-- Privilegios de tabla (segunda barrera, por debajo de RLS)
--
-- El público anónimo pierde todo privilegio salvo leer publication_versions.
-- Aunque una política fuera demasiado laxa, el anónimo seguiría sin poder
-- tocar recurring_classes ni audit_log.
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;

revoke all on all tables in schema public from anon;
grant select on public.publication_versions to anon;

revoke all on all tables in schema public from authenticated;
grant select on
  public.profiles, public.practices, public.teachers, public.recurring_classes,
  public.schedule_exceptions, public.closures, public.events,
  public.publication_versions, public.audit_log
  to authenticated;
grant insert, update, delete on
  public.profiles, public.practices, public.teachers, public.recurring_classes,
  public.schedule_exceptions, public.closures, public.events,
  public.publication_versions
  to authenticated;
-- El registro de actividad se escribe, nunca se corrige ni se borra.
grant insert on public.audit_log to authenticated;

-- ----------------------------------------------------------------------------
-- profiles
-- ----------------------------------------------------------------------------
drop policy if exists profiles_select_staff on public.profiles;
create policy profiles_select_staff on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_staff());

drop policy if exists profiles_insert_owner on public.profiles;
create policy profiles_insert_owner on public.profiles
  for insert to authenticated
  with check (public.is_owner());

drop policy if exists profiles_update_owner on public.profiles;
create policy profiles_update_owner on public.profiles
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists profiles_delete_owner on public.profiles;
create policy profiles_delete_owner on public.profiles
  for delete to authenticated
  using (public.is_owner() and id <> auth.uid());

-- ----------------------------------------------------------------------------
-- practices y teachers · catálogo, solo la propietaria lo edita
-- ----------------------------------------------------------------------------
drop policy if exists practices_select_staff on public.practices;
create policy practices_select_staff on public.practices
  for select to authenticated using (public.is_staff());

drop policy if exists practices_write_owner on public.practices;
create policy practices_write_owner on public.practices
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists teachers_select_staff on public.teachers;
create policy teachers_select_staff on public.teachers
  for select to authenticated using (public.is_staff());

drop policy if exists teachers_write_owner on public.teachers;
create policy teachers_write_owner on public.teachers
  for all to authenticated
  using (public.is_owner())
  with check (public.is_owner());

-- ----------------------------------------------------------------------------
-- recurring_classes, schedule_exceptions, closures, events
-- Lectura para todo el equipo; escritura para editor y owner.
-- ----------------------------------------------------------------------------
drop policy if exists recurring_classes_select_staff on public.recurring_classes;
create policy recurring_classes_select_staff on public.recurring_classes
  for select to authenticated using (public.is_staff());

drop policy if exists recurring_classes_write_editor on public.recurring_classes;
create policy recurring_classes_write_editor on public.recurring_classes
  for all to authenticated
  using (public.can_edit())
  with check (public.can_edit());

drop policy if exists schedule_exceptions_select_staff on public.schedule_exceptions;
create policy schedule_exceptions_select_staff on public.schedule_exceptions
  for select to authenticated using (public.is_staff());

drop policy if exists schedule_exceptions_write_editor on public.schedule_exceptions;
create policy schedule_exceptions_write_editor on public.schedule_exceptions
  for all to authenticated
  using (public.can_edit())
  with check (public.can_edit());

drop policy if exists closures_select_staff on public.closures;
create policy closures_select_staff on public.closures
  for select to authenticated using (public.is_staff());

drop policy if exists closures_write_editor on public.closures;
create policy closures_write_editor on public.closures
  for all to authenticated
  using (public.can_edit())
  with check (public.can_edit());

drop policy if exists events_select_staff on public.events;
create policy events_select_staff on public.events
  for select to authenticated using (public.is_staff());

drop policy if exists events_write_editor on public.events;
create policy events_write_editor on public.events
  for all to authenticated
  using (public.can_edit())
  with check (public.can_edit());

-- ----------------------------------------------------------------------------
-- publication_versions · la única puerta abierta al público
-- ----------------------------------------------------------------------------
drop policy if exists publication_versions_select_public on public.publication_versions;
create policy publication_versions_select_public on public.publication_versions
  for select to anon, authenticated
  using (is_current);

drop policy if exists publication_versions_select_staff on public.publication_versions;
create policy publication_versions_select_staff on public.publication_versions
  for select to authenticated
  using (public.is_staff());

-- Publicar de forma manual queda permitido a editor y owner, pero la vía
-- recomendada es publish_schedule(), que además es atómica y deja auditoría.
drop policy if exists publication_versions_insert_editor on public.publication_versions;
create policy publication_versions_insert_editor on public.publication_versions
  for insert to authenticated
  with check (public.can_edit());

drop policy if exists publication_versions_update_owner on public.publication_versions;
create policy publication_versions_update_owner on public.publication_versions
  for update to authenticated
  using (public.is_owner())
  with check (public.is_owner());

drop policy if exists publication_versions_delete_owner on public.publication_versions;
create policy publication_versions_delete_owner on public.publication_versions
  for delete to authenticated
  using (public.is_owner());

-- ----------------------------------------------------------------------------
-- audit_log · se escribe y se lee, no se modifica
-- ----------------------------------------------------------------------------
drop policy if exists audit_log_select_staff on public.audit_log;
create policy audit_log_select_staff on public.audit_log
  for select to authenticated
  using (public.is_staff());

drop policy if exists audit_log_insert_staff on public.audit_log;
create policy audit_log_insert_staff on public.audit_log
  for insert to authenticated
  with check (public.is_staff() and (actor_id is null or actor_id = auth.uid()));

-- Sin políticas de UPDATE ni DELETE: nadie puede reescribir el historial.

-- ============================================================================
-- Verificación automática de la superficie anónima.
-- Falla la migración si alguna tabla se queda sin RLS o si el rol anónimo
-- puede leer algo que no sea la versión publicada.
-- ============================================================================
do $$
declare
  v_tables constant text[] := array[
    'profiles', 'practices', 'teachers', 'recurring_classes',
    'schedule_exceptions', 'closures', 'events',
    'publication_versions', 'audit_log'
  ];
  v_table text;
  v_sin_rls text;
begin
  select string_agg(c.relname, ', ' order by c.relname)
    into v_sin_rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = any (v_tables)
     and c.relrowsecurity is false;

  if v_sin_rls is not null then
    raise exception 'RLS sin activar en: %', v_sin_rls;
  end if;

  if not exists (select 1 from pg_roles where rolname = 'anon') then
    raise notice 'Rol «anon» inexistente (no es una instancia Supabase): se omite la comprobación de privilegios.';
    return;
  end if;

  foreach v_table in array v_tables loop
    if v_table <> 'publication_versions'
       and has_table_privilege('anon', format('public.%I', v_table), 'select') then
      raise exception 'El rol anónimo no debe poder leer la tabla %', v_table;
    end if;

    if has_table_privilege('anon', format('public.%I', v_table),
                           'insert, update, delete') then
      raise exception 'El rol anónimo no debe poder escribir en la tabla %', v_table;
    end if;
  end loop;

  if not has_table_privilege('anon', 'public.publication_versions', 'select') then
    raise exception 'El rol anónimo debe poder leer publication_versions (versión vigente)';
  end if;
end
$$;
