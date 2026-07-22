/**
 * Núcleo lógico del horario · Ananda Yoga
 *
 * Implementa la API del contrato de datos §3. Todas las funciones son puras:
 * sin DOM, sin red y sin leer el reloj del sistema (el instante actual llega
 * siempre por parámetro: `nowISO`, `from`, `publishedAt`).
 *
 * DECISIÓN SOBRE FECHAS Y ZONA HORARIA
 * Las fechas viajan como cadenas ISO `YYYY-MM-DD` y las horas como cadenas de
 * reloj `HH:MM` en 24 h. Toda la aritmética de calendario se hace con `Date.UTC`
 * sobre medianoches UTC: sumar días es sumar 86 400 000 ms sin sorpresas de
 * horario de verano. Las horas del centro (Europe/Madrid) se tratan como texto
 * de reloj de pared y nunca se convierten de zona: si una clase es a las 18:30,
 * lo es también el día que cambia la hora. Comparar fechas ISO es comparar
 * cadenas, porque el formato es lexicográficamente ordenable.
 *
 * Módulo ES nativo, sin dependencias. Importable desde navegador y desde Node 18+.
 */

import {
  CLASS_STATUS,
  CLASS_STATUS_VALUES,
  DEFAULT_CANCELLED_REASON,
  DEFAULT_CLOSURE_REASON,
  DEFAULT_DURATION_MIN,
  DEFAULT_EXTRA_TITLE,
  DEFAULT_SESSION_TITLE,
  DEFAULT_TEACHER_NAME,
  EVENT_STATUS_VALUES,
  EXCEPTION_TYPE,
  INTENSITY_MAX,
  INTENSITY_MIN,
  ISO_DATE_RE,
  ISO_DATETIME_RE,
  MAX_DURATION_MIN,
  MAX_EVENT_TITLE_LENGTH,
  MAX_LONG_TEXT_LENGTH,
  MAX_SESSIONS_PER_EXPANSION,
  MAX_SHORT_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_DURATION_MIN,
  MONTH_NAMES,
  MONTH_SHORT_NAMES,
  PUBLISHABLE_EVENT_STATUS,
  SESSION_STATUS,
  SLUG_RE,
  URL_RE,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT_NAMES
} from './constants.js';

const MS_PER_DAY = 86400000;

/* ================================================================== *
 * 1. Utilidades de fecha y hora
 * ================================================================== */

/**
 * Comprueba que una cadena es una fecha ISO real (rechaza 2026-02-30).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDateISO(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Comprueba que una cadena es una marca temporal ISO con hora.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidDateTimeISO(value) {
  if (typeof value !== 'string' || !ISO_DATETIME_RE.test(value.trim())) return false;
  return isValidDateISO(value.trim().slice(0, 10));
}

/** Devuelve la fecha ISO si es válida; si no, null. */
function normalizeDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 10);
  return isValidDateISO(trimmed) ? trimmed : null;
}

/** Medianoche UTC en milisegundos de una fecha ISO válida. */
function dateToUTC(dateISO) {
  return Date.UTC(
    Number(dateISO.slice(0, 4)),
    Number(dateISO.slice(5, 7)) - 1,
    Number(dateISO.slice(8, 10))
  );
}

