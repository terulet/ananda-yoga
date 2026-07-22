/**
 * Recurrencia · excepciones de una fecha, cierres del centro, división de una
 * serie («esta y las siguientes») y previsualización de copiar una semana.
 *
 * Ejecutar:  node --test
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  applyClosures,
  expandSchedule,
  planCopyWeek,
  splitSeriesForFuture
} from '../js/shared/schedule-core.js';
import {
  DEFAULT_CANCELLED_REASON,
  DEFAULT_CLOSURE_REASON,
  EXCEPTION_TYPE,
  SESSION_STATUS
} from '../js/shared/constants.js';

/* ------------------------------------------------------------------ *
 * Datos de demostración. No validados por la propietaria del centro.
 * ------------------------------------------------------------------ */

const PRACTICES = [
  { id: 'p-yin', slug: 'yin', name: 'Yin Yoga', intention: 'soltar', default_intensity: 1,
    level: 'Todos los niveles', active: true, sort_order: 1 },
  { id: 'p-hatha', slug: 'hatha', name: 'Hatha Yoga', intention: 'equilibrar',
    default_intensity: 2, level: 'Iniciación', active: true, sort_order: 2 }
];

const TEACHERS = [
  { id: 't-ana', slug: 'ana', name: 'Ana', active: true },
  { id: 't-lucia', slug: 'lucia', name: 'Lucía', active: true }
];

// Jueves de referencia: 23 y 30 de julio, 6, 13 y 20 de agosto de 2026.
const JUEVES = ['2026-07-23', '2026-07-30', '2026-08-06', '2026-08-13', '2026-08-20'];

/** Clase recurrente de demostración; cada llamada devuelve un objeto nuevo. */
function makeClass(overrides = {}) {
  return {
    id: 'c-yin',
    practice_id: 'p-yin',
    teacher_id: 't-ana',
    title: null,
    weekday: 4, // jueves
    start_time: '18:30',
    duration_min: 75,
    intensity: 1,
    level: 'Todos los niveles',
    capacity: 12,
    spots_available: 3,
    location: 'Sala principal',
    status: 'active',
    visible: true,
    start_date: '2026-07-01',
    end_date: null,
    ...overrides
  };
}

/** Atajo: expande con el catálogo de demostración. */
function expand({ classes = [makeClass()], exceptions = [], closures = [], from = '2026-07-20', to = '2026-08-23' } = {}) {
  return expandSchedule({
    classes,
    exceptions,
    closures,
    practices: PRACTICES,
    teachers: TEACHERS,
    from,
    to
  });
}

/** Sesión de una fecha concreta. */
function onDate(sessions, date) {
  return sessions.find((session) => session.date === date);
}

describe('Excepciones · cancelar una fecha', () => {
  it('marca la sesión como cancelada y muestra el motivo', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo local' }
      ]
    });
    const cancelada = onDate(sessions, '2026-07-30');
    assert.equal(cancelada.status, SESSION_STATUS.CANCELLED);
    assert.equal(cancelada.reason, 'Festivo local');
  });

  it('sin motivo escrito usa el texto por defecto', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED }
      ]
    });
    assert.equal(onDate(sessions, '2026-07-30').reason, DEFAULT_CANCELLED_REASON);
  });

  it('no elimina la sesión de la lista ni altera sus datos', () => {
    const sinExcepcion = expand();
    const conExcepcion = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo local' }
      ]
    });
    assert.deepEqual(conExcepcion.map((s) => s.id), sinExcepcion.map((s) => s.id));
    assert.equal(onDate(conExcepcion, '2026-07-30').startTime, '18:30');
  });

  it('la excepción de una fecha no afecta a las demás fechas de la serie', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo local' }
      ]
    });
    assert.deepEqual(sessions.map((s) => s.date), JUEVES);
    const otras = sessions.filter((s) => s.date !== '2026-07-30');
    assert.ok(otras.every((s) => s.status === SESSION_STATUS.SCHEDULED));
    assert.ok(otras.every((s) => s.reason === null));
  });

  it('la excepción de una clase no afecta a otra clase de la misma fecha', () => {
    const sessions = expand({
      classes: [makeClass(), makeClass({ id: 'c-otra', start_time: '20:00' })],
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo local' }
      ]
    });
    const delDia = sessions.filter((s) => s.date === '2026-07-30');
    assert.equal(delDia.length, 2);
    assert.equal(delDia.find((s) => s.classId === 'c-yin').status, SESSION_STATUS.CANCELLED);
    assert.equal(delDia.find((s) => s.classId === 'c-otra').status, SESSION_STATUS.SCHEDULED);
  });
});

