/**
 * Validación · datos de una clase recurrente y de un evento antes de guardarlos,
 * más el vocabulario compartido en constants.js.
 *
 * Ejecutar:  node --test
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { validateClass, validateEvent } from '../js/shared/schedule-core.js';
import {
  CLASS_STATUS_VALUES,
  EVENT_STATUS_VALUES,
  EXCEPTION_TYPE_VALUES,
  INTENSITY_MAX,
  INTENSITY_MIN,
  INTENTIONS,
  MAX_DURATION_MIN,
  MAX_EVENT_TITLE_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_DURATION_MIN,
  ROLE_VALUES,
  SESSION_STATUS_VALUES,
  WEEKDAY_MAX,
  WEEKDAY_MIN,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT_NAMES
} from '../js/shared/constants.js';

/* ------------------------------------------------------------------ *
 * Datos de demostración. No validados por la propietaria del centro.
 * ------------------------------------------------------------------ */

/** Clase mínima correcta; cada llamada devuelve un objeto nuevo. */
function validClass(overrides = {}) {
  return {
    practice_id: 'p-yin',
    weekday: 4,
    start_time: '18:30',
    duration_min: 75,
    intensity: 1,
    start_date: '2026-09-01',
    ...overrides
  };
}

/** Evento mínimo correcto. */
function validEvent(overrides = {}) {
  return {
    title: 'Baño de sonido',
    slug: 'bano-de-sonido',
    starts_at: '2026-09-12T19:00',
    duration_min: 90,
    ...overrides
  };
}

/** Claves de error de una validación. */
function errorKeys(result) {
  return Object.keys(result.errors).sort();
}

describe('validateClass · campos obligatorios', () => {
  it('una clase mínima correcta pasa la validación', () => {
    const resultado = validateClass(validClass());
    assert.deepEqual(resultado, { ok: true, errors: {} });
  });

  it('sin datos reclama todos los campos obligatorios', () => {
    const resultado = validateClass({});
    assert.equal(resultado.ok, false);
    assert.deepEqual(errorKeys(resultado), [
      'duration_min', 'intensity', 'practice_id', 'start_date', 'start_time', 'weekday'
    ]);
    assert.ok(Object.values(resultado.errors).every((mensaje) => typeof mensaje === 'string'));
  });

  it('una entrada que no es un objeto no rompe la validación', () => {
    for (const entrada of [null, undefined, 'texto', 42]) {
      const resultado = validateClass(entrada);
      assert.equal(resultado.ok, false);
      assert.ok(resultado.errors.practice_id);
    }
  });

  it('acepta los campos en camelCase', () => {
    const resultado = validateClass({
      practiceId: 'p-yin',
      weekday: 4,
      startTime: '18:30',
      durationMin: 75,
      intensity: 1,
      startDate: '2026-09-01',
      endDate: '2026-12-31'
    });
    assert.deepEqual(resultado, { ok: true, errors: {} });
  });

  it('no modifica los datos que recibe', () => {
    const datos = validClass({ capacity: 12, spots_available: 3 });
    const antes = JSON.stringify(datos);
    validateClass(datos);
    assert.equal(JSON.stringify(datos), antes);
  });
});

