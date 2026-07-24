/**
 * Constantes compartidas · Ananda Yoga
 *
 * Vocabulario único para el núcleo del horario, el panel y la web pública.
 * Identificadores en inglés; etiquetas de interfaz en castellano.
 *
 * Módulo ES nativo, sin dependencias. Importable desde navegador y desde Node 18+.
 */

/** Zona horaria del centro. Las horas se guardan como texto de reloj local. */
export const TIMEZONE = 'Europe/Madrid';

/* ------------------------------------------------------------------ *
 * Calendario
 * ------------------------------------------------------------------ */

/** Día ISO-8601: 1 = lunes … 7 = domingo. */
export const WEEKDAY_MIN = 1;
export const WEEKDAY_MAX = 7;

/** Nombres de día indexados por día ISO (1..7). */
export const WEEKDAY_NAMES = Object.freeze({
  1: 'lunes',
  2: 'martes',
  3: 'miércoles',
  4: 'jueves',
  5: 'viernes',
  6: 'sábado',
  7: 'domingo'
});

/** Abreviaturas de día indexadas por día ISO (1..7). */
export const WEEKDAY_SHORT_NAMES = Object.freeze({
  1: 'lun',
  2: 'mar',
  3: 'mié',
  4: 'jue',
  5: 'vie',
  6: 'sáb',
  7: 'dom'
});

/** Lista ordenada de días, cómoda para pintar selectores. */
export const WEEKDAYS = Object.freeze([1, 2, 3, 4, 5, 6, 7].map((value) =>
  Object.freeze({ value, name: WEEKDAY_NAMES[value], short: WEEKDAY_SHORT_NAMES[value] })
));

/** Nombres de mes, índice 0 = enero. */
export const MONTH_NAMES = Object.freeze([
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
]);

/** Abreviaturas de mes, índice 0 = enero. */
export const MONTH_SHORT_NAMES = Object.freeze([
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic'
]);

/* ------------------------------------------------------------------ *
 * Estados y tipos
 * ------------------------------------------------------------------ */

/** Estado de una sesión ya expandida (contrato §2). */
export const SESSION_STATUS = Object.freeze({
  SCHEDULED: 'scheduled',
  CANCELLED: 'cancelled',
  MOVED: 'moved',
  FULL: 'full',
  WAITLIST: 'waitlist'
});

export const SESSION_STATUS_VALUES = Object.freeze(Object.values(SESSION_STATUS));

export const SESSION_STATUS_LABELS = Object.freeze({
  scheduled: 'Programada',
  cancelled: 'Cancelada',
  moved: 'Cambio de hora',
  full: 'Completa',
  waitlist: 'Lista de espera'
});

/** Tipo de excepción sobre una fecha concreta. */
export const EXCEPTION_TYPE = Object.freeze({
  CANCELLED: 'cancelled',
  MOVED: 'moved',
  MODIFIED: 'modified',
  EXTRA: 'extra'
});

export const EXCEPTION_TYPE_VALUES = Object.freeze(Object.values(EXCEPTION_TYPE));

export const EXCEPTION_TYPE_LABELS = Object.freeze({
  cancelled: 'Clase cancelada',
  moved: 'Cambio de hora',
  modified: 'Clase modificada',
  extra: 'Sesión suelta'
});

/** Estado de una serie semanal. */
export const CLASS_STATUS = Object.freeze({
  ACTIVE: 'active',
  INACTIVE: 'inactive',
  ARCHIVED: 'archived'
});

export const CLASS_STATUS_VALUES = Object.freeze(Object.values(CLASS_STATUS));

export const CLASS_STATUS_LABELS = Object.freeze({
  active: 'Activa',
  inactive: 'Pausada',
  archived: 'Archivada'
});

/** Estado de un evento. */
export const EVENT_STATUS = Object.freeze({
  DRAFT: 'draft',
  PUBLISHED: 'published',
  CANCELLED: 'cancelled',
  ARCHIVED: 'archived'
});

export const EVENT_STATUS_VALUES = Object.freeze(Object.values(EVENT_STATUS));

export const EVENT_STATUS_LABELS = Object.freeze({
  draft: 'Borrador',
  published: 'Publicado',
  cancelled: 'Cancelado',
  archived: 'Archivado'
});

/** Estados de evento que viajan en la instantánea publicada. */
export const PUBLISHABLE_EVENT_STATUS = Object.freeze([
  EVENT_STATUS.PUBLISHED,
  EVENT_STATUS.CANCELLED
]);

/* ------------------------------------------------------------------ *
 * Catálogo de prácticas
 * ------------------------------------------------------------------ */