describe('Excepciones · mover y modificar', () => {
  it('`moved` cambia la hora y marca el estado', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-06',
          type: EXCEPTION_TYPE.MOVED, new_start_time: '20:15', reason: 'Cambio puntual' }
      ]
    });
    const movida = onDate(sessions, '2026-08-06');
    assert.equal(movida.startTime, '20:15');
    assert.equal(movida.status, SESSION_STATUS.MOVED);
    assert.equal(movida.reason, 'Cambio puntual');
    assert.equal(onDate(sessions, '2026-08-13').startTime, '18:30', 'el resto sigue igual');
  });

  it('la sesión movida se reordena dentro del día', () => {
    const sessions = expand({
      classes: [makeClass(), makeClass({ id: 'c-tarde', start_time: '19:30' })],
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-06',
          type: EXCEPTION_TYPE.MOVED, new_start_time: '21:00' }
      ],
      from: '2026-08-03',
      to: '2026-08-09'
    });
    assert.deepEqual(sessions.map((s) => `${s.classId} ${s.startTime}`), [
      'c-tarde 19:30',
      'c-yin 21:00'
    ]);
  });

  it('`modified` cambia duración, profesora, aforo y plazas sin marcar el cambio de hora', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-13',
          type: EXCEPTION_TYPE.MODIFIED, new_duration_min: 90, new_teacher_id: 't-lucia',
          new_capacity: 20, new_spots_available: 5 }
      ]
    });
    const modificada = onDate(sessions, '2026-08-13');
    assert.equal(modificada.durationMin, 90);
    assert.equal(modificada.teacher, 'Lucía');
    assert.equal(modificada.capacity, 20);
    assert.equal(modificada.spotsAvailable, 5);
    assert.equal(modificada.startTime, '18:30');
    assert.equal(modificada.status, SESSION_STATUS.SCHEDULED);
  });

  it('`modified` con cero plazas deriva el estado a completa', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-13',
          type: EXCEPTION_TYPE.MODIFIED, new_spots_available: 0 }
      ]
    });
    assert.equal(onDate(sessions, '2026-08-13').status, SESSION_STATUS.FULL);
  });

  it('`modified` puede cambiar el título y la práctica de esa fecha', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-13',
          type: EXCEPTION_TYPE.MODIFIED, practice_id: 'p-hatha' }
      ]
    });
    const modificada = onDate(sessions, '2026-08-13');
    assert.equal(modificada.practiceSlug, 'hatha');
    assert.equal(modificada.title, 'Hatha Yoga');
    assert.equal(onDate(sessions, '2026-08-20').practiceSlug, 'yin');
  });

  it('los cambios solo se aplican a la fecha de la excepción', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-13',
          type: EXCEPTION_TYPE.MODIFIED, new_duration_min: 90 }
      ]
    });
    const duraciones = sessions.map((s) => `${s.date}:${s.durationMin}`);
    assert.deepEqual(duraciones, [
      '2026-07-23:75', '2026-07-30:75', '2026-08-06:75', '2026-08-13:90', '2026-08-20:75'
    ]);
  });

  it('un tipo de excepción desconocido no cambia nada', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-13',
          type: 'lo-que-sea', new_start_time: '07:00' }
      ]
    });
    assert.equal(onDate(sessions, '2026-08-13').startTime, '18:30');
    assert.equal(onDate(sessions, '2026-08-13').status, SESSION_STATUS.SCHEDULED);
  });
});

