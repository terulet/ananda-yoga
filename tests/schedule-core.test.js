/**
 * Núcleo del horario · utilidades de calendario, expansión básica de series,
 * próxima sesión, semana ISO y casos límite.
 *
 * Ejecutar:  node --test
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays,
  daysBetween,
  expandSchedule,
  formatDateHuman,
  formatDateShort,
  isValidDateISO,
  isoWeekday,
  minutesToTime,
  nextSession,
  normalizeTime,
  sessionEndTime,
  sessionsOfWeek,
  timeToMinutes,
  weekRange
} from '../js/shared/schedule-core.js';
import { MAX_SESSIONS_PER_EXPANSION } from '../js/shared/constants.js';

/* ------------------------------------------------------------------ *
 * Datos de demostración. No validados por la propietaria del centro:
 * existen solo para ejercitar la lógica.
 * ------------------------------------------------------------------ */

const PRACTICES = [
  {
    id: 'p-yin',
    slug: 'yin',
    name: 'Yin Yoga',
    intention: 'soltar',
    default_intensity: 1,
    level: 'Todos los niveles',
    short_description: 'Quietud en el suelo.',
    full_description: 'Posturas sostenidas para soltar tejido profundo.',
    active: true,
    sort_order: 2
  },
  {
    id: 'p-hatha',
    slug: 'hatha',
    name: 'Hatha Yoga',
    intention: 'equilibrar',
    default_intensity: 2,
    level: 'Iniciación',
    active: true,
    sort_order: 1
  }
];

const TEACHERS = [
  { id: 't-ana', slug: 'ana', name: 'Ana', active: true },
  { id: 't-lucia', slug: 'lucia', name: 'Lucía', active: true }
];

// Semana de referencia: lunes 20 a domingo 26 de julio de 2026.
const MONDAY = '2026-07-20';
const SUNDAY = '2026-07-26';

/** Clase recurrente de demostración; cada llamada devuelve un objeto nuevo. */
function makeClass(overrides = {}) {
  return {
    id: 'c-yin',
    practice_id: 'p-yin',
    teacher_id: 't-ana',
    title: null,
    weekday: 4, // jueves
    start_time: '18:30:00', // Postgres devuelve `time` con segundos
    duration_min: 75,
    intensity: 1,
    level: 'Todos los niveles',
    capacity: 12,
    spots_available: 3,
    location: 'Sala principal',
    color_variant: 'agua',
    status: 'active',
    visible: true,
    start_date: '2026-07-01',
    end_date: null,
    notes: null,
    ...overrides
  };
}

/** Atajo: expande con el catálogo de demostración. */
function expandWith(classes, from = MONDAY, to = SUNDAY, rest = {}) {
  return expandSchedule({
    classes,
    practices: PRACTICES,
    teachers: TEACHERS,
    from,
    to,
    ...rest
  });
}

