/**
 * Publicación · forma de la instantánea (contrato §2) y comparación con lo
 * publicado antes de volver a publicar.
 *
 * Ejecutar:  node --test
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildSnapshot, diffAgainstSnapshot } from '../js/shared/schedule-core.js';

/* ------------------------------------------------------------------ *
 * Datos de demostración. No validados por la propietaria del centro.
 * ------------------------------------------------------------------ */

const PRACTICES = [
  { id: 'p-yin', slug: 'yin', name: 'Yin Yoga', intention: 'soltar', default_intensity: 1,
    level: 'Todos los niveles', short_description: 'Quietud en el suelo.',
    full_description: 'Posturas sostenidas para soltar tejido profundo.',
    active: true, sort_order: 2 },
  { id: 'p-hatha', slug: 'hatha', name: 'Hatha Yoga', intention: 'equilibrar',
    default_intensity: 2, level: 'Iniciación', active: true, sort_order: 1 },
  { id: 'p-retirada', slug: 'sonoterapia', name: 'Sonoterapia', intention: 'calmar',
    default_intensity: 1, active: false, sort_order: 3 }
];

const TEACHERS = [
  { id: 't-ana', slug: 'ana', name: 'Ana', active: true },
  { id: 't-lucia', slug: 'lucia', name: 'Lucía', active: true }
];

const FROM = '2026-07-20'; // lunes
const TO = '2026-07-26'; // domingo
const PUBLISHED_AT = '2026-07-22T01:00:00.000Z';

const SNAPSHOT_KEYS = ['version', 'publishedAt', 'range', 'practices', 'sessions', 'closures', 'events'];
const SESSION_KEYS = ['id', 'classId', 'date', 'weekday', 'startTime', 'durationMin', 'practiceSlug',
  'title', 'intensity', 'level', 'teacher', 'capacity', 'spotsAvailable', 'location', 'status', 'reason'];
const PRACTICE_KEYS = ['slug', 'name', 'intention', 'intensity', 'shortDescription', 'fullDescription', 'level'];
const EVENT_KEYS = ['slug', 'title', 'startsAt', 'durationMin', 'location', 'capacity', 'priceCents',
  'summary', 'bookingUrl', 'status'];
const CLOSURE_KEYS = ['from', 'to', 'reason'];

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

function makeEvent(overrides = {}) {
  return {
    id: 'ev-1',
    slug: 'bano-de-sonido',
    title: 'Baño de sonido',
    summary: 'Una hora de cuencos y quietud.',
    description: 'Descripción larga del baño de sonido.',
    starts_at: '2026-09-12T19:00:00.000Z',
    duration_min: 90,
    location: 'Sala principal',
    capacity: 20,
    price_cents: 1800,
    image_url: null,
    booking_url: null,
    status: 'published',
    visible: true,
    ...overrides
  };
}

/** Instantánea determinista con los datos de demostración. */
function snapshot(overrides = {}) {
  return buildSnapshot({
    practices: PRACTICES,
    teachers: TEACHERS,
    classes: [makeClass()],
    exceptions: [],
    closures: [],
    events: [],
    from: FROM,
    to: TO,
    version: 1,
    publishedAt: PUBLISHED_AT,
    ...overrides
  });
}

/** Compara el juego de claves de un objeto, sin depender del orden. */
function assertKeys(objeto, esperadas, mensaje) {
  assert.deepEqual(Object.keys(objeto).slice().sort(), esperadas.slice().sort(), mensaje);
}

