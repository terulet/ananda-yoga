-- ############################################################################
-- ##                                                                        ##
-- ##   DATOS DE DEMOSTRACIÓN · NO VALIDADOS POR LA PROPIETARIA              ##
-- ##                                                                        ##
-- ##   Todo lo que hay en este archivo es material de ejemplo para poder    ##
-- ##   ver el panel y la web funcionando. Los horarios, las plazas, el      ##
-- ##   aforo, la sala y los niveles NO están confirmados: se copiaron del   ##
-- ##   prototipo (constantes PRACTICAS y SESIONES de index.html).           ##
-- ##                                                                        ##
-- ##   Antes de publicar en producción hay que repasarlo con la             ##
-- ##   propietaria del centro y sustituirlo por el horario real.            ##
-- ##                                                                        ##
-- ##   El archivo es idempotente: se puede ejecutar varias veces sin        ##
-- ##   duplicar nada ni pisar cambios ya hechos desde el panel.             ##
-- ##                                                                        ##
-- ############################################################################

-- ============================================================================
-- 1. Prácticas · los textos son los aprobados en el prototipo
-- ============================================================================
-- Mapeo de campos desde index.html:
--   d (descripción)  → full_description
--   q (¿para quién?) → short_description
--   g (intención)    → intention
--   int (intensidad) → default_intensity
-- level y color_variant se derivan de lo anterior y son PROVISIONALES.

insert into public.practices
  (slug, name, short_description, full_description, intention,
   default_intensity, level, color_variant, active, sort_order)
values
  ('hatha', 'Hatha Yoga',
   'Para casi cualquier persona, también si es tu primera vez.',
   'La raíz de la práctica: posturas sostenidas, respiración consciente y un ritmo amable que construye fuerza y serenidad a la vez.',
   'equilibrar', 2, 'Todos los niveles', 'azul-medio', true, 10),

  ('vinyasa', 'Hatha Vinyasa',
   'Si ya conoces las posturas básicas y te apetece fluir.',
   'El movimiento se encadena con la respiración: cada inhalación abre, cada exhalación asienta. Dinámico sin dejar de ser consciente.',
   'activar', 3, 'Nivel medio', 'turquesa', true, 20),

  ('flow', 'Hatha Flow',
   'Para activarte y sudar con presencia.',
   'Secuencias fluidas y continuas que despiertan el cuerpo y encienden la energía sin perder la escucha interna.',
   'activar', 3, 'Nivel medio', 'turquesa', true, 30),

  ('terapeutico', 'Yoga terapéutico',
   'Si buscas una práctica muy cuidada y personalizada.',
   'Una práctica adaptada a tu cuerpo y a tu momento, con soportes y atención cercana. Acompaña molestias cotidianas y épocas delicadas.',
   'cuidar', 1, 'Todos los niveles', 'agua', true, 40),

  ('yin', 'Yin Yoga',
   'Para soltar tensión física y mental, sin exigencia.',
   'Posturas pasivas sostenidas varios minutos que llegan al tejido profundo. Quietud que suelta lo que el día ha ido apretando.',
   'soltar', 1, 'Todos los niveles', 'cian', true, 50),

  ('restaurativo', 'Yoga restaurativo',
   'Para épocas de cansancio, estrés o poca energía.',
   'Mantas, bolsters y tiempo. El cuerpo se apoya por completo y el sistema nervioso entiende, por fin, que puede descansar.',
   'soltar', 1, 'Todos los niveles', 'cian', true, 60),

  ('meditacion', 'Meditación',
   'Para cualquier persona; no hace falta experiencia.',
   'Sentarse, respirar y observar. Práctica guiada para entrenar la atención y hacer espacio en la mente.',
   'calmar', 1, 'Todos los niveles', 'hielo', true, 70),

  ('nidra', 'Yoga Nidra',
   'Si te cuesta desconectar o descansar de verdad.',
   'El «sueño consciente»: una relajación guiada, tumbada e inmóvil, que descansa tanto como varias horas de sueño.',
   'calmar', 1, 'Todos los niveles', 'hielo', true, 80),

  ('sonoterapia', 'Sonoterapia',
   'Para calmar la mente cuando pensar ya no ayuda.',
   'Cuencos, gong y voz. La vibración del sonido envuelve el cuerpo y lo lleva a un estado de calma profunda.',
   'calmar', 1, 'Todos los niveles', 'hielo', true, 90)