/** Convierte milisegundos UTC a fecha ISO. */
function utcToDate(ms) {
  const date = new Date(ms);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Suma días (o los resta con valores negativos) a una fecha ISO.
 * @param {string} dateISO
 * @param {number} days
 * @returns {string|null} fecha ISO resultante
 */
export function addDays(dateISO, days) {
  const base = normalizeDate(dateISO);
  if (!base || !Number.isFinite(days)) return null;
  return utcToDate(dateToUTC(base) + Math.trunc(days) * MS_PER_DAY);
}

/**
 * Días naturales entre dos fechas ISO (b - a).
 * @param {string} fromISO
 * @param {string} toISO
 * @returns {number|null}
 */
export function daysBetween(fromISO, toISO) {
  const a = normalizeDate(fromISO);
  const b = normalizeDate(toISO);
  if (!a || !b) return null;
  return Math.round((dateToUTC(b) - dateToUTC(a)) / MS_PER_DAY);
}

/**
 * Día de la semana ISO de una fecha: 1 = lunes … 7 = domingo.
 * @param {string} dateISO
 * @returns {number|null}
 */
export function isoWeekday(dateISO) {
  const date = normalizeDate(dateISO);
  if (!date) return null;
  const day = new Date(dateToUTC(date)).getUTCDay();
  return day === 0 ? 7 : day;
}

/**
 * Normaliza una hora a `HH:MM` (acepta `H:MM` y `HH:MM:SS` de Postgres).
 * @param {unknown} value
 * @returns {string|null}
 */
export function normalizeTime(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Minutos transcurridos desde medianoche.
 * @param {string} time `HH:MM`
 * @returns {number|null}
 */
export function timeToMinutes(time) {
  const normalized = normalizeTime(time);
  if (!normalized) return null;
  return Number(normalized.slice(0, 2)) * 60 + Number(normalized.slice(3, 5));
}

/**
 * Hora `HH:MM` a partir de minutos desde medianoche (da la vuelta a las 24 h).
 * @param {number} minutes
 * @returns {string|null}
 */
export function minutesToTime(minutes) {
  if (!Number.isFinite(minutes)) return null;
  const total = ((Math.trunc(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Hora de fin de una sesión. Si cruza medianoche, devuelve la hora del día siguiente.
 * @param {string} startTime `HH:MM`
 * @param {number} durationMin
 * @returns {string|null}
 */
export function sessionEndTime(startTime, durationMin) {
  const start = timeToMinutes(startTime);
  if (start === null || !Number.isFinite(durationMin)) return null;
  return minutesToTime(start + Math.trunc(durationMin));
}

/**
 * Fecha en formato largo: «jueves 23 de julio de 2026».
 * @param {string} dateISO
 * @returns {string}
 */
export function formatDateHuman(dateISO) {
  const date = normalizeDate(dateISO);
  if (!date) return '';
  const weekday = WEEKDAY_NAMES[isoWeekday(date)];
  const day = Number(date.slice(8, 10));
  const month = MONTH_NAMES[Number(date.slice(5, 7)) - 1];
  return `${weekday} ${day} de ${month} de ${date.slice(0, 4)}`;
}

/**
 * Fecha en formato corto: «jue 23 jul 2026».
 * @param {string} dateISO
 * @returns {string}
 */
export function formatDateShort(dateISO) {
  const date = normalizeDate(dateISO);
  if (!date) return '';
  const weekday = WEEKDAY_SHORT_NAMES[isoWeekday(date)];
  const day = Number(date.slice(8, 10));
  const month = MONTH_SHORT_NAMES[Number(date.slice(5, 7)) - 1];
  return `${weekday} ${day} ${month} ${date.slice(0, 4)}`;
}

/* ================================================================== *
 * 2. Utilidades internas
 * ================================================================== */

/** Lee el primer nombre de campo presente (tolera snake_case y camelCase). */
function field(source, ...names) {
  if (!source || typeof source !== 'object') return undefined;
  for (const name of names) {
    if (source[name] !== undefined) return source[name];
  }
  return undefined;
}

/** Entero o null. Acepta cadenas numéricas. */
function toIntOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
}

/** Texto recortado o null. */
function toTextOrNull(value) {
  if (typeof value !== 'string') return value === undefined || value === null ? null : String(value);
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Índice Map por clave, ignorando filas sin esa clave. */
function indexBy(rows, key) {
  const map = new Map();
  if (!Array.isArray(rows)) return map;
  for (const row of rows) {
    const value = row && row[key];
    if (value !== undefined && value !== null && value !== '') map.set(value, row);
  }
  return map;
}

/** Rango normalizado de un cierre: acepta la fila de BD y la forma del snapshot. */
function normalizeClosure(closure) {
  if (!closure || typeof closure !== 'object') return null;
  const from = normalizeDate(field(closure, 'start_date', 'startDate', 'from'));
  const to = normalizeDate(field(closure, 'end_date', 'endDate', 'to')) || from;
  if (!from || !to) return null;
  return {
    from: from <= to ? from : to,
    to: from <= to ? to : from,
    reason: toTextOrNull(closure.reason) || DEFAULT_CLOSURE_REASON
  };
}

/** Comparador estable de sesiones: fecha, hora, título, id. */
function compareSessions(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.startTime !== b.startTime) return a.startTime < b.startTime ? -1 : 1;
  const titleA = a.title || '';
  const titleB = b.title || '';
  if (titleA !== titleB) return titleA < titleB ? -1 : 1;
  return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
}

/** Interpreta `nowISO` como reloj local del centro; ignora el desfase de zona. */
function parseNowISO(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value.trim());
  if (!match || !isValidDateISO(match[1])) return null;
  return { date: match[1], time: match[2] ? `${match[2]}:${match[3]}` : '00:00' };
}

/* ================================================================== *
 * 3. Expansión del horario
 * ================================================================== */

/**
 * Construye la sesión base de una clase recurrente en una fecha.
 * @private
 */
function buildBaseSession(cls, dateISO, startTime, lookups) {
  const practice = lookups.practiceById.get(field(cls, 'practice_id', 'practiceId')) || null;
  const teacher = lookups.teacherById.get(field(cls, 'teacher_id', 'teacherId')) || null;
  const duration = toIntOrNull(field(cls, 'duration_min', 'durationMin'));
  const intensity = toIntOrNull(cls.intensity);
  const practiceIntensity = toIntOrNull(field(practice || {}, 'default_intensity', 'defaultIntensity'));

  return {
    id: `${cls.id}:${dateISO}`,
    classId: cls.id ?? null,
    date: dateISO,
    weekday: isoWeekday(dateISO),
    startTime,
    durationMin: duration && duration > 0 ? duration : DEFAULT_DURATION_MIN,
    practiceSlug: practice ? practice.slug ?? null : null,
    title: toTextOrNull(cls.title) || (practice ? practice.name : null) || DEFAULT_SESSION_TITLE,
    intensity: intensity !== null ? intensity : practiceIntensity,
    level: toTextOrNull(cls.level) || (practice ? toTextOrNull(practice.level) : null),
    teacher: (teacher && toTextOrNull(teacher.name)) || DEFAULT_TEACHER_NAME,
    capacity: toIntOrNull(cls.capacity),
    spotsAvailable: toIntOrNull(field(cls, 'spots_available', 'spotsAvailable')),
    location: toTextOrNull(cls.location),
    status: SESSION_STATUS.SCHEDULED,
    reason: null
  };
}

/**
 * Construye una sesión suelta a partir de una excepción `extra`.
 * @private
 */
function buildExtraSession(exception, lookups) {
  const dateISO = normalizeDate(field(exception, 'exception_date', 'exceptionDate', 'date'));
  const startTime = normalizeTime(field(exception, 'new_start_time', 'newStartTime'));
  if (!dateISO || !startTime) return null;

  const practice = lookups.practiceById.get(field(exception, 'practice_id', 'practiceId')) || null;
  const title = toTextOrNull(exception.title) || (practice ? practice.name : null);
  // Sin práctica ni título no hay nada que mostrar: excepción huérfana, se ignora.
  if (!practice && !title) return null;

  const teacher = lookups.teacherById.get(field(exception, 'new_teacher_id', 'newTeacherId')) || null;
  const duration = toIntOrNull(field(exception, 'new_duration_min', 'newDurationMin'));

  return {
    id: `extra:${exception.id}`,
    classId: field(exception, 'recurring_class_id', 'recurringClassId') ?? null,
    date: dateISO,
    weekday: isoWeekday(dateISO),
    startTime,
    durationMin: duration && duration > 0 ? duration : DEFAULT_DURATION_MIN,
    practiceSlug: practice ? practice.slug ?? null : null,
    title: title || DEFAULT_EXTRA_TITLE,
    intensity: toIntOrNull(field(practice || {}, 'default_intensity', 'defaultIntensity')),
    level: practice ? toTextOrNull(practice.level) : null,
    teacher: (teacher && toTextOrNull(teacher.name)) || DEFAULT_TEACHER_NAME,
    capacity: toIntOrNull(field(exception, 'new_capacity', 'newCapacity')),
    spotsAvailable: toIntOrNull(field(exception, 'new_spots_available', 'newSpotsAvailable')),
    location: toTextOrNull(exception.location),
    status: SESSION_STATUS.SCHEDULED,
    reason: toTextOrNull(exception.reason)
  };
}

/**
 * Aplica una excepción `moved` o `modified` sobre una sesión ya generada.
 * @private
 */
function applyOverrides(session, exception, lookups) {
  const newStartTime = normalizeTime(field(exception, 'new_start_time', 'newStartTime'));
  if (newStartTime) session.startTime = newStartTime;

  const newDuration = toIntOrNull(field(exception, 'new_duration_min', 'newDurationMin'));
  if (newDuration !== null && newDuration > 0) session.durationMin = newDuration;

  const newTeacherId = field(exception, 'new_teacher_id', 'newTeacherId');
  if (newTeacherId) {
    const teacher = lookups.teacherById.get(newTeacherId);
    if (teacher) session.teacher = toTextOrNull(teacher.name) || session.teacher;
  }

  const newCapacity = toIntOrNull(field(exception, 'new_capacity', 'newCapacity'));
  if (newCapacity !== null) session.capacity = newCapacity;

  const newSpots = toIntOrNull(field(exception, 'new_spots_available', 'newSpotsAvailable'));
  if (newSpots !== null) session.spotsAvailable = newSpots;

  const newTitle = toTextOrNull(exception.title);
  if (newTitle) session.title = newTitle;

  const newPracticeId = field(exception, 'practice_id', 'practiceId');
  if (newPracticeId) {
    const practice = lookups.practiceById.get(newPracticeId);
    if (practice) {
      session.practiceSlug = practice.slug ?? session.practiceSlug;
      if (!newTitle) session.title = practice.name || session.title;
    }
  }

  const reason = toTextOrNull(exception.reason);
  if (reason) session.reason = reason;
}

/** Deriva `full` / `waitlist` a partir de las plazas libres. */
function deriveOccupancy(session) {
  if (session.status !== SESSION_STATUS.SCHEDULED) return;
  if (session.spotsAvailable === null || session.spotsAvailable === undefined) return;
  if (session.spotsAvailable === 0) session.status = SESSION_STATUS.FULL;
  else if (session.spotsAvailable < 0) session.status = SESSION_STATUS.WAITLIST;
}

/**
 * Expande series, excepciones y cierres en sesiones concretas dentro de un rango.
 *
 * Sigue el orden estricto del contrato §3: series activas → excepciones →
 * sesiones sueltas → cierres → ocupación → orden.
 *
 * @param {Object} input
 * @param {Array<Object>} [input.classes] filas de `recurring_classes`
 * @param {Array<Object>} [input.exceptions] filas de `schedule_exceptions`
 * @param {Array<Object>} [input.closures] filas de `closures`
 * @param {Array<Object>} [input.practices] catálogo de prácticas
 * @param {Array<Object>} [input.teachers] catálogo de profesoras
 * @param {string} input.from fecha ISO inicial (incluida)
 * @param {string} input.to fecha ISO final (incluida)
 * @returns {Array<Object>} sesiones ordenadas por fecha y hora
 */
export function expandSchedule({
  classes = [],
  exceptions = [],
  closures = [],
  practices = [],
  teachers = [],
  from,
  to
} = {}) {
  const rangeFrom = normalizeDate(from);
  const rangeTo = normalizeDate(to);
  if (!rangeFrom || !rangeTo || rangeFrom > rangeTo) return [];

  const lookups = {
    practiceById: indexBy(practices, 'id'),
    teacherById: indexBy(teachers, 'id')
  };

  // Excepciones indexadas por clase+fecha; las `extra` van aparte.
  const overrideByKey = new Map();
  const extras = [];
  for (const exception of Array.isArray(exceptions) ? exceptions : []) {
    if (!exception || typeof exception !== 'object') continue;
    const date = normalizeDate(field(exception, 'exception_date', 'exceptionDate', 'date'));
    if (!date) continue;
    if (exception.type === EXCEPTION_TYPE.EXTRA) {
      extras.push(exception);
      continue;
    }
    const classId = field(exception, 'recurring_class_id', 'recurringClassId');
    // Una excepción huérfana (sin clase) que no es `extra` no se puede aplicar.
    if (!classId) continue;
    overrideByKey.set(`${classId}|${date}`, exception);
  }

  // 1. Sesiones base de cada serie activa y visible.
  const sessions = [];
  let truncated = false;
  for (const cls of Array.isArray(classes) ? classes : []) {
    if (truncated) break;
    if (!cls || typeof cls !== 'object' || !cls.id) continue;
    if (cls.status !== CLASS_STATUS.ACTIVE) continue;
    if (cls.visible === false) continue;

    const weekday = toIntOrNull(cls.weekday);
    if (weekday === null || weekday < 1 || weekday > 7) continue;

    const startTime = normalizeTime(field(cls, 'start_time', 'startTime'));
    if (!startTime) continue;

    // Sin start_date la serie se considera vigente desde el inicio del rango.
    const seriesStart = normalizeDate(field(cls, 'start_date', 'startDate')) || rangeFrom;
    const seriesEnd = normalizeDate(field(cls, 'end_date', 'endDate')); // null = indefinida
    const first = seriesStart > rangeFrom ? seriesStart : rangeFrom;
    const last = seriesEnd && seriesEnd < rangeTo ? seriesEnd : rangeTo;
    if (first > last) continue;

    let cursor = addDays(first, (weekday - isoWeekday(first) + 7) % 7);
    while (cursor && cursor <= last) {
      if (sessions.length >= MAX_SESSIONS_PER_EXPANSION) {
        truncated = true;
        break;
      }
      sessions.push(buildBaseSession(cls, cursor, startTime, lookups));
      cursor = addDays(cursor, 7);
    }
  }

  // 2. Excepciones de la clase en esa fecha.
  for (const session of sessions) {
    const exception = overrideByKey.get(`${session.classId}|${session.date}`);
    if (!exception) continue;
    if (exception.type === EXCEPTION_TYPE.CANCELLED) {
      session.status = SESSION_STATUS.CANCELLED;
      session.reason = toTextOrNull(exception.reason) || DEFAULT_CANCELLED_REASON;
      continue;
    }
    if (exception.type === EXCEPTION_TYPE.MOVED || exception.type === EXCEPTION_TYPE.MODIFIED) {
      applyOverrides(session, exception, lookups);
      if (exception.type === EXCEPTION_TYPE.MOVED) session.status = SESSION_STATUS.MOVED;
    }
  }

  // 3. Sesiones sueltas.
  for (const exception of extras) {
    if (sessions.length >= MAX_SESSIONS_PER_EXPANSION) {
      truncated = true;
      break;
    }
    const extra = buildExtraSession(exception, lookups);
    if (!extra) continue;
    if (extra.date < rangeFrom || extra.date > rangeTo) continue;
    sessions.push(extra);
  }

  // 4. Cierres del centro.
  const withClosures = applyClosures(sessions, closures);

  // 5. Ocupación derivada de las plazas libres.
  for (const session of withClosures) deriveOccupancy(session);

  // 6. Orden final.
  withClosures.sort(compareSessions);

  if (truncated) {
    // Señal discreta para el panel; no altera la forma de la lista.
    Object.defineProperty(withClosures, 'truncated', { value: true, enumerable: false });
  }
  return withClosures;
}

/**
 * Marca como canceladas las sesiones que caen dentro de un cierre del centro.
 * Devuelve una lista nueva; no modifica la de entrada.
 *
 * Si la sesión ya estaba cancelada por una excepción se conserva su motivo,
 * porque es más concreto que el del cierre. Con cierres solapados manda el que
 * empieza antes.
 *
 * @param {Array<Object>} sessions
 * @param {Array<Object>} closures filas de `closures` o entradas `{from,to,reason}`
 * @returns {Array<Object>} copia de las sesiones con los cierres aplicados
 */
export function applyClosures(sessions, closures) {
  const list = Array.isArray(sessions) ? sessions.map((session) => ({ ...session })) : [];
  const ranges = (Array.isArray(closures) ? closures : [])
    .map(normalizeClosure)
    .filter(Boolean)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1));
  if (ranges.length === 0) return list;

  for (const session of list) {
    const closure = ranges.find((range) => session.date >= range.from && session.date <= range.to);
    if (!closure) continue;
    if (session.status === SESSION_STATUS.CANCELLED && session.reason) continue;
    session.status = SESSION_STATUS.CANCELLED;
    session.reason = closure.reason;
  }
  return list;
}

/**
 * Primera sesión futura que no esté cancelada.
 *
 * `nowISO` se interpreta como reloj local del centro (`2026-07-22T18:00`);
 * si solo trae fecha, cuenta el día entero como futuro.
 *
 * @param {Array<Object>} sessions
 * @param {string} nowISO
 * @returns {Object|null}
 */
export function nextSession(sessions, nowISO) {
  const now = parseNowISO(nowISO);
  if (!now || !Array.isArray(sessions)) return null;

  let best = null;
  for (const session of sessions) {
    if (!session || session.status === SESSION_STATUS.CANCELLED) continue;
    if (session.date < now.date) continue;
    if (session.date === now.date && (session.startTime || '00:00') < now.time) continue;
    if (!best || compareSessions(session, best) < 0) best = session;
  }
  return best;
}

/**
 * Semana ISO (lunes a domingo) que contiene una fecha.
 * @param {string} dateISO
 * @returns {{from: string, to: string}|null}
 */
export function weekRange(dateISO) {
  const date = normalizeDate(dateISO);
  if (!date) return null;
  const monday = addDays(date, -(isoWeekday(date) - 1));
  return { from: monday, to: addDays(monday, 6) };
}

/**
 * Sesiones de la semana que contiene la fecha indicada.
 * Tolera que `mondayISO` sea cualquier día de esa semana.
 *
 * @param {Array<Object>} sessions
 * @param {string} mondayISO
 * @returns {Array<Object>}
 */
export function sessionsOfWeek(sessions, mondayISO) {
  const range = weekRange(mondayISO);
  if (!range || !Array.isArray(sessions)) return [];
  return sessions
    .filter((session) => session && session.date >= range.from && session.date <= range.to)
    .sort(compareSessions);
}

/* ================================================================== *
 * 4. Copiar una semana
 * ================================================================== */

/** Etiqueta legible de una sesión: «Yin Yoga · jue 23 jul 2026 · 18:30». */
function sessionLabel(session) {
  return `${session.title} · ${formatDateShort(session.date)} · ${session.startTime}`;
}

/**
 * Previsualiza la copia del horario de una semana a otra. **No escribe nada.**
 *
 * Cada sesión de la semana de origen se traslada al mismo día de la semana de
 * destino. Si allí ya existe esa clase a esa hora, se omite; si existe a otra
 * hora, o hay otra clase ocupando ese hueco, o ya hay una excepción para esa
 * clase ese día, se marca como conflicto. El resto se propone como excepción
 * `extra` lista para insertar.
 *
 * @param {Object} data
 * @param {Array<Object>} [data.classes]
 * @param {Array<Object>} [data.exceptions]
 * @param {Array<Object>} [data.practices]
 * @param {Array<Object>} [data.teachers]
 * @param {Object} options
 * @param {string} options.fromMonday cualquier día de la semana de origen
 * @param {string} options.toMonday cualquier día de la semana de destino
 * @param {Array<string>} [options.classIds] limitar a estas clases
 * @returns {{creations: Array<Object>, skipped: Array<Object>, conflicts: Array<Object>}}
 */
export function planCopyWeek(
  { classes = [], exceptions = [], practices = [], teachers = [] } = {},
  { fromMonday, toMonday, classIds } = {}
) {
  const creations = [];
  const skipped = [];
  const conflicts = [];

  const source = weekRange(fromMonday);
  const target = weekRange(toMonday);
  if (!source || !target) {
    conflicts.push({
      classId: null,
      date: null,
      reason: 'Las semanas de origen y destino no son fechas válidas.'
    });
    return { creations, skipped, conflicts };
  }
  if (source.from === target.from) {
    conflicts.push({
      classId: null,
      date: null,
      reason: 'La semana de origen y la de destino son la misma.'
    });
    return { creations, skipped, conflicts };
  }

  const offset = daysBetween(source.from, target.from);
  const filter = Array.isArray(classIds) && classIds.length > 0 ? new Set(classIds) : null;

  const expandArgs = { classes, exceptions, practices, teachers, closures: [] };
  const sourceSessions = expandSchedule({ ...expandArgs, from: source.from, to: source.to });
  const targetSessions = expandSchedule({ ...expandArgs, from: target.from, to: target.to });

  const classById = indexBy(classes, 'id');
  const exceptionById = indexBy(exceptions, 'id');
  const exceptionByKey = new Map();
  for (const exception of Array.isArray(exceptions) ? exceptions : []) {
    const date = normalizeDate(field(exception, 'exception_date', 'exceptionDate', 'date'));
    const classId = field(exception, 'recurring_class_id', 'recurringClassId');
    if (date && classId) exceptionByKey.set(`${classId}|${date}`, exception);
  }

  const targetByClassDate = new Map();
  const targetBySlot = new Map();
  for (const session of targetSessions) {
    if (session.classId) targetByClassDate.set(`${session.classId}|${session.date}`, session);
    const slot = `${session.date}|${session.startTime}`;
    if (!targetBySlot.has(slot)) targetBySlot.set(slot, []);
    targetBySlot.get(slot).push(session);
  }

  const plannedSlots = new Set();

  for (const session of sourceSessions) {
    if (filter && !(session.classId && filter.has(session.classId))) continue;

    const targetDate = addDays(session.date, offset);
    if (!targetDate) continue;

    if (session.status === SESSION_STATUS.CANCELLED) {
      skipped.push({
        classId: session.classId,
        sourceDate: session.date,
        date: targetDate,
        startTime: session.startTime,
        label: sessionLabel(session),
        reason: 'Estaba cancelada en la semana de origen.'
      });
      continue;
    }

    const existing = session.classId
      ? targetByClassDate.get(`${session.classId}|${targetDate}`)
      : null;

    if (existing) {
      if (existing.status === SESSION_STATUS.CANCELLED) {
        conflicts.push({
          classId: session.classId,
          sourceDate: session.date,
          date: targetDate,
          startTime: session.startTime,
          label: sessionLabel(session),
          reason: `Esa clase está cancelada el ${formatDateShort(targetDate)}: revísala antes de copiar.`
        });
      } else if (existing.startTime === session.startTime) {
        skipped.push({
          classId: session.classId,
          sourceDate: session.date,
          date: targetDate,
          startTime: session.startTime,
          label: sessionLabel(session),
          reason: 'Ya existe esa clase ese día a esa hora.'
        });
      } else {
        conflicts.push({
          classId: session.classId,
          sourceDate: session.date,
          date: targetDate,
          startTime: session.startTime,
          label: sessionLabel(session),
          reason: `Ya hay una sesión de esa clase el ${formatDateShort(targetDate)} a las ${existing.startTime}.`
        });
      }
      continue;
    }

    if (session.classId && exceptionByKey.has(`${session.classId}|${targetDate}`)) {
      conflicts.push({
        classId: session.classId,
        sourceDate: session.date,
        date: targetDate,
        startTime: session.startTime,
        label: sessionLabel(session),
        reason: `Ya hay un cambio guardado para esa clase el ${formatDateShort(targetDate)}.`
      });
      continue;
    }

    const slot = `${targetDate}|${session.startTime}`;
    const occupied = (targetBySlot.get(slot) || []).filter(
      (other) => other.status !== SESSION_STATUS.CANCELLED
    );
    if (occupied.length > 0) {
      conflicts.push({
        classId: session.classId,
        sourceDate: session.date,
        date: targetDate,
        startTime: session.startTime,
        label: sessionLabel(session),
        reason: `A esa hora ya hay «${occupied[0].title}» el ${formatDateShort(targetDate)}.`
      });
      continue;
    }
    if (plannedSlots.has(slot)) {
      conflicts.push({
        classId: session.classId,
        sourceDate: session.date,
        date: targetDate,
        startTime: session.startTime,
        label: sessionLabel(session),
        reason: 'Dos sesiones de la semana de origen caen en el mismo hueco.'
      });
      continue;
    }

    const sourceClass = session.classId ? classById.get(session.classId) : null;
    const sourceException = session.id.startsWith('extra:')
      ? exceptionById.get(session.id.slice(6))
      : exceptionByKey.get(`${session.classId}|${session.date}`);

    const practiceId =
      field(sourceException || {}, 'practice_id', 'practiceId') ??
      field(sourceClass || {}, 'practice_id', 'practiceId') ??
      null;
    const teacherId =
      field(sourceException || {}, 'new_teacher_id', 'newTeacherId') ??
      field(sourceClass || {}, 'teacher_id', 'teacherId') ??
      null;

    plannedSlots.add(slot);
    creations.push({
      classId: session.classId,
      sourceDate: session.date,
      sourceSessionId: session.id,
      date: targetDate,
      startTime: session.startTime,
      label: sessionLabel({ ...session, date: targetDate }),
      input: {
        recurring_class_id: session.classId ?? null,
        exception_date: targetDate,
        type: EXCEPTION_TYPE.EXTRA,
        practice_id: practiceId,
        title: session.title,
        new_start_time: session.startTime,
        new_duration_min: session.durationMin,
        new_teacher_id: teacherId,
        new_capacity: session.capacity,
        new_spots_available: session.spotsAvailable,
        reason: `Copiada de la semana del ${formatDateShort(source.from)}`
      }
    });
  }

  return { creations, skipped, conflicts };
}

/* ================================================================== *
 * 5. «Esta y las siguientes»
 * ================================================================== */

/** Campos que nunca se copian a la serie nueva. */
const NON_COPYABLE_CLASS_FIELDS = ['id', 'created_at', 'updated_at', 'createdAt', 'updatedAt'];

/**
 * Resuelve «esta y las siguientes»: cierra la serie original el día anterior y
 * crea una serie nueva desde esa fecha con los valores cambiados.
 *
 * Casos particulares:
 * - Si la fecha coincide con el inicio de la serie (o es anterior) no hace falta
 *   partir nada: devuelve `mode: 'update-series'` con el parche a aplicar.
 * - Si la fecha queda fuera de la vigencia devuelve `mode: 'noop'` con un aviso.
 *
 * @param {Object} cls fila de `recurring_classes`
 * @param {string} fromDateISO primera fecha afectada por el cambio
 * @param {Object} [changes] campos nuevos (snake_case, como en la tabla)
 * @returns {{mode: string, close: Object|null, create: Object|null, update: Object|null, warning: string|null}}
 */
export function splitSeriesForFuture(cls, fromDateISO, changes = {}) {
  const result = { mode: 'noop', close: null, create: null, update: null, warning: null };

  if (!cls || typeof cls !== 'object' || !cls.id) {
    result.warning = 'No se ha indicado la clase que hay que dividir.';
    return result;
  }
  const splitDate = normalizeDate(fromDateISO);
  if (!splitDate) {
    result.warning = 'La fecha del cambio no es válida (usa el formato AAAA-MM-DD).';
    return result;
  }

  const seriesStart = normalizeDate(field(cls, 'start_date', 'startDate'));
  const seriesEnd = normalizeDate(field(cls, 'end_date', 'endDate'));

  if (seriesEnd && splitDate > seriesEnd) {
    result.warning = 'La fecha del cambio es posterior al final de la serie: no hay nada que dividir.';
    return result;
  }

  const patch = { ...(changes && typeof changes === 'object' ? changes : {}) };
  for (const key of NON_COPYABLE_CLASS_FIELDS) delete patch[key];

  // La serie entera empieza en esa fecha o después: se edita sin partir.
  if (!seriesStart || splitDate <= seriesStart) {
    result.mode = 'update-series';
    result.update = { id: cls.id, patch };
    return result;
  }

  const base = { ...cls };
  for (const key of NON_COPYABLE_CLASS_FIELDS) delete base[key];

  result.mode = 'split';
  result.close = { id: cls.id, patch: { end_date: addDays(splitDate, -1) } };
  result.create = {
    ...base,
    ...patch,
    start_date: patch.start_date ?? splitDate,
    end_date: patch.end_date !== undefined ? patch.end_date : seriesEnd
  };
  return result;
}

/* ================================================================== *
 * 6. Instantánea publicada
 * ================================================================== */

/**
 * Serializa el horario vigente a la forma exacta del contrato §2.
 *
 * `publishedAt` debe pasarse para obtener una salida determinista (los tests lo
 * hacen); si se omite se usa el instante actual, único punto no puro del módulo.
 *
 * @param {Object} input
 * @param {Array<Object>} [input.practices]
 * @param {Array<Object>} [input.teachers]
 * @param {Array<Object>} [input.classes]
 * @param {Array<Object>} [input.exceptions]
 * @param {Array<Object>} [input.closures]
 * @param {Array<Object>} [input.events]
 * @param {string} input.from
 * @param {string} input.to
 * @param {number} [input.version]
 * @param {string} [input.publishedAt] marca temporal ISO de la publicación
 * @returns {Object} instantánea lista para `publication_versions.snapshot`
 */
export function buildSnapshot({
  practices = [],
  teachers = [],
  classes = [],
  exceptions = [],
  closures = [],
  events = [],
  from,
  to,
  version = 1,
  publishedAt = null
} = {}) {
  const rangeFrom = normalizeDate(from);
  const rangeTo = normalizeDate(to);

  const sessions = expandSchedule({
    classes,
    exceptions,
    closures,
    practices,
    teachers,
    from: rangeFrom,
    to: rangeTo
  });

  // Una práctica retirada del catálogo (active=false) puede seguir teniendo clases
  // activas en el horario. Si se excluyera, la instantánea publicaría sesiones cuyo
  // practiceSlug no existe en practices[] y la web pública, que solo lee la
  // instantánea, no sabría cómo llamarlas. Así que se incluye toda práctica que
  // alguna sesión publicada esté usando, esté activa o no.
  const slugsEnUso = new Set(sessions.map((s) => s.practiceSlug).filter(Boolean));

  const practiceList = (Array.isArray(practices) ? practices : [])
    .filter((practice) => practice && practice.slug &&
      (practice.active !== false || slugsEnUso.has(practice.slug)))
    .slice()
    .sort((a, b) => {
      const orderA = toIntOrNull(field(a, 'sort_order', 'sortOrder')) ?? 999;
      const orderB = toIntOrNull(field(b, 'sort_order', 'sortOrder')) ?? 999;
      if (orderA !== orderB) return orderA - orderB;
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    })
    .map((practice) => ({
      slug: practice.slug,
      name: toTextOrNull(practice.name) || practice.slug,
      intention: toTextOrNull(practice.intention),
      intensity: toIntOrNull(field(practice, 'default_intensity', 'defaultIntensity')),
      shortDescription: toTextOrNull(field(practice, 'short_description', 'shortDescription')),
      fullDescription: toTextOrNull(field(practice, 'full_description', 'fullDescription')),
      level: toTextOrNull(practice.level)
    }));

  const closureList = (Array.isArray(closures) ? closures : [])
    .map(normalizeClosure)
    .filter(Boolean)
    .filter((closure) => !rangeFrom || !rangeTo || (closure.to >= rangeFrom && closure.from <= rangeTo))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));

  // Los eventos no se recortan por el final del rango: el rango describe las
  // sesiones del horario, y un evento futuro debe seguir anunciándose.
  const eventList = (Array.isArray(events) ? events : [])
    .filter((event) => {
      if (!event || event.visible === false) return false;
      if (!PUBLISHABLE_EVENT_STATUS.includes(event.status)) return false;
      const startsAt = field(event, 'starts_at', 'startsAt');
      if (typeof startsAt !== 'string') return false;
      return !rangeFrom || startsAt.slice(0, 10) >= rangeFrom;
    })
    .sort((a, b) => {
      const startA = String(field(a, 'starts_at', 'startsAt'));
      const startB = String(field(b, 'starts_at', 'startsAt'));
      return startA < startB ? -1 : startA > startB ? 1 : 0;
    })
    .map((event) => ({
      slug: event.slug,
      title: toTextOrNull(event.title),
      startsAt: field(event, 'starts_at', 'startsAt'),
      durationMin: toIntOrNull(field(event, 'duration_min', 'durationMin')),
      location: toTextOrNull(event.location),
      capacity: toIntOrNull(event.capacity),
      priceCents: toIntOrNull(field(event, 'price_cents', 'priceCents')),
      summary: toTextOrNull(event.summary),
      bookingUrl: toTextOrNull(field(event, 'booking_url', 'bookingUrl')),
      status: event.status
    }));

  return {
    version: toIntOrNull(version) ?? 1,
    publishedAt: publishedAt || new Date().toISOString(),
    range: { from: rangeFrom, to: rangeTo },
    practices: practiceList,
    sessions: sessions.map((session) => ({ ...session })),
    closures: closureList,
    events: eventList
  };
}