describe('buildSnapshot · forma del contrato §2', () => {
  it('devuelve exactamente las claves de nivel superior del contrato', () => {
    const snap = snapshot();
    assertKeys(snap, SNAPSHOT_KEYS);
    assert.equal(snap.version, 1);
    assert.equal(snap.publishedAt, PUBLISHED_AT);
    assert.deepEqual(snap.range, { from: FROM, to: TO });
  });

  it('cada sesión publicada tiene las claves del contrato y ninguna más', () => {
    const snap = snapshot();
    assert.equal(snap.sessions.length, 1);
    assertKeys(snap.sessions[0], SESSION_KEYS);
    assert.equal(snap.sessions[0].id, 'c-yin:2026-07-23');
    assert.equal(snap.sessions[0].date, '2026-07-23');
    assert.equal(snap.sessions[0].status, 'scheduled');
  });

  it('cada práctica publicada tiene las claves del contrato', () => {
    const [practice] = snapshot().practices;
    assertKeys(practice, PRACTICE_KEYS);
  });

  it('cada cierre publicado se resume en from, to y motivo', () => {
    const snap = snapshot({
      closures: [{ id: 'cl-1', start_date: '2026-07-22', end_date: '2026-07-24',
        reason: 'Formación', created_by: 'u-1' }]
    });
    assert.equal(snap.closures.length, 1);
    assertKeys(snap.closures[0], CLOSURE_KEYS);
    assert.deepEqual(snap.closures[0], { from: '2026-07-22', to: '2026-07-24', reason: 'Formación' });
  });

  it('cada evento publicado tiene las claves del contrato', () => {
    const snap = snapshot({ events: [makeEvent()] });
    assert.equal(snap.events.length, 1);
    assertKeys(snap.events[0], EVENT_KEYS);
    assert.equal(snap.events[0].priceCents, 1800);
    assert.equal(snap.events[0].bookingUrl, null);
  });

  it('la instantánea es JSON puro: sobrevive a una ida y vuelta', () => {
    const snap = snapshot({
      events: [makeEvent()],
      closures: [{ start_date: '2026-07-22', end_date: '2026-07-24', reason: 'Formación' }]
    });
    assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
  });

  it('la versión por defecto es 1 y acepta números en texto', () => {
    assert.equal(snapshot().version, 1);
    assert.equal(snapshot({ version: '7' }).version, 7);
    assert.equal(snapshot({ version: 12 }).version, 12);
  });

  it('sin publishedAt sella la instantánea con el instante actual', () => {
    const snap = snapshot({ publishedAt: null });
    assert.match(snap.publishedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    assert.ok(!Number.isNaN(Date.parse(snap.publishedAt)));
  });
});

describe('buildSnapshot · qué entra y qué no', () => {
  it('solo publica las clases activas y visibles', () => {
    const snap = snapshot({
      classes: [
        makeClass({ id: 'c-activa' }),
        makeClass({ id: 'c-pausada', status: 'inactive' }),
        makeClass({ id: 'c-archivada', status: 'archived' }),
        makeClass({ id: 'c-oculta', visible: false })
      ]
    });
    assert.deepEqual(snap.sessions.map((s) => s.classId), ['c-activa']);
  });

  it('solo publica las prácticas activas, ordenadas por sort_order', () => {
    const snap = snapshot();
    assert.deepEqual(snap.practices.map((p) => p.slug), ['hatha', 'yin']);
  });

  it('las prácticas sin orden definido van al final', () => {
    const snap = snapshot({
      practices: [...PRACTICES, { id: 'p-nidra', slug: 'nidra', name: 'Yoga Nidra', active: true }]
    });
    assert.deepEqual(snap.practices.map((p) => p.slug), ['hatha', 'yin', 'nidra']);
  });

  it('traduce los campos de la práctica a la forma publicada', () => {
    const yin = snapshot().practices.find((p) => p.slug === 'yin');
    assert.deepEqual(yin, {
      slug: 'yin',
      name: 'Yin Yoga',
      intention: 'soltar',
      intensity: 1,
      shortDescription: 'Quietud en el suelo.',
      fullDescription: 'Posturas sostenidas para soltar tejido profundo.',
      level: 'Todos los niveles'
    });
  });

  it('solo publica los cierres que tocan el rango', () => {
    const snap = snapshot({
      closures: [
        { start_date: '2026-07-22', end_date: '2026-07-24', reason: 'Dentro' },
        { start_date: '2026-07-18', end_date: '2026-07-21', reason: 'Solapa por el principio' },
        { start_date: '2026-05-01', end_date: '2026-05-10', reason: 'Muy anterior' },
        { start_date: '2026-12-01', end_date: '2026-12-10', reason: 'Muy posterior' }
      ]
    });
    assert.deepEqual(snap.closures.map((c) => c.reason), ['Solapa por el principio', 'Dentro']);
  });

  it('solo publica los eventos visibles y en estado publicable, ordenados por fecha', () => {
    const snap = snapshot({
      events: [
        makeEvent({ id: 'ev-3', slug: 'tarde', starts_at: '2026-10-01T18:00:00.000Z' }),
        makeEvent({ id: 'ev-1', slug: 'pronto', starts_at: '2026-09-12T19:00:00.000Z' }),
        makeEvent({ id: 'ev-4', slug: 'borrador', status: 'draft' }),
        makeEvent({ id: 'ev-5', slug: 'archivado', status: 'archived' }),
        makeEvent({ id: 'ev-6', slug: 'oculto', visible: false }),
        makeEvent({ id: 'ev-2', slug: 'anulado', status: 'cancelled',
          starts_at: '2026-09-20T19:00:00.000Z' })
      ]
    });
    assert.deepEqual(snap.events.map((e) => e.slug), ['pronto', 'anulado', 'tarde']);
  });

  it('no publica los eventos anteriores al inicio del rango', () => {
    const snap = snapshot({
      events: [
        makeEvent({ slug: 'pasado', starts_at: '2026-07-01T19:00:00.000Z' }),
        makeEvent({ slug: 'futuro', starts_at: '2026-11-01T19:00:00.000Z' })
      ]
    });
    // Los eventos posteriores al final del rango sí se publican: el rango
    // describe las sesiones del horario, no la agenda de eventos.
    assert.deepEqual(snap.events.map((e) => e.slug), ['futuro']);
  });

  it('acepta los eventos en camelCase', () => {
    const snap = snapshot({
      events: [{ slug: 'taller', title: 'Taller', startsAt: '2026-09-12T19:00:00.000Z',
        durationMin: 60, priceCents: 0, bookingUrl: 'https://ananda.example/reserva',
        status: 'published', visible: true }]
    });
    assert.equal(snap.events.length, 1);
    assert.equal(snap.events[0].durationMin, 60);
    assert.equal(snap.events[0].priceCents, 0);
    assert.equal(snap.events[0].bookingUrl, 'https://ananda.example/reserva');
  });

  it('las excepciones y los cierres llegan aplicados a las sesiones', () => {
    const snap = snapshot({
      to: '2026-08-09',
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-30',
          type: 'cancelled', reason: 'Festivo local' }
      ],
      closures: [{ start_date: '2026-08-03', end_date: '2026-08-09', reason: 'Vacaciones' }]
    });
    const porFecha = Object.fromEntries(snap.sessions.map((s) => [s.date, s]));
    assert.equal(porFecha['2026-07-23'].status, 'scheduled');
    assert.equal(porFecha['2026-07-30'].status, 'cancelled');
    assert.equal(porFecha['2026-07-30'].reason, 'Festivo local');
    assert.equal(porFecha['2026-08-06'].status, 'cancelled');
    assert.equal(porFecha['2026-08-06'].reason, 'Vacaciones');
  });

  it('con un rango inválido devuelve una instantánea vacía pero bien formada', () => {
    const snap = buildSnapshot({
      practices: PRACTICES,
      classes: [makeClass()],
      from: 'ayer',
      to: 'mañana',
      publishedAt: PUBLISHED_AT
    });
    assertKeys(snap, SNAPSHOT_KEYS);
    assert.deepEqual(snap.range, { from: null, to: null });
    assert.deepEqual(snap.sessions, []);
  });

  it('sin datos devuelve una instantánea vacía bien formada', () => {
    const snap = buildSnapshot({ from: FROM, to: TO, publishedAt: PUBLISHED_AT });
    assertKeys(snap, SNAPSHOT_KEYS);
    assert.deepEqual(snap.practices, []);
    assert.deepEqual(snap.sessions, []);
    assert.deepEqual(snap.closures, []);
    assert.deepEqual(snap.events, []);
  });

  it('no modifica los datos de entrada', () => {
    const classes = [makeClass()];
    const events = [makeEvent()];
    const closures = [{ start_date: '2026-07-22', end_date: '2026-07-24', reason: 'Formación' }];
    const antes = JSON.stringify({ classes, events, closures });
    buildSnapshot({ practices: PRACTICES, teachers: TEACHERS, classes, events, closures,
      from: FROM, to: TO, publishedAt: PUBLISHED_AT });
    assert.equal(JSON.stringify({ classes, events, closures }), antes);
  });

  it('toda sesión publicada tiene su práctica en la lista de prácticas', () => {
    // Una práctica retirada del catálogo (active=false) puede seguir teniendo
    // clases activas: la instantánea no puede dejar sesiones huérfanas, porque
    // la web pública solo lee la instantánea.
    const snap = snapshot({
      classes: [makeClass({ id: 'c-sonido', practice_id: 'p-retirada' })]
    });
    const publicadas = new Set(snap.practices.map((p) => p.slug));
    const huerfanas = snap.sessions
      .filter((s) => s.practiceSlug && !publicadas.has(s.practiceSlug))
      .map((s) => `${s.id} → ${s.practiceSlug}`);
    assert.deepEqual(huerfanas, []);
  });
});