describe('validateClass · rangos y coherencia', () => {
  it('el día de la semana va de 1 (lunes) a 7 (domingo)', () => {
    assert.equal(validateClass(validClass({ weekday: WEEKDAY_MIN })).ok, true);
    assert.equal(validateClass(validClass({ weekday: WEEKDAY_MAX })).ok, true);
    assert.ok(validateClass(validClass({ weekday: 0 })).errors.weekday);
    assert.ok(validateClass(validClass({ weekday: 8 })).errors.weekday);
    assert.ok(validateClass(validClass({ weekday: -1 })).errors.weekday);
    assert.ok(validateClass(validClass({ weekday: 'jueves' })).errors.weekday);
  });

  it('la duración tiene que ser mayor que cero y estar dentro de los límites', () => {
    assert.ok(validateClass(validClass({ duration_min: 0 })).errors.duration_min);
    assert.ok(validateClass(validClass({ duration_min: -30 })).errors.duration_min);
    assert.ok(validateClass(validClass({ duration_min: MIN_DURATION_MIN - 1 })).errors.duration_min);
    assert.ok(validateClass(validClass({ duration_min: MAX_DURATION_MIN + 1 })).errors.duration_min);
    assert.equal(validateClass(validClass({ duration_min: MIN_DURATION_MIN })).ok, true);
    assert.equal(validateClass(validClass({ duration_min: MAX_DURATION_MIN })).ok, true);
    assert.equal(validateClass(validClass({ duration_min: '75' })).ok, true, 'acepta números en texto');
  });

  it('la intensidad va de 1 a 3', () => {
    for (let valor = INTENSITY_MIN; valor <= INTENSITY_MAX; valor += 1) {
      assert.equal(validateClass(validClass({ intensity: valor })).ok, true, `intensidad ${valor}`);
    }
    assert.ok(validateClass(validClass({ intensity: 0 })).errors.intensity);
    assert.ok(validateClass(validClass({ intensity: 4 })).errors.intensity);
    assert.ok(validateClass(validClass({ intensity: 'suave' })).errors.intensity);
  });

  it('la hora se escribe como HH:MM', () => {
    assert.equal(validateClass(validClass({ start_time: '09:00' })).ok, true);
    assert.equal(validateClass(validClass({ start_time: '9:00' })).ok, true);
    assert.equal(validateClass(validClass({ start_time: '18:30:00' })).ok, true);
    assert.ok(validateClass(validClass({ start_time: '25:00' })).errors.start_time);
    assert.ok(validateClass(validClass({ start_time: '18:60' })).errors.start_time);
    assert.ok(validateClass(validClass({ start_time: 'por la tarde' })).errors.start_time);
    assert.ok(validateClass(validClass({ start_time: '' })).errors.start_time);
  });

  it('la fecha de inicio tiene que existir en el calendario', () => {
    assert.ok(validateClass(validClass({ start_date: '2026-02-30' })).errors.start_date);
    assert.ok(validateClass(validClass({ start_date: '2026-13-01' })).errors.start_date);
    assert.ok(validateClass(validClass({ start_date: '01/09/2026' })).errors.start_date);
    assert.equal(validateClass(validClass({ start_date: '2024-02-29' })).ok, true, 'año bisiesto');
  });

  it('la fecha de fin no puede ser anterior a la de inicio', () => {
    const resultado = validateClass(validClass({ start_date: '2026-09-01', end_date: '2026-08-31' }));
    assert.equal(resultado.ok, false);
    assert.ok(resultado.errors.end_date);
  });

  it('la fecha de fin puede coincidir con la de inicio o faltar', () => {
    assert.equal(validateClass(validClass({ end_date: '2026-09-01' })).ok, true);
    assert.equal(validateClass(validClass({ end_date: null })).ok, true, 'serie indefinida');
    assert.equal(validateClass(validClass({ end_date: '' })).ok, true);
  });

  it('una fecha de fin mal escrita se avisa aparte', () => {
    assert.ok(validateClass(validClass({ end_date: '2026-02-30' })).errors.end_date);
  });

  it('el aforo y las plazas libres son enteros de cero o más', () => {
    assert.equal(validateClass(validClass({ capacity: 0 })).ok, true);
    assert.equal(validateClass(validClass({ capacity: 12, spots_available: 12 })).ok, true);
    assert.equal(validateClass(validClass({ capacity: 12, spots_available: 0 })).ok, true);
    assert.ok(validateClass(validClass({ capacity: -1 })).errors.capacity);
    assert.ok(validateClass(validClass({ spots_available: -1 })).errors.spots_available);
  });

  it('las plazas libres no pueden superar el aforo', () => {
    const resultado = validateClass(validClass({ capacity: 10, spots_available: 12 }));
    assert.equal(resultado.ok, false);
    assert.ok(resultado.errors.spots_available);
  });

  it('el estado solo admite los valores del contrato', () => {
    for (const estado of CLASS_STATUS_VALUES) {
      assert.equal(validateClass(validClass({ status: estado })).ok, true, estado);
    }
    assert.ok(validateClass(validClass({ status: 'publicada' })).errors.status);
  });

  it('el título y las notas tienen un tope de longitud', () => {
    assert.equal(validateClass(validClass({ title: 'a'.repeat(MAX_TITLE_LENGTH) })).ok, true);
    assert.ok(validateClass(validClass({ title: 'a'.repeat(MAX_TITLE_LENGTH + 1) })).errors.title);
    assert.ok(validateClass(validClass({ notes: 'a'.repeat(5000) })).errors.notes);
  });
});

