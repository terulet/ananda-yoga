-- ============================================================================
-- Ananda Yoga · 0003_functions.sql
-- Disparadores de mantenimiento y operaciones atómicas de publicación.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- updated_at automático
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function public.set_updated_at() is
  'Refresca updated_at en cada UPDATE. El cliente no necesita enviarlo.';

drop trigger if exists practices_set_updated_at on public.practices;
create trigger practices_set_updated_at
  before update on public.practices
  for each row execute function public.set_updated_at();

drop trigger if exists teachers_set_updated_at on public.teachers;
create trigger teachers_set_updated_at
  before update on public.teachers
  for each row execute function public.set_updated_at();

drop trigger if exists recurring_classes_set_updated_at on public.recurring_classes;
create trigger recurring_classes_set_updated_at
  before update on public.recurring_classes
  for each row execute function public.set_updated_at();

drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Perfil automático al crear una cuenta
--
-- No hay registro público: las cuentas las crea la propietaria desde Supabase.
-- Se asigna el rol mínimo ('viewer') y luego se promueve a editor u owner.
-- ----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
    'viewer'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Crea el perfil con rol viewer en cuanto aparece un usuario en auth.users.';

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- publish_schedule · publica una instantánea de forma atómica
--
-- Un solo enunciado desde el panel: desmarca la versión anterior, inserta la
-- nueva como vigente y deja constancia en audit_log. Si algo falla, no se
-- publica nada. El cerrojo consultivo evita que dos publicaciones simultáneas
-- choquen contra el índice único de is_current.
--
-- SECURITY DEFINER: comprueba el rol por sí misma en lugar de delegarlo en RLS,
-- porque necesita escribir en audit_log (tabla sin UPDATE para nadie).
-- ----------------------------------------------------------------------------
create or replace function public.publish_schedule(snapshot jsonb, nota text default null)
returns public.publication_versions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_variable
-- El parámetro se llama «snapshot» igual que la columna: ante la duda gana
-- siempre el parámetro.
declare
  v_actor uuid := auth.uid();
  v_email text;
  v_role  text;
  v_row   public.publication_versions;
begin
  if v_actor is null then
    raise exception 'Hay que iniciar sesión para publicar' using errcode = '42501';
  end if;

  select p.role, p.email into v_role, v_email
    from public.profiles p
   where p.id = v_actor;

  if v_role is null or v_role not in ('owner', 'editor') then
    raise exception 'No autorizado: publicar requiere rol editor u owner'
      using errcode = '42501';
  end if;

  if snapshot is null or jsonb_typeof(snapshot) <> 'object' then
    raise exception 'La instantánea debe ser un objeto JSON' using errcode = '22023';
  end if;

  if snapshot -> 'sessions' is null or jsonb_typeof(snapshot -> 'sessions') <> 'array' then
    raise exception 'La instantánea debe incluir el array «sessions»' using errcode = '22023';
  end if;

  -- Serializa las publicaciones concurrentes hasta el final de la transacción.
  perform pg_advisory_xact_lock(hashtext('ananda.publish_schedule'));

  update public.publication_versions
     set is_current = false
   where is_current;

  insert into public.publication_versions (snapshot, published_by, note, is_current)
  values (snapshot, v_actor, nullif(trim(coalesce(nota, '')), ''), true)
  returning * into v_row;

  -- La instantánea publica su propio número de versión y su fecha real.
  update public.publication_versions pv
     set snapshot = pv.snapshot || jsonb_build_object(
           'version', v_row.version,
           'publishedAt', to_char(v_row.published_at at time zone 'UTC',
                                  'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         )
   where pv.id = v_row.id
  returning pv.* into v_row;

  insert into public.audit_log (actor_id, actor_email, action, entity, entity_id, summary)
  values (v_actor, v_email, 'publish', 'publication_versions', v_row.id,
          format('Publicada la versión %s con %s sesiones',
                 v_row.version,
                 jsonb_array_length(v_row.snapshot -> 'sessions')));

  return v_row;
end;
$$;

comment on function public.publish_schedule(jsonb, text) is
  'Publica una instantánea del horario: desmarca la anterior, inserta la nueva como vigente y registra la acción. Todo o nada.';

-- ----------------------------------------------------------------------------
-- rollback_to_version · vuelve a una publicación anterior
--
-- No borra ni reescribe historial: copia la instantánea antigua en una versión
-- nueva. Así siempre se puede deshacer el deshacer.
-- ----------------------------------------------------------------------------
create or replace function public.rollback_to_version(version_id uuid)
returns public.publication_versions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor  uuid := auth.uid();
  v_email  text;
  v_role   text;
  v_source public.publication_versions;
  v_row    public.publication_versions;
begin
  if v_actor is null then
    raise exception 'Hay que iniciar sesión para restaurar una versión' using errcode = '42501';
  end if;

  select p.role, p.email into v_role, v_email
    from public.profiles p
   where p.id = v_actor;

  if v_role is distinct from 'owner' then
    raise exception 'No autorizado: restaurar una versión requiere rol owner'
      using errcode = '42501';
  end if;

  select * into v_source
    from public.publication_versions
   where id = version_id;

  if not found then
    raise exception 'No existe la versión indicada' using errcode = 'P0002';
  end if;

  perform pg_advisory_xact_lock(hashtext('ananda.publish_schedule'));

  update public.publication_versions
     set is_current = false
   where is_current;

  insert into public.publication_versions (snapshot, published_by, note, is_current)
  values (v_source.snapshot, v_actor,
          format('Restaurada la versión %s', v_source.version), true)
  returning * into v_row;

  update public.publication_versions pv
     set snapshot = pv.snapshot || jsonb_build_object(
           'version', v_row.version,
           'publishedAt', to_char(v_row.published_at at time zone 'UTC',
                                  'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'rolledBackFrom', v_source.version
         )
   where pv.id = v_row.id
  returning pv.* into v_row;

  insert into public.audit_log (actor_id, actor_email, action, entity, entity_id, summary)
  values (v_actor, v_email, 'rollback', 'publication_versions', v_row.id,
          format('Restaurada la versión %s como versión %s',
                 v_source.version, v_row.version));

  return v_row;
end;
$$;

comment on function public.rollback_to_version(uuid) is
  'Vuelve a una publicación anterior copiándola en una versión nueva. Solo owner.';

-- ----------------------------------------------------------------------------
-- Permisos de ejecución
-- ----------------------------------------------------------------------------
revoke execute on function public.publish_schedule(jsonb, text) from public;
revoke execute on function public.rollback_to_version(uuid) from public;
grant execute on function public.publish_schedule(jsonb, text) to authenticated;
grant execute on function public.rollback_to_version(uuid) to authenticated;