describe('Utilidades de fecha y hora', () => {
  it('addDays suma y resta días cruzando mes y año', () => {
    assert.equal(addDays('2026-07-20', 7), '2026-07-27');
    assert.equal(addDays('2026-07-31', 1), '2026-08-01');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2027-01-01', -1), '2026-12-31');
    assert.equal(addDays('2024-02-28', 1), '2024-02-29');
    assert.equal(addDays('2026-02-28', 1), '2026-03-01');
    assert.equal(addDays('no es fecha', 1), null);
  });

  it('daysBetween cuenta días naturales con signo', () => {
    assert.equal(daysBetween('2026-07-20', '2026-07-27'), 7);
    assert.equal(daysBetween('2026-07-27', '2026-07-20'), -7);
    assert.equal(daysBetween('2026-12-28', '2027-01-04'), 7);
    assert.equal(daysBetween('2026-07-20', '2026-07-20'), 0);
    assert.equal(daysBetween('2026-07-20', 'x'), null);
  });

  it('isoWeekday devuelve 1 para lunes y 7 para domingo', () => {
    assert.equal(isoWeekday('2026-07-20'), 1);
    assert.equal(isoWeekday('2026-07-23'), 4);
    assert.equal(isoWeekday('2026-07-26'), 7);
    assert.equal(isoWeekday('basura'), null);
  });

  it('isValidDateISO rechaza fechas que no existen', () => {
    assert.equal(isValidDateISO('2026-07-23'), true);
    assert.equal(isValidDateISO('2024-02-29'), true, '2024 es bisiesto');
    assert.equal(isValidDateISO('2026-02-29'), false, '2026 no es bisiesto');
    assert.equal(isValidDateISO('2026-02-30'), false);
    assert.equal(isValidDateISO('2026-13-01'), false);
    assert.equal(isValidDateISO('23/07/2026'), false);
    assert.equal(isValidDateISO(null), false);
  });

  it('normalizeTime acepta H:MM y HH:MM:SS y rechaza horas imposibles', () => {
    assert.equal(normalizeTime('9:05'), '09:05');
    assert.equal(normalizeTime('18:30:00'), '18:30');
    assert.equal(normalizeTime(' 07:00 '), '07:00');
    assert.equal(normalizeTime('24:00'), null);
    assert.equal(normalizeTime('18:60'), null);
    assert.equal(normalizeTime('tarde'), null);
  });

  it('timeToMinutes, minutesToTime y sessionEndTime cuadran entre sí', () => {
    assert.equal(timeToMinutes('18:30'), 1110);
    assert.equal(minutesToTime(1110), '18:30');
    assert.equal(sessionEndTime('18:30', 75), '19:45');
    assert.equal(sessionEndTime('23:30', 60), '00:30', 'cruza la medianoche');
    assert.equal(sessionEndTime('mal', 60), null);
  });

  it('formatDateHuman y formatDateShort escriben en castellano', () => {
    assert.equal(formatDateHuman('2026-07-23'), 'jueves 23 de julio de 2026');
    assert.equal(formatDateShort('2026-07-23'), 'jue 23 jul 2026');
    assert.equal(formatDateHuman('nada'), '');
  });
});