describe('validateEvent', () => {
  it('un evento mínimo correcto pasa la validación', () => {
    assert.deepEqual(validateEvent(validEvent()), { ok: true, errors: {} });
  });

  it('sin datos reclama título, dirección web, fecha y duración', () => {
    const resultado = validateEvent({});
    assert.equal(resultado.ok, false);
    assert.deepEqual(errorKeys(resultado), ['duration_min', 'slug', 'starts_at', 'title']);
  });

  it('la dirección web solo admite minúsculas, números y guiones', () => {
    assert.equal(validateEvent(validEvent({ slug: 'luna-llena-2026' })).ok, true);
    assert.ok(validateEvent(validEvent({ slug: 'Baño de Sonido' })).errors.slug);
    assert.ok(validateEvent(validEvent({ slug: 'bano_de_sonido' })).errors.slug);
    assert.ok(validateEvent(validEvent({ slug: '-mal-' })).errors.slug);
    assert.ok(validateEvent(validEvent({ slug: '   ' })).errors.slug);
  });

  it('la fecha y la hora tienen que ser una marca temporal completa', () => {
    assert.equal(validateEvent(validEvent({ starts_at: '2026-09-12T19:00:00.000Z' })).ok, true);
    assert.equal(validateEvent(validEvent({ starts_at: '2026-09-12 19:00' })).ok, true);
    assert.ok(validateEvent(validEvent({ starts_at: '2026-09-12' })).errors.starts_at, 'falta la hora');
    assert.ok(validateEvent(validEvent({ starts_at: '2026-02-30T19:00' })).errors.starts_at);
    assert.ok(validateEvent(validEvent({ starts_at: '12/09/2026 19:00' })).errors.starts_at);
  });

  it('la duración tiene que ser mayor que cero y no pasarse del máximo', () => {
    assert.ok(validateEvent(validEvent({ duration_min: 0 })).errors.duration_min);
    assert.ok(validateEvent(validEvent({ duration_min: -10 })).errors.duration_min);
    assert.ok(validateEvent(validEvent({ duration_min: MAX_DURATION_MIN + 1 })).errors.duration_min);
    assert.equal(validateEvent(validEvent({ duration_min: MAX_DURATION_MIN })).ok, true);
  });

  it('el aforo y el precio son enteros de cero o más', () => {
    assert.equal(validateEvent(validEvent({ capacity: 0, price_cents: 0 })).ok, true);
    assert.equal(validateEvent(validEvent({ price_cents: 1800 })).ok, true);
    assert.ok(validateEvent(validEvent({ capacity: -3 })).errors.capacity);
    assert.ok(validateEvent(validEvent({ price_cents: -100 })).errors.price_cents);
    assert.ok(validateEvent(validEvent({ price_cents: 'gratis' })).errors.price_cents);
  });

  it('los enlaces de reserva tienen que empezar por http o https', () => {
    assert.equal(validateEvent(validEvent({ booking_url: 'https://ananda.example/reserva' })).ok, true);
    assert.ok(validateEvent(validEvent({ booking_url: 'ananda.example/reserva' })).errors.booking_url);
    assert.equal(validateEvent(validEvent({ booking_url: '' })).ok, true, 'el enlace es opcional');
  });

  it('la imagen admite un enlace absoluto o una ruta del propio sitio', () => {
    assert.equal(validateEvent(validEvent({ image_url: '/ananda-assets/evento.webp' })).ok, true);
    assert.equal(validateEvent(validEvent({ image_url: './ananda-assets/evento.webp' })).ok, true);
    assert.equal(validateEvent(validEvent({ image_url: 'https://ananda.example/e.webp' })).ok, true);
    assert.ok(validateEvent(validEvent({ image_url: 'evento.webp' })).errors.image_url);
  });

  it('el estado solo admite los valores del contrato', () => {
    for (const estado of EVENT_STATUS_VALUES) {
      assert.equal(validateEvent(validEvent({ status: estado })).ok, true, estado);
    }
    assert.ok(validateEvent(validEvent({ status: 'en-venta' })).errors.status);
  });

  it('el título tiene un tope de longitud', () => {
    assert.equal(validateEvent(validEvent({ title: 'a'.repeat(MAX_EVENT_TITLE_LENGTH) })).ok, true);
    assert.ok(validateEvent(validEvent({ title: 'a'.repeat(MAX_EVENT_TITLE_LENGTH + 1) })).errors.title);
  });

  it('el resumen y la descripción tienen tope de longitud', () => {
    assert.ok(validateEvent(validEvent({ summary: 'a'.repeat(500) })).errors.summary);
    assert.ok(validateEvent(validEvent({ description: 'a'.repeat(5000) })).errors.description);
  });

  it('acepta los campos en camelCase', () => {
    const resultado = validateEvent({
      title: 'Taller de respiración',
      slug: 'taller-de-respiracion',
      startsAt: '2026-10-04T11:00',
      durationMin: 120,
      priceCents: 2500,
      bookingUrl: 'https://ananda.example/taller',
      imageUrl: '/ananda-assets/taller.webp'
    });
    assert.deepEqual(resultado, { ok: true, errors: {} });
  });

  it('no modifica los datos que recibe', () => {
    const datos = validEvent({ capacity: 20 });
    const antes = JSON.stringify(datos);
    validateEvent(datos);
    assert.equal(JSON.stringify(datos), antes);
  });
});