describe('Excepciones · sesiones sueltas y huérfanas', () => {
  it('`extra` añade una sesión suelta con id propio sin tocar la serie', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-extra', recurring_class_id: null, exception_date: '2026-08-01',
          type: EXCEPTION_TYPE.EXTRA, practice_id: 'p-hatha', title: 'Taller de respiración',
          new_start_time: '11:00', new_duration_min: 90, new_teacher_id: 't-lucia',
          new_capacity: 15, new_spots_available: 15, reason: 'Taller abierto' }
      ]
    });
    const extra = onDate(sessions, '2026-08-01');
    assert.equal(extra.id, 'extra:e-extra');
    assert.equal(extra.classId, null);
    assert.equal(extra.title, 'Taller de respiración');
    assert.equal(extra.practiceSlug, 'hatha');
    assert.equal(extra.startTime, '11:00');
    assert.equal(extra.durationMin, 90);
    assert.equal(extra.teacher, 'Lucía');
    assert.equal(extra.capacity, 15);
    assert.equal(extra.weekday, 6, 'el 1 de agosto de 2026 es sábado');
    assert.deepEqual(
      sessions.filter((s) => s.classId === 'c-yin').map((s) => s.date),
      JUEVES,
      'la serie semanal sigue intacta'
    );
  });

  it('sin práctica ni título la sesión suelta se descarta', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', exception_date: '2026-08-01', type: EXCEPTION_TYPE.EXTRA,
          new_start_time: '11:00' }
      ]
    });
    assert.equal(onDate(sessions, '2026-08-01'), undefined);
  });

  it('sin hora de inicio la sesión suelta se descarta', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', exception_date: '2026-08-01', type: EXCEPTION_TYPE.EXTRA,
          title: 'Taller sin hora' }
      ]
    });
    assert.equal(onDate(sessions, '2026-08-01'), undefined);
  });

  it('la sesión suelta fuera del rango no se genera', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', exception_date: '2026-12-01', type: EXCEPTION_TYPE.EXTRA,
          title: 'Muy lejos', new_start_time: '11:00' }
      ]
    });
    assert.ok(sessions.every((s) => !s.id.startsWith('extra:')));
  });

  it('una excepción huérfana (clase eliminada) no genera nada ni rompe la expansión', () => {
    const sessions = expand({
      classes: [],
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-borrada', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo' },
        { id: 'e-2', recurring_class_id: 'c-borrada', exception_date: '2026-08-06',
          type: EXCEPTION_TYPE.MODIFIED, new_start_time: '20:00' }
      ]
    });
    assert.deepEqual(sessions, []);
  });

  it('la serie superviviente no hereda las excepciones de la clase eliminada', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-borrada', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo' }
      ]
    });
    assert.ok(sessions.every((s) => s.status === SESSION_STATUS.SCHEDULED));
  });

  it('las excepciones sin fecha válida se ignoran', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: null,
          type: EXCEPTION_TYPE.CANCELLED },
        { id: 'e-2', recurring_class_id: 'c-yin', exception_date: '2026-02-30',
          type: EXCEPTION_TYPE.CANCELLED }
      ]
    });
    assert.deepEqual(sessions.map((s) => s.date), JUEVES);
    assert.ok(sessions.every((s) => s.status === SESSION_STATUS.SCHEDULED));
  });
});