describe('diffAgainstSnapshot', () => {
  it('sin cambios devuelve hasChanges false y el resumen a cero', () => {
    const publicada = snapshot();
    const actual = snapshot({ version: 2, publishedAt: '2026-07-25T01:00:00.000Z' });
    const diff = diffAgainstSnapshot(actual, publicada);

    assert.equal(diff.hasChanges, false);
    assert.deepEqual(diff.added, []);
    assert.deepEqual(diff.removed, []);
    assert.deepEqual(diff.changed, []);
    assert.deepEqual(diff.summary, { added: 0, removed: 0, changed: 0 });
  });

  it('detecta las sesiones añadidas', () => {
    const publicada = snapshot();
    const actual = snapshot({
      classes: [makeClass(), makeClass({ id: 'c-nueva', weekday: 2, start_time: '10:00' })]
    });
    const diff = diffAgainstSnapshot(actual, publicada);

    assert.equal(diff.hasChanges, true);
    assert.deepEqual(diff.added.map((a) => a.id), ['c-nueva:2026-07-21']);
    assert.equal(diff.added[0].kind, 'session');
    assert.ok(diff.added[0].label.includes('Yin Yoga'));
    assert.deepEqual(diff.removed, []);
    assert.deepEqual(diff.changed, []);
    assert.equal(diff.summary.added, 1);
  });

  it('detecta las sesiones eliminadas', () => {
    const publicada = snapshot();
    const actual = snapshot({ classes: [] });
    const diff = diffAgainstSnapshot(actual, publicada);

    assert.equal(diff.hasChanges, true);
    assert.deepEqual(diff.removed.map((r) => r.id), ['c-yin:2026-07-23']);
    assert.equal(diff.removed[0].kind, 'session');
    assert.deepEqual(diff.added, []);
    assert.equal(diff.summary.removed, 1);
  });

  it('detecta los campos que cambian, con el antes y el después', () => {
    const publicada = snapshot();
    const actual = snapshot({
      classes: [makeClass({ start_time: '19:00', duration_min: 90, teacher_id: 't-lucia' })]
    });
    const diff = diffAgainstSnapshot(actual, publicada);

    assert.equal(diff.hasChanges, true);
    assert.equal(diff.changed.length, 1);
    assert.equal(diff.changed[0].id, 'c-yin:2026-07-23');

    const porCampo = Object.fromEntries(diff.changed[0].fields.map((f) => [f.field, f]));
    assert.deepEqual(Object.keys(porCampo).sort(), ['durationMin', 'startTime', 'teacher']);
    assert.deepEqual(
      { before: porCampo.startTime.before, after: porCampo.startTime.after },
      { before: '18:30', after: '19:00' }
    );
    assert.equal(porCampo.teacher.label, 'profesora');
  });

  it('detecta la cancelación de una sesión como cambio de estado y motivo', () => {
    const publicada = snapshot();
    const actual = snapshot({
      exceptions: [
        { id: 'e-1', recurring_class_id: 'c-yin', exception_date: '2026-07-23',
          type: 'cancelled', reason: 'Festivo local' }
      ]
    });
    const diff = diffAgainstSnapshot(actual, publicada);
    const campos = diff.changed[0].fields.map((f) => f.field);
    assert.ok(campos.includes('status'));
    assert.ok(campos.includes('reason'));
  });

  it('detecta los eventos añadidos y los cambios en un evento', () => {
    const publicada = snapshot({ events: [makeEvent()] });
    const añadido = diffAgainstSnapshot(
      snapshot({ events: [makeEvent(), makeEvent({ slug: 'luna-llena' })] }),
      publicada
    );
    assert.deepEqual(añadido.added.map((a) => a.id), ['luna-llena']);
    assert.equal(añadido.added[0].kind, 'event');

    const cambiado = diffAgainstSnapshot(
      snapshot({ events: [makeEvent({ title: 'Baño de sonido de otoño', price_cents: 2000 })] }),
      publicada
    );
    assert.equal(cambiado.changed.length, 1);
    assert.deepEqual(
      cambiado.changed[0].fields.map((f) => f.field).sort(),
      ['priceCents', 'title']
    );
  });

  it('detecta los cierres añadidos y eliminados', () => {
    // Martes y miércoles: no pisa la sesión del jueves, así el único cambio
    // posible es el del cierre.
    const cierre = { start_date: '2026-07-21', end_date: '2026-07-22', reason: 'Formación' };
    const publicada = snapshot();
    const conCierre = snapshot({ closures: [cierre] });

    const añadido = diffAgainstSnapshot(conCierre, publicada);
    assert.equal(añadido.added.length, 1);
    assert.equal(añadido.added[0].kind, 'closure');
    assert.equal(añadido.added[0].id, '2026-07-21|2026-07-22');
    assert.deepEqual(añadido.changed, [], 'la sesión del jueves no cambia');

    const quitado = diffAgainstSnapshot(publicada, conCierre);
    assert.equal(quitado.removed.length, 1);
    assert.equal(quitado.removed[0].kind, 'closure');
  });

  it('cuenta a la vez añadidos, eliminados y cambiados', () => {
    const publicada = snapshot({ classes: [makeClass(), makeClass({ id: 'c-vieja', weekday: 2 })] });
    const actual = snapshot({
      classes: [makeClass({ start_time: '19:00' }), makeClass({ id: 'c-nueva', weekday: 3 })]
    });
    const diff = diffAgainstSnapshot(actual, publicada);
    assert.deepEqual(diff.summary, { added: 1, removed: 1, changed: 1 });
    assert.equal(diff.hasChanges, true);
  });

  it('tolera instantáneas nulas o incompletas', () => {
    assert.deepEqual(diffAgainstSnapshot(null, undefined).hasChanges, false);
    assert.deepEqual(diffAgainstSnapshot({}, {}).hasChanges, false);
    assert.equal(diffAgainstSnapshot(snapshot(), null).added.length, 1);
    assert.equal(diffAgainstSnapshot(null, snapshot()).removed.length, 1);
  });

  it('no modifica ninguna de las dos instantáneas', () => {
    const publicada = snapshot();
    const actual = snapshot({ classes: [makeClass({ start_time: '19:00' })] });
    const antes = JSON.stringify({ publicada, actual });
    diffAgainstSnapshot(actual, publicada);
    assert.equal(JSON.stringify({ publicada, actual }), antes);
  });

  // Regresión: los cierres se comparaban con una lista plana ['reason'] mientras
  // compareFields espera pares [clave, etiqueta]; de la cadena salía clave "r" y
  // el cambio de motivo nunca se detectaba. Corregido a [['reason', 'motivo']].
  it(
    'detecta el cambio de motivo de un cierre que mantiene las fechas',
    () => {
      // El cierre va de martes a miércoles y la única sesión de la semana es del
      // jueves: así el único cambio posible es el del propio cierre. Si el cierre
      // pisara una sesión, el diff lo detectaría por el motivo de esa sesión y el
      // test pasaría sin comprobar de verdad la comparación de cierres.
      const publicada = snapshot({
        closures: [{ start_date: '2026-07-21', end_date: '2026-07-22', reason: 'Vacaciones' }]
      });
      const actual = snapshot({
        closures: [{ start_date: '2026-07-21', end_date: '2026-07-22', reason: 'Obras en la sala' }]
      });
      const diff = diffAgainstSnapshot(actual, publicada);

      assert.equal(diff.hasChanges, true);
      assert.equal(diff.changed.length, 1);
      assert.equal(diff.changed[0].kind, 'closure');
      assert.deepEqual(
        diff.changed[0].fields.map((f) => f.field),
        ['reason']
      );
    }
  );
});