/* ================================================================== *
 * 7. Diferencias con lo publicado
 * ================================================================== */

/** Campos de sesión que se comparan, con su etiqueta para la interfaz. */
const SESSION_DIFF_FIELDS = Object.freeze([
  ['startTime', 'hora'],
  ['durationMin', 'duración'],
  ['title', 'título'],
  ['practiceSlug', 'práctica'],
  ['teacher', 'profesora'],
  ['level', 'nivel'],
  ['intensity', 'intensidad'],
  ['capacity', 'aforo'],
  ['spotsAvailable', 'plazas libres'],
  ['location', 'sala'],
  ['status', 'estado'],
  ['reason', 'motivo']
]);

const EVENT_DIFF_FIELDS = Object.freeze([
  ['title', 'título'],
  ['startsAt', 'fecha y hora'],
  ['durationMin', 'duración'],
  ['location', 'lugar'],
  ['capacity', 'aforo'],
  ['priceCents', 'precio'],
  ['summary', 'resumen'],
  ['bookingUrl', 'enlace de reserva'],
  ['status', 'estado']
]);

/** Acepta una instantánea o cualquier objeto con las mismas listas. */
function asSnapshotLike(value) {
  if (!value || typeof value !== 'object') return { sessions: [], closures: [], events: [] };
  return {
    sessions: Array.isArray(value.sessions) ? value.sessions : [],
    closures: Array.isArray(value.closures) ? value.closures : [],
    events: Array.isArray(value.events) ? value.events : []
  };
}

