/**
 * Ananda Yoga · Datos de demostración del modo local
 * ---------------------------------------------------
 * Copia de las prácticas y del horario de ejemplo que vivían dentro de
 * `index.html`. Sirven para que el panel se pueda usar sin Supabase.
 *
 * IMPORTANTE: NADA de esto está validado por la propietaria del centro. Ni el
 * horario, ni los aforos, ni los textos, ni los eventos. Todas las filas van
 * marcadas con `demo: true` y el panel muestra el aviso de `DEMO_AVISO`.
 *
 * Las fechas se calculan al sembrar (relativas a hoy) para que la demostración
 * no quede caducada con el paso de las semanas.
 */

import { newId, nowISO } from './repository.js';

export const DEMO_AVISO =
  'Datos de demostración: el horario, los aforos, los textos y los eventos son ejemplos ' +
  'NO validados por la propietaria del centro. Sirven solo para probar el panel.';

/* ══════════ Utilidades de fecha (ISO YYYY-MM-DD, zona Europe/Madrid) ══════════ */

const FMT_MADRID = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Fecha de hoy en Europe/Madrid. */
export function todayISO() {
  const p = Object.fromEntries(FMT_MADRID.formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Suma (o resta) días a una fecha ISO. Aritmética en UTC: sin saltos de horario. */
export function addDaysISO(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d) + days * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Día ISO de la semana de una fecha: 1 = lunes … 7 = domingo. */
export function isoWeekday(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

/** Primera fecha >= `fromISO` cuyo día ISO sea `weekday`. */
export function nextWeekdayISO(weekday, fromISO = todayISO()) {
  const diff = (weekday - isoWeekday(fromISO) + 7) % 7;
  return addDaysISO(fromISO, diff);
}

/* ══════════ Catálogo de prácticas (copiado de index.html) ══════════ */

const PRACTICAS_DEMO = [
  {
    slug: 'hatha',
    name: 'Hatha Yoga',
    intention: 'equilibrar',
    default_intensity: 2,
    level: 'Todos los niveles',
    full_description:
      'La raíz de la práctica: posturas sostenidas, respiración consciente y un ritmo amable que construye fuerza y serenidad a la vez.',
    short_description: 'Para casi cualquier persona, también si es tu primera vez.',
  },
  {
    slug: 'vinyasa',
    name: 'Hatha Vinyasa',
    intention: 'activar',
    default_intensity: 3,
    level: 'Nivel medio',
    full_description:
      'El movimiento se encadena con la respiración: cada inhalación abre, cada exhalación asienta. Dinámico sin dejar de ser consciente.',
    short_description: 'Si ya conoces las posturas básicas y te apetece fluir.',
  },
  {
    slug: 'flow',
    name: 'Hatha Flow',
    intention: 'activar',
    default_intensity: 3,
    level: 'Nivel medio',
    full_description:
      'Secuencias fluidas y continuas que despiertan el cuerpo y encienden la energía sin perder la escucha interna.',
    short_description: 'Para activarte y sudar con presencia.',
  },
  {
    slug: 'terapeutico',
    name: 'Yoga terapéutico',
    intention: 'cuidar',
    default_intensity: 1,
    level: 'Adaptado a cada persona',
    full_description:
      'Una práctica adaptada a tu cuerpo y a tu momento, con soportes y atención cercana. Acompaña molestias cotidianas y épocas delicadas.',
    short_description: 'Si buscas una práctica muy cuidada y personalizada.',
  },
  {
    slug: 'yin',
    name: 'Yin Yoga',
    intention: 'soltar',
    default_intensity: 1,
    level: 'Todos los niveles',
    full_description:
      'Posturas pasivas sostenidas varios minutos que llegan al tejido profundo. Quietud que suelta lo que el día ha ido apretando.',
    short_description: 'Para soltar tensión física y mental, sin exigencia.',
  },
  {
    slug: 'restaurativo',
    name: 'Yoga restaurativo',
    intention: 'soltar',
    default_intensity: 1,
    level: 'Todos los niveles',
    full_description:
      'Mantas, bolsters y tiempo. El cuerpo se apoya por completo y el sistema nervioso entiende, por fin, que puede descansar.',
    short_description: 'Para épocas de cansancio, estrés o poca energía.',
  },
  {
    slug: 'meditacion',
    name: 'Meditación',
    intention: 'calmar',
    default_intensity: 1,
    level: 'Todos los niveles',
    full_description:
      'Sentarse, respirar y observar. Práctica guiada para entrenar la atención y hacer espacio en la mente.',
    short_description: 'Para cualquier persona; no hace falta experiencia.',
  },
  {
    slug: 'nidra',
    name: 'Yoga Nidra',
    intention: 'calmar',
    default_intensity: 1,
    level: 'Todos los niveles',
    full_description:
      'El «sueño consciente»: una relajación guiada, tumbada e inmóvil, que descansa tanto como varias horas de sueño.',
    short_description: 'Si te cuesta desconectar o descansar de verdad.',
  },
  {
    slug: 'sonoterapia',
    name: 'Sonoterapia',
    intention: 'calmar',
    default_intensity: 1,
    level: 'Todos los niveles',
    full_description:
      'Cuencos, gong y voz. La vibración del sonido envuelve el cuerpo y lo lleva a un estado de calma profunda.',
    short_description: 'Para calmar la mente cuando pensar ya no ayuda.',
  },
];

/* ══════════ Horario semanal (copiado de index.html; día ISO 1 = lunes) ══════════ */

const SESIONES_DEMO = [
  { weekday: 1, start_time: '09:30', slug: 'hatha', duration_min: 75, spots_available: 5 },
  { weekday: 1, start_time: '18:30', slug: 'flow', duration_min: 60, spots_available: 4 },
  { weekday: 1, start_time: '20:00', slug: 'yin', duration_min: 75, spots_available: 7 },
  { weekday: 2, start_time: '09:30', slug: 'vinyasa', duration_min: 60, spots_available: 6 },
  { weekday: 2, start_time: '17:30', slug: 'terapeutico', duration_min: 75, spots_available: 3 },
  { weekday: 2, start_time: '19:30', slug: 'meditacion', duration_min: 45, spots_available: 9 },
  { weekday: 3, start_time: '09:30', slug: 'hatha', duration_min: 75, spots_available: 2 },
  { weekday: 3, start_time: '18:30', slug: 'vinyasa', duration_min: 60, spots_available: 5 },
  { weekday: 3, start_time: '20:00', slug: 'restaurativo', duration_min: 75, spots_available: 8 },
  { weekday: 4, start_time: '09:30', slug: 'terapeutico', duration_min: 75, spots_available: 4 },
  { weekday: 4, start_time: '18:30', slug: 'flow', duration_min: 60, spots_available: 0 },
  { weekday: 4, start_time: '20:00', slug: 'nidra', duration_min: 45, spots_available: 10 },
  { weekday: 5, start_time: '09:30', slug: 'hatha', duration_min: 75, spots_available: 6 },
  { weekday: 5, start_time: '18:00', slug: 'yin', duration_min: 75, spots_available: 3 },
  { weekday: 5, start_time: '19:45', slug: 'sonoterapia', duration_min: 60, spots_available: 0 },
  { weekday: 6, start_time: '10:00', slug: 'flow', duration_min: 60, spots_available: 7 },
  { weekday: 6, start_time: '11:30', slug: 'meditacion', duration_min: 45, spots_available: 12 },
];

const AFORO_DEMO = 14;
const SALA_DEMO = 'Sala principal';

/* ══════════ Construcción de la semilla ══════════ */

/**
 * Estado inicial completo del modo demostración.
 * @returns {object} almacén con practices, teachers, classes, exceptions,
 *                   closures, events, publications y audit.
 */
export function buildDemoSeed() {
  const ts = nowISO();
  const hoy = todayISO();
  // Las series arrancan tres semanas atrás, en lunes: así la semana en curso sale
  // completa en la web y el panel se parece a un centro que ya lleva tiempo abierto.
  const inicioSeries = (() => {
    const d = new Date(`${hoy}T00:00:00`);
    const diaISO = d.getDay() === 0 ? 7 : d.getDay();
    d.setDate(d.getDate() - (diaISO - 1) - 21);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  const practices = PRACTICAS_DEMO.map((p, i) => ({
    id: newId(),
    slug: p.slug,
    name: p.name,
    short_description: p.short_description,
    full_description: p.full_description,
    intention: p.intention,
    default_intensity: p.default_intensity,
    level: p.level,
    color_variant: p.intention,
    active: true,
    sort_order: i + 1,
    created_at: ts,
    updated_at: ts,
    demo: true,
  }));

  const teachers = [
    {
      id: newId(),
      slug: 'equipo-ananda',
      name: 'Equipo Ananda',
      bio: 'Profesora o profesor del centro. Ficha de demostración pendiente de redactar.',
      active: true,
      created_at: ts,
      updated_at: ts,
      demo: true,
    },
    {
      id: newId(),
      slug: 'profesora-invitada',
      name: 'Profesora invitada',
      bio: 'Ficha de demostración para probar la asignación de profesorado.',
      active: true,
      created_at: ts,
      updated_at: ts,
      demo: true,
    },
  ];

  const practicePorSlug = new Map(practices.map((p) => [p.slug, p]));
  const equipo = teachers[0];

  const classes = SESIONES_DEMO.map((s) => {
    const practice = practicePorSlug.get(s.slug);
    return {
      id: newId(),
      practice_id: practice.id,
      teacher_id: equipo.id,
      title: null, // sin título propio: se usa el nombre de la práctica
      weekday: s.weekday,
      start_time: s.start_time,
      duration_min: s.duration_min,
      intensity: practice.default_intensity,
      level: practice.level,
      capacity: AFORO_DEMO,
      spots_available: s.spots_available,
      location: SALA_DEMO,
      color_variant: practice.color_variant,
      status: 'active',
      visible: true,
      start_date: inicioSeries,
      end_date: null,
      notes: 'Horario de demostración, sin validar.',
      created_at: ts,
      updated_at: ts,
      created_by: null,
      demo: true,
    };
  });

  // Una cancelación suelta y una clase extra, para que el calendario del panel
  // muestre los dos tipos de excepción desde el primer momento.
  const claseMiercoles = classes.find((c) => c.weekday === 3 && c.start_time === '18:30');
  const exceptions = [
    {
      id: newId(),
      recurring_class_id: claseMiercoles.id,
      exception_date: addDaysISO(nextWeekdayISO(3, hoy), 7),
      type: 'cancelled',
      new_start_time: null,
      new_duration_min: null,
      new_teacher_id: null,
      new_capacity: null,
      new_spots_available: null,
      practice_id: null,
      title: null,
      reason: 'Formación del equipo (ejemplo)',
      created_at: ts,
      created_by: null,
      demo: true,
    },
    {
      id: newId(),
      recurring_class_id: null,
      exception_date: addDaysISO(nextWeekdayISO(7, hoy), 7),
      type: 'extra',
      new_start_time: '11:00',
      new_duration_min: 90,
      new_teacher_id: teachers[1].id,
      new_capacity: 18,
      new_spots_available: 18,
      practice_id: practicePorSlug.get('sonoterapia').id,
      title: 'Baño de sonido de domingo (ejemplo)',
      reason: 'Sesión especial de demostración',
      created_at: ts,
      created_by: null,
      demo: true,
    },
  ];

  const closures = [
    {
      id: newId(),
      start_date: addDaysISO(hoy, 21),
      end_date: addDaysISO(hoy, 35),
      reason: 'Vacaciones de verano (ejemplo)',
      created_at: ts,
      created_by: null,
      demo: true,
    },
  ];

  const events = [
    {
      id: newId(),
      title: 'Baño de sonido de luna llena',
      slug: 'bano-de-sonido-luna-llena',
      summary: 'Una hora y media de cuencos y gong para cerrar el mes. Evento de demostración.',
      description:
        'Sesión abierta de sonoterapia: te tumbas, te tapas y dejas que la vibración haga el resto. Texto de ejemplo, sin validar.',
      starts_at: `${addDaysISO(hoy, 14)}T19:00:00.000Z`,
      duration_min: 90,
      location: SALA_DEMO,
      capacity: 20,
      price_cents: 2000,
      image_url: null,
      booking_url: null,
      status: 'published',
      visible: true,
      created_at: ts,
      updated_at: ts,
      created_by: null,
      demo: true,
    },
    {
      id: newId(),
      title: 'Taller de respiración consciente',
      slug: 'taller-respiracion-consciente',
      summary: 'Borrador de taller para probar el flujo de eventos. No anunciado.',
      description: 'Contenido pendiente de definir con la propietaria.',
      starts_at: `${addDaysISO(hoy, 42)}T10:00:00.000Z`,
      duration_min: 120,
      location: SALA_DEMO,
      capacity: 16,
      price_cents: null,
      image_url: null,
      booking_url: null,
      status: 'draft',
      visible: false,
      created_at: ts,
      updated_at: ts,
      created_by: null,
      demo: true,
    },
  ];

  return {
    version: 1,
    demo: true,
    aviso: DEMO_AVISO,
    seeded_at: ts,
    practices,
    teachers,
    classes,
    exceptions,
    closures,
    events,
    publications: [],
    audit: [
      {
        id: newId(),
        actor_id: null,
        actor_email: 'demostracion@ananda.local',
        action: 'create',
        entity: 'seed',
        entity_id: null,
        summary: 'Datos de demostración cargados (sin validar).',
        created_at: ts,
      },
    ],
  };
}

export default buildDemoSeed;
