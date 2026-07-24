/**
 * Genera `data/horario-publicado.json`, la copia de seguridad que la web pública
 * usa cuando no hay ni red ni caché.
 *
 * Se construye con el MISMO núcleo que usa el panel al publicar, así que el
 * fallback y una publicación real tienen exactamente la misma forma.
 *
 *   node scripts/generar-horario-publicado.mjs [--desde AAAA-MM-DD] [--semanas 12]
 *
 * Los datos de partida son los de demostración (js/data/demo-seed.js): horario,
 * aforos y textos NO validados por la propietaria.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSnapshot } from '../js/shared/schedule-core.js';
import { buildDemoSeed } from '../js/data/demo-seed.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '..');
const DESTINO = resolve(RAIZ, 'data/horario-publicado.json');

/** Lee un argumento con nombre de la línea de órdenes. */
function arg(nombre, porDefecto) {
  const i = process.argv.indexOf(`--${nombre}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : porDefecto;
}

function isoHoy() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Lunes de la semana de una fecha ISO: la rejilla semanal debe salir completa. */
function lunesDe(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d));
  const diaISO = fecha.getUTCDay() === 0 ? 7 : fecha.getUTCDay();
  fecha.setUTCDate(fecha.getUTCDate() - (diaISO - 1));
  return fecha.toISOString().slice(0, 10);
}

function sumaDias(iso, dias) {
  const [a, m, d] = iso.split('-').map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d));
  fecha.setUTCDate(fecha.getUTCDate() + dias);
  return fecha.toISOString().slice(0, 10);
}

const desde = lunesDe(arg('desde', isoHoy()));
const semanas = Number(arg('semanas', '12'));
const hasta = sumaDias(desde, semanas * 7 - 1);

const estado = buildDemoSeed();

// Las clases de demostración nacen «hoy». Para el fallback las retrasamos al inicio
// del rango: si no, la rejilla semanal de la web sale coja los días ya pasados de
// esta semana. No altera los datos del panel, solo esta copia de seguridad.
const clasesDesdeElInicio = estado.classes.map((c) => ({
  ...c,
  start_date: c.start_date && c.start_date < desde ? c.start_date : desde,
}));

const snapshot = buildSnapshot({
  practices: estado.practices,
  teachers: estado.teachers,
  classes: clasesDesdeElInicio,
  exceptions: estado.exceptions ?? [],
  closures: estado.closures ?? [],
  events: estado.events ?? [],
  from: desde,
  to: hasta,
  version: 0,
});

// El aviso va primero para que sea lo primero que se lee al abrir el archivo.
const salida = {
  _aviso: 'Datos de demostración no validados por la propietaria. ' +
    'Este archivo es solo la copia de seguridad que se muestra cuando no hay ' +
    'conexión con el panel. Se regenera con scripts/generar-horario-publicado.mjs.',
  ...snapshot,
};

mkdirSync(dirname(DESTINO), { recursive: true });
writeFileSync(DESTINO, JSON.stringify(salida, null, 2) + '\n', 'utf8');

console.log(`Escrito ${DESTINO}`);
console.log(`  rango:    ${desde} → ${hasta} (${semanas} semanas)`);
console.log(`  prácticas: ${snapshot.practices.length}`);
console.log(`  sesiones:  ${snapshot.sessions.length}`);
console.log(`  eventos:   ${snapshot.events.length}`);