on conflict (slug) do nothing;

-- ============================================================================
-- 2. Profesorado · ficha genérica provisional
-- ============================================================================
-- DEMOSTRACIÓN: no hay reparto real de clases por profesora. Hasta que la
-- propietaria lo confirme, todas las sesiones apuntan a esta ficha de equipo.

insert into public.teachers (slug, name, bio, active)
values
  ('equipo-ananda', 'Equipo Ananda',
   'Ficha genérica provisional: el reparto real de clases por profesora está pendiente de confirmar.',
   true)
on conflict (slug) do nothing;

-- ============================================================================
-- 3. Horario semanal de ejemplo
-- ============================================================================
-- DEMOSTRACIÓN: copiado de la constante SESIONES del prototipo.
--   weekday sigue el día ISO (1 = lunes … 7 = domingo), igual que el prototipo.
--   spots_available son las «plazas libres» inventadas del prototipo.
--   capacity y location NO están confirmados.
--
-- La inserción se salta cualquier franja (día + hora) que ya exista, de modo
-- que reejecutar el seed nunca duplica ni sobrescribe el trabajo del panel.

with demo (weekday, start_time, practice_slug, duration_min, spots_available, capacity) as (
  values
    -- lunes
    (1, time '09:30', 'hatha',        75,  5, 12),
    (1, time '18:30', 'flow',         60,  4, 12),
    (1, time '20:00', 'yin',          75,  7, 12),
    -- martes
    (2, time '09:30', 'vinyasa',      60,  6, 12),
    (2, time '17:30', 'terapeutico',  75,  3,  8),
    (2, time '19:30', 'meditacion',   45,  9, 14),
    -- miércoles
    (3, time '09:30', 'hatha',        75,  2, 12),
    (3, time '18:30', 'vinyasa',      60,  5, 12),
    (3, time '20:00', 'restaurativo', 75,  8, 12),
    -- jueves
    (4, time '09:30', 'terapeutico',  75,  4,  8),
    (4, time '18:30', 'flow',         60,  0, 12),
    (4, time '20:00', 'nidra',        45, 10, 14),
    -- viernes
    (5, time '09:30', 'hatha',        75,  6, 12),
    (5, time '18:00', 'yin',          75,  3, 12),
    (5, time '19:45', 'sonoterapia',  60,  0, 14),
    -- sábado
    (6, time '10:00', 'flow',         60,  7, 12),
    (6, time '11:30', 'meditacion',   45, 12, 14)
)
insert into public.recurring_classes
  (practice_id, teacher_id, weekday, start_time, duration_min, intensity, level,
   capacity, spots_available, location, color_variant, status, visible,
   start_date, notes)
select
  p.id,
  t.id,
  d.weekday,
  d.start_time,
  d.duration_min,
  p.default_intensity,
  p.level,
  d.capacity,
  d.spots_available,
  'Sala principal',
  p.color_variant,
  'active',
  true,
  -- Tres semanas atrás, en lunes: así la semana en curso sale completa en la web.
  date_trunc('week', current_date)::date - 21,
  'DEMOSTRACIÓN: horario de ejemplo no validado por la propietaria.'
from demo d
join public.practices p on p.slug = d.practice_slug
left join public.teachers t on t.slug = 'equipo-ananda'
where not exists (
  select 1
    from public.recurring_classes rc
   where rc.weekday = d.weekday
     and rc.start_time = d.start_time
);

-- ============================================================================
-- 4. Rastro en el registro de actividad
-- ============================================================================
-- Deja constancia visible en el panel de que estos datos son de demostración.

insert into public.audit_log (actor_id, actor_email, action, entity, entity_id, summary)
select null::uuid, null::text, 'create', 'seed', null::uuid,
       'Cargados datos de DEMOSTRACIÓN no validados por la propietaria (prácticas, equipo y horario de ejemplo).'
where not exists (
  select 1 from public.audit_log where entity = 'seed'
);