/** Intención de una práctica. */
export const INTENTIONS = Object.freeze([
  'activar', 'equilibrar', 'cuidar', 'soltar', 'calmar'
]);

export const INTENTION_LABELS = Object.freeze({
  activar: 'Activar',
  equilibrar: 'Equilibrar',
  cuidar: 'Cuidar',
  soltar: 'Soltar',
  calmar: 'Calmar'
});

/** Slugs de práctica previstos en el contrato de datos. */
export const PRACTICE_SLUGS = Object.freeze([
  'hatha', 'vinyasa', 'flow', 'terapeutico', 'yin',
  'restaurativo', 'meditacion', 'nidra', 'sonoterapia'
]);

export const INTENSITY_MIN = 1;
export const INTENSITY_MAX = 3;

export const INTENSITY_LABELS = Object.freeze({
  1: 'Suave',
  2: 'Media',
  3: 'Intensa'
});

/* ------------------------------------------------------------------ *
 * Roles y auditoría
 * ------------------------------------------------------------------ */

export const ROLES = Object.freeze({
  OWNER: 'owner',
  EDITOR: 'editor',
  VIEWER: 'viewer'
});

export const ROLE_VALUES = Object.freeze(Object.values(ROLES));

export const ROLE_LABELS = Object.freeze({
  owner: 'Propietaria',
  editor: 'Editora',
  viewer: 'Solo lectura'
});

export const AUDIT_ACTIONS = Object.freeze([
  'create', 'update', 'delete', 'publish', 'rollback',
  'cancel', 'restore', 'copy_week', 'close'
]);

/* ------------------------------------------------------------------ *
 * Límites y valores por defecto
 * ------------------------------------------------------------------ */

/** Tope de seguridad de sesiones generadas por llamada a expandSchedule. */
export const MAX_SESSIONS_PER_EXPANSION = 500;

/** Ventana habitual de publicación, en días. */
export const DEFAULT_SNAPSHOT_RANGE_DAYS = 90;

/** Duración por defecto de una sesión cuando el dato falta, en minutos. */
export const DEFAULT_DURATION_MIN = 60;

export const MIN_DURATION_MIN = 5;
export const MAX_DURATION_MIN = 480;

/** Nombre mostrado cuando una clase no tiene profesora asignada. */
export const DEFAULT_TEACHER_NAME = 'Equipo Ananda';

/** Título mostrado cuando ni la clase ni la práctica aportan nombre. */
export const DEFAULT_SESSION_TITLE = 'Clase de yoga';

/** Título de una sesión suelta sin práctica identificada. */
export const DEFAULT_EXTRA_TITLE = 'Sesión especial';

/** Motivo mostrado cuando un cierre no indica uno. */
export const DEFAULT_CLOSURE_REASON = 'Centro cerrado';

/** Motivo mostrado cuando una excepción de cancelación no indica uno. */
export const DEFAULT_CANCELLED_REASON = 'Clase cancelada';

export const MAX_TITLE_LENGTH = 120;
export const MAX_EVENT_TITLE_LENGTH = 160;
export const MAX_SHORT_TEXT_LENGTH = 280;
export const MAX_LONG_TEXT_LENGTH = 4000;

/* ------------------------------------------------------------------ *
 * Formatos
 * ------------------------------------------------------------------ */

/** Fecha ISO `YYYY-MM-DD`. */
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Hora `HH:MM` o `HH:MM:SS` en 24 h (Postgres devuelve `time` con segundos). */
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/** Marca temporal ISO con hora, con o sin zona. */
export const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}[T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?(\.\d{1,6})?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)?$/;

/** Slug en minúsculas separado por guiones. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Enlaces admitidos en eventos. */
export const URL_RE = /^https?:\/\/\S+$/i;

/* ------------------------------------------------------------------ *
 * Marca
 * ------------------------------------------------------------------ */

/** Paleta de marca. Fuente única para panel y web pública. */
export const BRAND_COLORS = Object.freeze({
  azul: '#0259AE',
  azulMedio: '#0974C0',
  agua: '#0198CE',
  turquesa: '#10AED2',
  cian: '#34C5E4',
  hielo: '#C0EFF7',
  tinta: '#063B64',
  blanco: '#FFFFFF'
});

/** Variantes de color asignables a una práctica o a una clase. */
export const COLOR_VARIANTS = Object.freeze([
  'azul', 'azul-medio', 'agua', 'turquesa', 'cian', 'hielo'
]);

/** Tipografías del sitio público. */
export const BRAND_FONTS = Object.freeze({
  serif: "'Cormorant Garamond', Georgia, serif",
  sans: "'Karla', system-ui, sans-serif"
});