describe('expandSchedule · generación de la serie semanal', () => {
  it('genera una sesión por semana en el día ISO de la clase', () => {
    const sessions = expandWith([makeClass()], '2026-07-01', '2026-07-31');
    assert.deepEqual(
      sessions.map((session) => session.date),
      ['2026-07-02', '2026-07-09', '2026-07-16', '2026-07-23', '2026-07-30']
    );
    assert.ok(sessions.every((session) => session.weekday === 4));
  });

  it('la sesión tiene la forma del contrato §2 y el id `clase:fecha`', () => {
    const [session] = expandWith([makeClass()], '2026-07-20', '2026-07-26');
    assert.deepEqual(session, {
      id: 'c-yin:2026-07-23',
      classId: 'c-yin',
      date: '2026-07-23',
      weekday: 4,
      startTime: '18:30',
      durationMin: 75,
      practiceSlug: 'yin',
      title: 'Yin Yoga',
      intensity: 1,
      level: 'Todos los niveles',
      teacher: 'Ana',
      capacity: 12,
      spotsAvailable: 3,
      location: 'Sala principal',
      status: 'scheduled',
      reason: null
    });
  });

  it('sin título propio usa el nombre de la práctica; sin profesora, el equipo', () => {
    const [session] = expandWith([makeClass({ title: '  ', teacher_id: null })]);
    assert.equal(session.title, 'Yin Yoga');
    assert.equal(session.teacher, 'Equipo Ananda');
  });

  it('el título propio de la clase gana al nombre de la práctica', () => {
    const [session] = expandWith([makeClass({ title: 'Yin de luna llena' })]);
    assert.equal(session.title, 'Yin de luna llena');
    assert.equal(session.practiceSlug, 'yin');
  });

  it('respeta start_date: no genera nada antes de la vigencia', () => {
    const sessions = expandWith(
      [makeClass({ start_date: '2026-07-23' })],
      '2026-07-01',
      '2026-07-31'
    );
    assert.deepEqual(sessions.map((s) => s.date), ['2026-07-23', '2026-07-30']);
  });

  it('respeta end_date: no genera nada después de la vigencia', () => {
    const sessions = expandWith(
      [makeClass({ end_date: '2026-07-16' })],
      '2026-07-01',
      '2026-07-31'
    );
    assert.deepEqual(sessions.map((s) => s.date), ['2026-07-02', '2026-07-09', '2026-07-16']);
  });

  it('end_date el mismo día de una sesión la incluye', () => {
    const sessions = expandWith(
      [makeClass({ start_date: '2026-07-23', end_date: '2026-07-23' })],
      '2026-07-01',
      '2026-07-31'
    );
    assert.deepEqual(sessions.map((s) => s.date), ['2026-07-23']);
  });

  it('una serie sin end_date sigue generando indefinidamente', () => {
    const sessions = expandWith([makeClass({ end_date: null })], '2027-05-01', '2027-05-31');
    assert.equal(sessions.length, 4);
    assert.ok(sessions.every((session) => session.weekday === 4));
  });

  it('ignora las clases pausadas y archivadas', () => {
    const classes = [
      makeClass({ id: 'c-pausada', status: 'inactive' }),
      makeClass({ id: 'c-archivada', status: 'archived' }),
      makeClass({ id: 'c-activa', status: 'active' })
    ];
    assert.deepEqual(expandWith(classes).map((s) => s.classId), ['c-activa']);
  });

  it('ignora las clases no visibles en la web', () => {
    const sessions = expandWith([
      makeClass({ id: 'c-oculta', visible: false }),
      makeClass({ id: 'c-visible', visible: true })
    ]);
    assert.deepEqual(sessions.map((s) => s.classId), ['c-visible']);
  });

  it('ignora las clases con día, hora o identificador inválidos', () => {
    const classes = [
      makeClass({ id: 'c-dia-0', weekday: 0 }),
      makeClass({ id: 'c-dia-8', weekday: 8 }),
      makeClass({ id: 'c-sin-dia', weekday: null }),
      makeClass({ id: 'c-hora-mala', start_time: '25:00' }),
      makeClass({ id: null })
    ];
    assert.deepEqual(expandWith(classes), []);
  });

  it('no genera nada fuera del rango pedido', () => {
    const fuera = expandWith([makeClass()], '2026-07-24', '2026-07-29');
    assert.deepEqual(fuera.map((s) => s.date), []);
    const dentro = expandWith([makeClass()], '2026-07-23', '2026-07-23');
    assert.deepEqual(dentro.map((s) => s.date), ['2026-07-23'], 'el rango incluye sus extremos');
  });

  it('devuelve lista vacía con rangos imposibles o inválidos', () => {
    assert.deepEqual(expandWith([makeClass()], SUNDAY, MONDAY), [], 'from posterior a to');
    assert.deepEqual(expandWith([makeClass()], '2026-02-30', '2026-03-31'), [], 'fecha inexistente');
    assert.deepEqual(
      expandSchedule({ classes: [makeClass()], practices: PRACTICES }),
      [],
      'sin rango no se expande nada'
    );
    assert.deepEqual(
      expandSchedule({ classes: [makeClass()], practices: PRACTICES, from: MONDAY }),
      [],
      'con un solo extremo tampoco'
    );
  });

  it('ordena por fecha y, dentro del día, por hora', () => {
    const classes = [
      makeClass({ id: 'c-tarde', weekday: 4, start_time: '18:30' }),
      makeClass({ id: 'c-manana', weekday: 4, start_time: '09:00' }),
      makeClass({ id: 'c-lunes', weekday: 1, start_time: '20:00' }),
      makeClass({ id: 'c-mediodia', weekday: 4, start_time: '13:15' })
    ];
    assert.deepEqual(
      expandWith(classes).map((s) => `${s.date} ${s.startTime}`),
      ['2026-07-20 20:00', '2026-07-23 09:00', '2026-07-23 13:15', '2026-07-23 18:30']
    );
  });

  it('el orden es estable cuando coinciden fecha y hora', () => {
    const classes = [
      makeClass({ id: 'c-2', title: 'Vinyasa suave' }),
      makeClass({ id: 'c-1', title: 'Ashtanga corto' })
    ];
    assert.deepEqual(
      expandWith(classes).map((s) => s.title),
      ['Ashtanga corto', 'Vinyasa suave']
    );
  });

  it('deriva `full` y `waitlist` a partir de las plazas libres', () => {
    assert.equal(expandWith([makeClass({ spots_available: 0 })])[0].status, 'full');
    assert.equal(expandWith([makeClass({ spots_available: -2 })])[0].status, 'waitlist');
    assert.equal(expandWith([makeClass({ spots_available: null })])[0].status, 'scheduled');
  });

  it('hereda intensidad y nivel de la práctica cuando la clase no los define', () => {
    const [session] = expandWith([
      makeClass({ practice_id: 'p-hatha', intensity: null, level: null })
    ]);
    assert.equal(session.intensity, 2);
    assert.equal(session.level, 'Iniciación');
  });

  it('no modifica los datos de entrada', () => {
    const classes = [makeClass()];
    const antes = JSON.stringify(classes);
    expandWith(classes, '2026-07-01', '2026-12-31');
    assert.equal(JSON.stringify(classes), antes);
  });
});