describe('Cierres del centro', () => {
  const CIERRE = { id: 'cl-1', start_date: '2026-07-27', end_date: '2026-08-09',
    reason: 'Vacaciones de verano' };

  it('cancela todas las sesiones del rango con el motivo del cierre', () => {
    const sessions = expand({ closures: [CIERRE] });
    const dentro = sessions.filter((s) => s.date >= CIERRE.start_date && s.date <= CIERRE.end_date);
    assert.equal(dentro.length, 2);
    assert.ok(dentro.every((s) => s.status === SESSION_STATUS.CANCELLED));
    assert.ok(dentro.every((s) => s.reason === 'Vacaciones de verano'));
  });

  it('no toca las sesiones de fuera del cierre', () => {
    const sessions = expand({ closures: [CIERRE] });
    const fuera = sessions.filter((s) => s.date < CIERRE.start_date || s.date > CIERRE.end_date);
    assert.deepEqual(fuera.map((s) => s.date), ['2026-07-23', '2026-08-13', '2026-08-20']);
    assert.ok(fuera.every((s) => s.status === SESSION_STATUS.SCHEDULED));
    assert.ok(fuera.every((s) => s.reason === null));
  });

  it('no destruye la serie: al quitar el cierre las sesiones reaparecen idénticas', () => {
    const conCierre = expand({ closures: [CIERRE] });
    const sinCierre = expand({ closures: [] });
    assert.deepEqual(conCierre.map((s) => s.id), sinCierre.map((s) => s.id));
    assert.deepEqual(
      conCierre.map((s) => `${s.date} ${s.startTime} ${s.durationMin}`),
      sinCierre.map((s) => `${s.date} ${s.startTime} ${s.durationMin}`)
    );
    assert.ok(sinCierre.every((s) => s.status === SESSION_STATUS.SCHEDULED));
  });

  it('los cierres solapados no duplican sesiones y aplican el que empieza antes', () => {
    const solapados = [
      { start_date: '2026-08-01', end_date: '2026-08-10', reason: 'Vacaciones' },
      { start_date: '2026-08-05', end_date: '2026-08-16', reason: 'Obras en la sala' }
    ];
    const sessions = expand({ closures: solapados });
    assert.deepEqual(sessions.map((s) => s.date), JUEVES, 'ni una sesión de más ni de menos');
    assert.equal(onDate(sessions, '2026-08-06').reason, 'Vacaciones');
    assert.equal(onDate(sessions, '2026-08-13').reason, 'Obras en la sala');
    assert.equal(onDate(sessions, '2026-08-20').status, SESSION_STATUS.SCHEDULED);
  });

  it('un cierre repetido dos veces se comporta igual que uno solo', () => {
    const unaVez = expand({ closures: [CIERRE] });
    const dosVeces = expand({ closures: [CIERRE, { ...CIERRE, id: 'cl-2' }] });
    assert.deepEqual(
      dosVeces.map((s) => `${s.id} ${s.status} ${s.reason}`),
      unaVez.map((s) => `${s.id} ${s.status} ${s.reason}`)
    );
  });

  it('una cancelación por excepción conserva su motivo, más concreto que el del cierre', () => {
    const sessions = expand({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: EXCEPTION_TYPE.CANCELLED, reason: 'Formación de la profesora' }
      ],
      closures: [CIERRE]
    });
    assert.equal(onDate(sessions, '2026-07-30').reason, 'Formación de la profesora');
    assert.equal(onDate(sessions, '2026-08-06').reason, 'Vacaciones de verano');
  });

  it('una sesión completa dentro de un cierre queda cancelada', () => {
    const sessions = expand({
      classes: [makeClass({ spots_available: 0 })],
      closures: [CIERRE]
    });
    assert.equal(onDate(sessions, '2026-08-06').status, SESSION_STATUS.CANCELLED);
    assert.equal(onDate(sessions, '2026-08-13').status, SESSION_STATUS.FULL);
  });

  it('un cierre sin fecha de fin cierra un solo día', () => {
    const sessions = expand({ closures: [{ start_date: '2026-08-06' }] });
    assert.equal(onDate(sessions, '2026-08-06').status, SESSION_STATUS.CANCELLED);
    assert.equal(onDate(sessions, '2026-08-06').reason, DEFAULT_CLOSURE_REASON);
    assert.equal(onDate(sessions, '2026-08-13').status, SESSION_STATUS.SCHEDULED);
  });

  it('un cierre con las fechas invertidas se normaliza', () => {
    const sessions = expand({
      closures: [{ start_date: '2026-08-09', end_date: '2026-07-27', reason: 'Vacaciones' }]
    });
    assert.equal(onDate(sessions, '2026-07-30').status, SESSION_STATUS.CANCELLED);
    assert.equal(onDate(sessions, '2026-08-06').status, SESSION_STATUS.CANCELLED);
    assert.equal(onDate(sessions, '2026-08-13').status, SESSION_STATUS.SCHEDULED);
  });

  it('los cierres inválidos se descartan', () => {
    const sessions = expand({ closures: [null, {}, { start_date: 'ayer' }] });
    assert.ok(sessions.every((s) => s.status === SESSION_STATUS.SCHEDULED));
  });

  it('applyClosures acepta la forma de la instantánea y devuelve una lista nueva', () => {
    const sessions = expand();
    const copia = JSON.stringify(sessions);
    const cerradas = applyClosures(sessions, [
      { from: '2026-07-27', to: '2026-08-09', reason: 'Vacaciones de verano' }
    ]);
    assert.notEqual(cerradas, sessions, 'devuelve otra lista');
    assert.equal(JSON.stringify(sessions), copia, 'no muta la lista original');
    assert.equal(onDate(cerradas, '2026-07-30').status, SESSION_STATUS.CANCELLED);
    assert.equal(onDate(sessions, '2026-07-30').status, SESSION_STATUS.SCHEDULED);
  });

  it('applyClosures sin cierres devuelve una copia equivalente', () => {
    const sessions = expand();
    assert.deepEqual(applyClosures(sessions, []), sessions);
    assert.deepEqual(applyClosures(sessions, null), sessions);
    assert.deepEqual(applyClosures(null, []), []);
  });
});