function closureKey(closure) {
  const normalized = normalizeClosure(closure);
  return normalized ? `${normalized.from}|${normalized.to}` : null;
}

function closureLabel(closure) {
  const normalized = normalizeClosure(closure);
  if (!normalized) return 'Cierre';
  return `Cierre del ${formatDateShort(normalized.from)} al ${formatDateShort(normalized.to)} · ${normalized.reason}`;
}

function eventLabel(event) {
  const startsAt = String(field(event, 'starts_at', 'startsAt') || '');
  return `Evento «${event.title || event.slug}» · ${formatDateShort(startsAt.slice(0, 10))}`;
}

function compareFields(before, after, fields) {
  const changes = [];
  for (const [key, label] of fields) {
    const previous = before[key] ?? null;
    const current = after[key] ?? null;
    if (previous !== current) changes.push({ field: key, label, before: previous, after: current });
  }
  return changes;
}

/**
 * Compara el estado actual con la última instantánea publicada.
 *
 * Ambos argumentos tienen forma de instantánea (§2); para el estado actual,
 * pásale el resultado de `buildSnapshot`.
 *
 * @param {Object} current estado de trabajo, en forma de instantánea
 * @param {Object} snapshot última instantánea publicada
 * @returns {{hasChanges: boolean, added: Array<Object>, removed: Array<Object>, changed: Array<Object>, summary: Object}}
 */