describe('nextSession', () => {
  it('devuelve la primera sesión futura', () => {
    const sessions = expandWith([makeClass()], '2026-07-01', '2026-08-31');
    assert.equal(nextSession(sessions, '2026-07-19T12:00').date, '2026-07-23');
    assert.equal(nextSession(sessions, '2026-07-24T00:00').date, '2026-07-30');
  });

  it('la sesión que empieza justo ahora todavía cuenta; la ya empezada no', () => {
    const sessions = expandWith([makeClass()], '2026-07-20', '2026-08-02');
    assert.equal(nextSession(sessions, '2026-07-23T18:30').date, '2026-07-23');
    assert.equal(nextSession(sessions, '2026-07-23T18:31').date, '2026-07-30');
  });

  it('con solo la fecha, el día entero se considera futuro', () => {
    const sessions = expandWith([makeClass()], '2026-07-20', '2026-08-02');
    assert.equal(nextSession(sessions, '2026-07-23').date, '2026-07-23');
  });

  it('ignora las sesiones canceladas', () => {
    const sessions = expandWith([makeClass()], '2026-07-01', '2026-08-31', {
      exceptions: [
        {
          id: 'e-1',
          recurring_class_id: 'c-yin',
          exception_date: '2026-07-23',
          type: 'cancelled',
          reason: 'Festivo local'
        }
      ]
    });
    assert.equal(nextSession(sessions, '2026-07-21T08:00').date, '2026-07-30');
  });

  it('devuelve null si no queda ninguna sesión futura', () => {
    const sessions = expandWith([makeClass()], '2026-07-01', '2026-07-31');
    assert.equal(nextSession(sessions, '2026-12-01T00:00'), null);
  });

  it('devuelve null si todas las futuras están canceladas', () => {
    const sessions = expandWith([makeClass()], MONDAY, SUNDAY, {
      closures: [{ start_date: MONDAY, end_date: SUNDAY, reason: 'Vacaciones' }]
    });
    assert.equal(sessions.length, 1);
    assert.equal(nextSession(sessions, '2026-07-01'), null);
  });

  it('devuelve null con entradas vacías o inválidas', () => {
    assert.equal(nextSession([], MONDAY), null);
    assert.equal(nextSession(null, MONDAY), null);
    assert.equal(nextSession([{ date: '2026-07-23', startTime: '18:30' }], 'ayer'), null);
  });
});

describe('weekRange y sessionsOfWeek', () => {
  it('weekRange va de lunes a domingo desde cualquier día', () => {
    const esperado = { from: '2026-07-20', to: '2026-07-26' };
    assert.deepEqual(weekRange('2026-07-20'), esperado, 'desde el lunes');
    assert.deepEqual(weekRange('2026-07-23'), esperado, 'desde el jueves');
    assert.deepEqual(weekRange('2026-07-26'), esperado, 'el domingo cierra su semana');
    assert.equal(weekRange('mal'), null);
  });

  it('sessionsOfWeek filtra la semana y tolera cualquier día de esa semana', () => {
    const sessions = expandWith([makeClass()], '2026-07-01', '2026-08-31');
    const semana = sessionsOfWeek(sessions, '2026-07-22');
    assert.deepEqual(semana.map((s) => s.date), ['2026-07-23']);
    assert.deepEqual(sessionsOfWeek(sessions, MONDAY), semana);
  });

  it('sessionsOfWeek ordena el resultado y no altera la lista original', () => {
    const classes = [
      makeClass({ id: 'c-tarde', weekday: 5, start_time: '19:00' }),
      makeClass({ id: 'c-manana', weekday: 1, start_time: '08:00' })
    ];
    const sessions = expandWith(classes, '2026-07-01', '2026-08-31');
    const antes = sessions.map((s) => s.id);
    const semana = sessionsOfWeek(sessions, '2026-07-22');
    assert.deepEqual(semana.map((s) => s.date), ['2026-07-20', '2026-07-24']);
    assert.deepEqual(sessions.map((s) => s.id), antes);
  });

  it('sessionsOfWeek devuelve lista vacía con entradas inválidas', () => {
    assert.deepEqual(sessionsOfWeek([], MONDAY), []);
    assert.deepEqual(sessionsOfWeek(null, MONDAY), []);
    assert.deepEqual(sessionsOfWeek([], 'mal'), []);
  });
});