describe('splitSeriesForFuture · «esta y las siguientes»', () => {
  it('cierra la serie el día anterior y crea la nueva desde esa fecha', () => {
    const cls = makeClass();
    const resultado = splitSeriesForFuture(cls, '2026-08-06', { start_time: '19:00' });

    assert.equal(resultado.mode, 'split');
    assert.deepEqual(resultado.close, { id: 'c-yin', patch: { end_date: '2026-08-05' } });
    assert.equal(resultado.create.start_date, '2026-08-06');
    assert.equal(resultado.create.start_time, '19:00');
    assert.equal(resultado.warning, null);
  });

  it('la serie nueva hereda el resto de campos y no arrastra el identificador', () => {
    const cls = makeClass({ created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-02-01T00:00:00.000Z' });
    const { create } = splitSeriesForFuture(cls, '2026-08-06', { duration_min: 90 });

    assert.equal(create.id, undefined, 'la crea la base de datos');
    assert.equal(create.created_at, undefined);
    assert.equal(create.updated_at, undefined);
    assert.equal(create.duration_min, 90, 'aplica el cambio pedido');
    assert.equal(create.practice_id, 'p-yin');
    assert.equal(create.weekday, 4);
    assert.equal(create.location, 'Sala principal');
    assert.equal(create.status, 'active');
    assert.equal(create.visible, true);
  });

  it('conserva la fecha de fin de la serie original', () => {
    const cls = makeClass({ end_date: '2026-12-31' });
    const { create, close } = splitSeriesForFuture(cls, '2026-08-06', { start_time: '19:00' });
    assert.equal(close.patch.end_date, '2026-08-05');
    assert.equal(create.end_date, '2026-12-31');
  });

  it('las dos series juntas cubren el calendario sin huecos ni duplicados', () => {
    const original = makeClass();
    const { close, create } = splitSeriesForFuture(original, '2026-08-06', { start_time: '19:00' });

    const cerrada = { ...original, ...close.patch };
    const nueva = { ...create, id: 'c-yin-2' };
    const sessions = expand({ classes: [cerrada, nueva] });

    assert.deepEqual(sessions.map((s) => s.date), JUEVES, 'ningún jueves se pierde ni se repite');
    assert.deepEqual(
      sessions.map((s) => s.startTime),
      ['18:30', '18:30', '19:00', '19:00', '19:00']
    );
  });

  it('si la fecha coincide con el inicio de la serie no hace falta partir', () => {
    const cls = makeClass({ start_date: '2026-07-01' });
    const resultado = splitSeriesForFuture(cls, '2026-07-01', { start_time: '19:00' });
    assert.equal(resultado.mode, 'update-series');
    assert.deepEqual(resultado.update, { id: 'c-yin', patch: { start_time: '19:00' } });
    assert.equal(resultado.close, null);
    assert.equal(resultado.create, null);
  });

  it('una fecha anterior al inicio también edita la serie entera', () => {
    const resultado = splitSeriesForFuture(makeClass(), '2026-01-01', { intensity: 2 });
    assert.equal(resultado.mode, 'update-series');
    assert.deepEqual(resultado.update.patch, { intensity: 2 });
  });

  it('una fecha posterior al final de la serie no hace nada y avisa', () => {
    const cls = makeClass({ end_date: '2026-07-31' });
    const resultado = splitSeriesForFuture(cls, '2026-09-01', { start_time: '19:00' });
    assert.equal(resultado.mode, 'noop');
    assert.equal(resultado.close, null);
    assert.equal(resultado.create, null);
    assert.ok(resultado.warning, 'debe explicar por qué no hace nada');
  });

  it('con una clase o una fecha inválidas avisa en lugar de romperse', () => {
    assert.equal(splitSeriesForFuture(null, '2026-08-06').mode, 'noop');
    assert.ok(splitSeriesForFuture(null, '2026-08-06').warning);
    assert.equal(splitSeriesForFuture(makeClass(), 'mañana').mode, 'noop');
    assert.ok(splitSeriesForFuture(makeClass(), 'mañana').warning);
    assert.equal(splitSeriesForFuture(makeClass(), '2026-02-30').mode, 'noop');
  });

  it('no modifica la clase original', () => {
    const cls = makeClass();
    const antes = JSON.stringify(cls);
    splitSeriesForFuture(cls, '2026-08-06', { start_time: '19:00', duration_min: 90 });
    assert.equal(JSON.stringify(cls), antes);
  });

  it('ignora los campos que nunca se copian aunque lleguen en los cambios', () => {
    const { create } = splitSeriesForFuture(makeClass(), '2026-08-06', {
      id: 'intento-de-colarse',
      created_at: '2026-01-01T00:00:00.000Z',
      start_time: '19:00'
    });
    assert.equal(create.id, undefined);
    assert.equal(create.created_at, undefined);
    assert.equal(create.start_time, '19:00');
  });
});

describe('planCopyWeek · previsualización de copiar una semana', () => {
  const ORIGEN = '2026-07-20'; // lunes
  const DESTINO = '2026-08-03'; // lunes

  /** Clase vigente solo durante la semana de origen. */
  function soloOrigen(overrides = {}) {
    return makeClass({ start_date: '2026-07-01', end_date: '2026-07-26', ...overrides });
  }

  it('propone una excepción suelta por cada sesión copiada', () => {
    const plan = planCopyWeek(
      { classes: [soloOrigen()], practices: PRACTICES, teachers: TEACHERS },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );

    assert.equal(plan.creations.length, 1);
    assert.equal(plan.skipped.length, 0);
    assert.equal(plan.conflicts.length, 0);

    const [creacion] = plan.creations;
    assert.equal(creacion.classId, 'c-yin');
    assert.equal(creacion.sourceDate, '2026-07-23');
    assert.equal(creacion.date, '2026-08-06', 'mismo día de la semana, dos semanas después');
    assert.equal(creacion.input.type, EXCEPTION_TYPE.EXTRA);
    assert.equal(creacion.input.exception_date, '2026-08-06');
    assert.equal(creacion.input.new_start_time, '18:30');
    assert.equal(creacion.input.new_duration_min, 75);
    assert.equal(creacion.input.practice_id, 'p-yin');
    assert.equal(creacion.input.new_teacher_id, 't-ana');
    assert.ok(creacion.input.reason, 'deja rastro de que es una copia');
  });

  it('no escribe nada: los datos de entrada quedan intactos', () => {
    const classes = [soloOrigen()];
    const exceptions = [];
    const antes = JSON.stringify({ classes, exceptions });
    planCopyWeek({ classes, exceptions, practices: PRACTICES }, { fromMonday: ORIGEN, toMonday: DESTINO });
    assert.equal(JSON.stringify({ classes, exceptions }), antes);
    assert.equal(exceptions.length, 0);
  });

  it('detecta los duplicados: la misma clase ya está ese día a esa hora', () => {
    const plan = planCopyWeek(
      { classes: [makeClass()], practices: PRACTICES },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    assert.equal(plan.creations.length, 0);
    assert.equal(plan.conflicts.length, 0);
    assert.equal(plan.skipped.length, 1);
    assert.equal(plan.skipped[0].date, '2026-08-06');
    assert.match(plan.skipped[0].reason, /ya existe/i);
  });

  it('avisa de conflicto si esa clase ya existe ese día a otra hora', () => {
    const plan = planCopyWeek(
      {
        classes: [makeClass()],
        exceptions: [
          { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-06',
            type: EXCEPTION_TYPE.MOVED, new_start_time: '20:00' }
        ],
        practices: PRACTICES
      },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    assert.equal(plan.creations.length, 0);
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].date, '2026-08-06');
  });

  it('avisa de conflicto si el hueco lo ocupa otra clase', () => {
    const plan = planCopyWeek(
      {
        classes: [soloOrigen(), makeClass({ id: 'c-otra', start_date: '2026-08-01' })],
        practices: PRACTICES
      },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    assert.equal(plan.creations.length, 0);
    assert.equal(plan.conflicts.length, 1);
    assert.equal(plan.conflicts[0].classId, 'c-yin');
    assert.match(plan.conflicts[0].reason, /a esa hora/i);
  });

  it('avisa de conflicto si ya hay un cambio guardado para esa clase ese día', () => {
    const plan = planCopyWeek(
      {
        classes: [soloOrigen()],
        exceptions: [
          { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-08-06',
            type: EXCEPTION_TYPE.CANCELLED, reason: 'Ya decidido' }
        ],
        practices: PRACTICES
      },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    assert.equal(plan.creations.length, 0);
    assert.equal(plan.conflicts.length, 1);
    assert.match(plan.conflicts[0].reason, /cambio guardado/i);
  });

  it('omite las sesiones que estaban canceladas en la semana de origen', () => {
    const plan = planCopyWeek(
      {
        classes: [soloOrigen()],
        exceptions: [
          { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-23',
            type: EXCEPTION_TYPE.CANCELLED, reason: 'Festivo' }
        ],
        practices: PRACTICES
      },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    assert.equal(plan.creations.length, 0);
    assert.equal(plan.skipped.length, 1);
    assert.match(plan.skipped[0].reason, /cancelada en la semana de origen/i);
  });

  it('dos sesiones de origen en el mismo hueco dejan una copia y un conflicto', () => {
    const plan = planCopyWeek(
      { classes: [soloOrigen({ id: 'c-a' }), soloOrigen({ id: 'c-b' })], practices: PRACTICES },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    assert.equal(plan.creations.length, 1);
    assert.equal(plan.conflicts.length, 1);
    assert.match(plan.conflicts[0].reason, /mismo hueco/i);
  });

  it('copia solo las clases indicadas en classIds', () => {
    const plan = planCopyWeek(
      {
        classes: [
          soloOrigen({ id: 'c-a' }),
          soloOrigen({ id: 'c-b', weekday: 5, start_time: '10:00' })
        ],
        practices: PRACTICES
      },
      { fromMonday: ORIGEN, toMonday: DESTINO, classIds: ['c-b'] }
    );
    assert.deepEqual(plan.creations.map((c) => c.classId), ['c-b']);
    assert.equal(plan.skipped.length, 0);
    assert.equal(plan.conflicts.length, 0);
  });

  it('acepta cualquier día de la semana como origen y destino', () => {
    const conLunes = planCopyWeek(
      { classes: [soloOrigen()], practices: PRACTICES },
      { fromMonday: ORIGEN, toMonday: DESTINO }
    );
    const conJueves = planCopyWeek(
      { classes: [soloOrigen()], practices: PRACTICES },
      { fromMonday: '2026-07-23', toMonday: '2026-08-07' }
    );
    assert.deepEqual(
      conJueves.creations.map((c) => c.date),
      conLunes.creations.map((c) => c.date)
    );
  });

  it('copiar una semana sobre sí misma es un conflicto', () => {
    const plan = planCopyWeek(
      { classes: [makeClass()], practices: PRACTICES },
      { fromMonday: ORIGEN, toMonday: '2026-07-24' }
    );
    assert.deepEqual(plan.creations, []);
    assert.deepEqual(plan.skipped, []);
    assert.equal(plan.conflicts.length, 1);
    assert.match(plan.conflicts[0].reason, /misma/i);
  });

  it('con fechas inválidas devuelve un conflicto explicativo', () => {
    const plan = planCopyWeek(
      { classes: [makeClass()], practices: PRACTICES },
      { fromMonday: 'la semana pasada', toMonday: DESTINO }
    );
    assert.deepEqual(plan.creations, []);
    assert.equal(plan.conflicts.length, 1);
    assert.ok(plan.conflicts[0].reason);
  });

  it('sin datos devuelve las tres listas vacías', () => {
    const plan = planCopyWeek({}, { fromMonday: ORIGEN, toMonday: DESTINO });
    assert.deepEqual(plan, { creations: [], skipped: [], conflicts: [] });
  });
});