export function diffAgainstSnapshot(current, snapshot) {
  const now = asSnapshotLike(current);
  const published = asSnapshotLike(snapshot);

  const added = [];
  const removed = [];
  const changed = [];

  const compareCollection = (kind, currentRows, publishedRows, keyOf, labelOf, fields) => {
    const currentByKey = new Map();
    for (const row of currentRows) {
      const key = keyOf(row);
      if (key) currentByKey.set(key, row);
    }
    const publishedByKey = new Map();
    for (const row of publishedRows) {
      const key = keyOf(row);
      if (key) publishedByKey.set(key, row);
    }

    for (const [key, row] of currentByKey) {
      const before = publishedByKey.get(key);
      if (!before) {
        added.push({ kind, id: key, label: labelOf(row) });
        continue;
      }
      if (!fields) continue;
      const fieldChanges = compareFields(before, row, fields);
      if (fieldChanges.length > 0) {
        changed.push({ kind, id: key, label: labelOf(row), fields: fieldChanges });
      }
    }
    for (const [key, row] of publishedByKey) {
      if (!currentByKey.has(key)) removed.push({ kind, id: key, label: labelOf(row) });
    }
  };

  compareCollection(
    'session',
    now.sessions,
    published.sessions,
    (session) => session && session.id,
    sessionLabel,
    SESSION_DIFF_FIELDS
  );
  // El motivo del cierre se muestra en la web («Vacaciones», «Obras»), así que
  // cambiarlo sin tocar las fechas también es un cambio pendiente de publicar.
  compareCollection('closure', now.closures, published.closures, closureKey, closureLabel,
    [['reason', 'motivo']]);
  compareCollection(
    'event',
    now.events,
    published.events,
    (event) => event && event.slug,
    eventLabel,
    EVENT_DIFF_FIELDS
  );

  const sortByLabel = (a, b) => String(a.label).localeCompare(String(b.label), 'es');
  added.sort(sortByLabel);
  removed.sort(sortByLabel);
  changed.sort(sortByLabel);

  return {
    hasChanges: added.length > 0 || removed.length > 0 || changed.length > 0,
    added,
    removed,
    changed,
    summary: { added: added.length, removed: removed.length, changed: changed.length }
  };
}