describe('Casos límite del calendario', () => {
  it('la semana que cruza el cambio de año agrupa los dos años', () => {
    const classes = [
      makeClass({ id: 'c-jueves', weekday: 4, start_time: '18:30' }),
      makeClass({ id: 'c-sabado', weekday: 6, start_time: '10:00' })
    ];
    const sessions = expandWith(classes, '2026-12-01', '2027-01-31');
    const semana = sessionsOfWeek(sessions, '2026-12-31');

    assert.deepEqual(weekRange('2026-12-31'), { from: '2026-12-28', to: '2027-01-03' });
    assert.deepEqual(semana.map((s) => s.date), ['2026-12-31', '2027-01-02']);
    assert.deepEqual(semana.map((s) => s.weekday), [4, 6]);
  });

  it('la expansión cruza el cambio de año sin saltarse semanas', () => {
    const sessions = expandWith(
      [makeClass({ start_date: '2026-12-01' })],
      '2026-12-24',
      '2027-01-14'
    );
    assert.deepEqual(
      sessions.map((s) => s.date),
      ['2026-12-24', '2026-12-31', '2027-01-07', '2027-01-14']
    );
  });

  it('febrero de año bisiesto genera el día 29', () => {
    const sessions = expandWith(
      [makeClass({ start_date: '2024-01-01' })],
      '2024-02-01',
      '2024-02-29'
    );
    assert.deepEqual(
      sessions.map((s) => s.date),
      ['2024-02-01', '2024-02-08', '2024-02-15', '2024-02-22', '2024-02-29']
    );
  });

  it('febrero de año no bisiesto termina el día 28', () => {
    const sessions = expandWith(
      [makeClass({ weekday: 6, start_date: '2026-01-01' })],
      '2026-02-01',
      '2026-02-28'
    );
    assert.deepEqual(
      sessions.map((s) => s.date),
      ['2026-02-07', '2026-02-14', '2026-02-21', '2026-02-28']
    );
  });

  it('el 29 de febrero no reaparece en el año siguiente', () => {
    const sessions = expandWith(
      [makeClass({ start_date: '2024-01-01' })],
      '2025-02-24',
      '2025-03-02'
    );
    assert.deepEqual(sessions.map((s) => s.date), ['2025-02-27']);
  });

  it('un horario vacío no rompe nada', () => {
    assert.deepEqual(expandSchedule(), []);
    assert.deepEqual(expandSchedule({}), []);
    assert.deepEqual(expandSchedule({ from: MONDAY, to: SUNDAY }), []);
    assert.deepEqual(
      expandSchedule({ classes: [], exceptions: [], closures: [], from: MONDAY, to: SUNDAY }),
      []
    );
    assert.deepEqual(expandSchedule({ classes: null, from: MONDAY, to: SUNDAY }), []);
  });

  it('un rango enorme se corta en el tope de seguridad', () => {
    const classes = Array.from({ length: 12 }, (unused, index) =>
      makeClass({
        id: `c-${index}`,
        weekday: (index % 7) + 1,
        start_time: `${String(index + 6).padStart(2, '0')}:00`,
        start_date: '2020-01-01'
      })
    );
    const sessions = expandWith(classes, '2020-01-01', '2030-01-01');
    assert.equal(sessions.length, MAX_SESSIONS_PER_EXPANSION);
    assert.equal(sessions.truncated, true, 'marca el recorte para avisar en el panel');
    assert.equal(
      Object.prototype.propertyIsEnumerable.call(sessions, 'truncated'),
      false,
      'la marca no debe viajar en el JSON publicado'
    );
  });
});