describe('Vocabulario compartido (constants.js)', () => {
  it('los días van de 1 (lunes) a 7 (domingo) y están en castellano', () => {
    assert.equal(WEEKDAY_MIN, 1);
    assert.equal(WEEKDAY_MAX, 7);
    assert.deepEqual(Object.keys(WEEKDAY_NAMES), ['1', '2', '3', '4', '5', '6', '7']);
    assert.equal(WEEKDAY_NAMES[1], 'lunes');
    assert.equal(WEEKDAY_NAMES[7], 'domingo');
    assert.equal(WEEKDAY_SHORT_NAMES[3], 'mié');
  });

  it('las intenciones son las cinco del contrato', () => {
    assert.deepEqual(INTENTIONS, ['activar', 'equilibrar', 'cuidar', 'soltar', 'calmar']);
  });

  it('los estados y tipos coinciden con el contrato de datos', () => {
    assert.deepEqual(CLASS_STATUS_VALUES, ['active', 'inactive', 'archived']);
    assert.deepEqual(EXCEPTION_TYPE_VALUES, ['cancelled', 'moved', 'modified', 'extra']);
    assert.deepEqual(SESSION_STATUS_VALUES, ['scheduled', 'cancelled', 'moved', 'full', 'waitlist']);
    assert.deepEqual(EVENT_STATUS_VALUES, ['draft', 'published', 'cancelled', 'archived']);
    assert.deepEqual(ROLE_VALUES, ['owner', 'editor', 'viewer']);
  });

  it('los límites de intensidad y duración son coherentes', () => {
    assert.equal(INTENSITY_MIN, 1);
    assert.equal(INTENSITY_MAX, 3);
    assert.ok(MIN_DURATION_MIN > 0);
    assert.ok(MAX_DURATION_MIN > MIN_DURATION_MIN);
  });
});