/* ================================================================== *
 * 8. Validaciones
 * ================================================================== */

/**
 * Valida los datos de una clase recurrente antes de guardarla.
 * @param {Object} input datos del formulario (snake_case o camelCase)
 * @returns {{ok: boolean, errors: Object<string, string>}}
 */
export function validateClass(input) {
  const errors = {};
  const data = input && typeof input === 'object' ? input : {};

  if (!toTextOrNull(field(data, 'practice_id', 'practiceId'))) {
    errors.practice_id = 'Elige la práctica de la clase.';
  }

  const title = field(data, 'title');
  if (typeof title === 'string' && title.trim().length > MAX_TITLE_LENGTH) {
    errors.title = `El título no puede superar los ${MAX_TITLE_LENGTH} caracteres.`;
  }

  const weekday = toIntOrNull(field(data, 'weekday'));
  if (weekday === null) errors.weekday = 'Elige el día de la semana.';
  else if (weekday < 1 || weekday > 7) {
    errors.weekday = 'El día de la semana no es válido (1 es lunes y 7 es domingo).';
  }

  const rawStartTime = field(data, 'start_time', 'startTime');
  if (rawStartTime === undefined || rawStartTime === null || rawStartTime === '') {
    errors.start_time = 'La hora de inicio es obligatoria.';
  } else if (!normalizeTime(rawStartTime)) {
    errors.start_time = 'La hora debe escribirse como HH:MM, por ejemplo 18:30.';
  }

  const duration = toIntOrNull(field(data, 'duration_min', 'durationMin'));
  if (duration === null) errors.duration_min = 'La duración es obligatoria.';
  else if (duration <= 0) errors.duration_min = 'La duración debe ser mayor que cero.';
  else if (duration < MIN_DURATION_MIN) {
    errors.duration_min = `La duración mínima es de ${MIN_DURATION_MIN} minutos.`;
  } else if (duration > MAX_DURATION_MIN) {
    errors.duration_min = `La duración no puede superar los ${MAX_DURATION_MIN} minutos.`;
  }

  const intensity = toIntOrNull(field(data, 'intensity'));
  if (intensity === null) errors.intensity = 'Indica la intensidad de la clase.';
  else if (intensity < INTENSITY_MIN || intensity > INTENSITY_MAX) {
    errors.intensity = 'La intensidad debe ser 1 (suave), 2 (media) o 3 (intensa).';
  }

  const capacityRaw = field(data, 'capacity');
  const capacity = toIntOrNull(capacityRaw);
  if (capacityRaw !== undefined && capacityRaw !== null && capacityRaw !== '') {
    if (capacity === null || capacity < 0) {
      errors.capacity = 'El aforo debe ser un número entero de 0 o más.';
    }
  }

  const spotsRaw = field(data, 'spots_available', 'spotsAvailable');
  const spots = toIntOrNull(spotsRaw);
  if (spotsRaw !== undefined && spotsRaw !== null && spotsRaw !== '') {
    if (spots === null || spots < 0) {
      errors.spots_available = 'Las plazas libres deben ser un número entero de 0 o más.';
    } else if (capacity !== null && capacity >= 0 && spots > capacity) {
      errors.spots_available = 'Las plazas libres no pueden superar el aforo.';
    }
  }

  const startDate = field(data, 'start_date', 'startDate');
  if (startDate === undefined || startDate === null || startDate === '') {
    errors.start_date = 'La fecha de inicio es obligatoria.';
  } else if (!isValidDateISO(String(startDate).slice(0, 10))) {
    errors.start_date = 'La fecha de inicio no es válida (usa el formato AAAA-MM-DD).';
  }

  const endDate = field(data, 'end_date', 'endDate');
  if (endDate !== undefined && endDate !== null && endDate !== '') {
    if (!isValidDateISO(String(endDate).slice(0, 10))) {
      errors.end_date = 'La fecha de fin no es válida (usa el formato AAAA-MM-DD).';
    } else if (!errors.start_date && String(endDate).slice(0, 10) < String(startDate).slice(0, 10)) {
      errors.end_date = 'La fecha de fin no puede ser anterior a la de inicio.';
    }
  }

  const status = field(data, 'status');
  if (status !== undefined && status !== null && status !== '' && !CLASS_STATUS_VALUES.includes(status)) {
    errors.status = 'El estado debe ser activa, pausada o archivada.';
  }

  const notes = field(data, 'notes');
  if (typeof notes === 'string' && notes.length > MAX_LONG_TEXT_LENGTH) {
    errors.notes = `Las notas no pueden superar los ${MAX_LONG_TEXT_LENGTH} caracteres.`;
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

/**
 * Valida los datos de un evento antes de guardarlo.
 * @param {Object} input datos del formulario (snake_case o camelCase)
 * @returns {{ok: boolean, errors: Object<string, string>}}
 */
export function validateEvent(input) {
  const errors = {};
  const data = input && typeof input === 'object' ? input : {};

  const title = toTextOrNull(field(data, 'title'));
  if (!title) errors.title = 'El título del evento es obligatorio.';
  else if (title.length > MAX_EVENT_TITLE_LENGTH) {
    errors.title = `El título no puede superar los ${MAX_EVENT_TITLE_LENGTH} caracteres.`;
  }

  const slug = toTextOrNull(field(data, 'slug'));
  if (!slug) {
    errors.slug = 'La dirección web del evento es obligatoria.';
  } else if (!SLUG_RE.test(slug)) {
    errors.slug = 'La dirección web solo admite minúsculas, números y guiones (por ejemplo: bano-de-sonido).';
  }

  const startsAt = field(data, 'starts_at', 'startsAt');
  if (startsAt === undefined || startsAt === null || startsAt === '') {
    errors.starts_at = 'La fecha y la hora del evento son obligatorias.';
  } else if (!isValidDateTimeISO(String(startsAt))) {
    errors.starts_at = 'La fecha y la hora no son válidas (por ejemplo: 2026-09-12T19:00).';
  }

  const duration = toIntOrNull(field(data, 'duration_min', 'durationMin'));
  if (duration === null) errors.duration_min = 'La duración es obligatoria.';
  else if (duration <= 0) errors.duration_min = 'La duración debe ser mayor que cero.';
  else if (duration > MAX_DURATION_MIN) {
    errors.duration_min = `La duración no puede superar los ${MAX_DURATION_MIN} minutos.`;
  }

  const capacityRaw = field(data, 'capacity');
  if (capacityRaw !== undefined && capacityRaw !== null && capacityRaw !== '') {
    const capacity = toIntOrNull(capacityRaw);
    if (capacity === null || capacity < 0) {
      errors.capacity = 'El aforo debe ser un número entero de 0 o más.';
    }
  }

  const priceRaw = field(data, 'price_cents', 'priceCents');
  if (priceRaw !== undefined && priceRaw !== null && priceRaw !== '') {
    const price = toIntOrNull(priceRaw);
    if (price === null || price < 0) {
      errors.price_cents = 'El precio se indica en céntimos, con un número entero de 0 o más (12 € son 1200).';
    }
  }

  const summary = field(data, 'summary');
  if (typeof summary === 'string' && summary.trim().length > MAX_SHORT_TEXT_LENGTH) {
    errors.summary = `El resumen no puede superar los ${MAX_SHORT_TEXT_LENGTH} caracteres.`;
  }

  const description = field(data, 'description');
  if (typeof description === 'string' && description.length > MAX_LONG_TEXT_LENGTH) {
    errors.description = `La descripción no puede superar los ${MAX_LONG_TEXT_LENGTH} caracteres.`;
  }

  const bookingUrl = toTextOrNull(field(data, 'booking_url', 'bookingUrl'));
  if (bookingUrl && !URL_RE.test(bookingUrl)) {
    errors.booking_url = 'El enlace de reserva debe empezar por http:// o https://.';
  }

  const imageUrl = toTextOrNull(field(data, 'image_url', 'imageUrl'));
  if (imageUrl && !URL_RE.test(imageUrl) && !imageUrl.startsWith('/') && !imageUrl.startsWith('./')) {
    errors.image_url = 'La imagen debe ser un enlace que empiece por http:// o https://, o una ruta del sitio.';
  }

  const status = field(data, 'status');
  if (status !== undefined && status !== null && status !== '' && !EVENT_STATUS_VALUES.includes(status)) {
    errors.status = 'El estado debe ser borrador, publicado, cancelado o archivado.';
  }

  return { ok: Object.keys(errors).length === 0, errors };
}
