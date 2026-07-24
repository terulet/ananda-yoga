/**
 * Ananda Yoga · Capa de datos de la web pública
 * ----------------------------------------------
 * Trae el horario que la propietaria ha PUBLICADO desde el panel y lo deja listo
 * para pintar. Nunca lee borradores: solo la versión marcada como vigente
 * (`publication_versions.is_current`).
 *
 * Estrategia en cascada, de más fresco a más resistente:
 *   1. `supabase`  — petición REST directa a PostgREST, con tope de 6 segundos.
 *                    SIN SDK: la web pública no carga ni una dependencia externa.
 *   2. `cache`     — instantánea guardada en este dispositivo, si tiene menos de 24 h.
 *   3. `estatico`  — `data/horario-publicado.json`, la copia versionada del repositorio.
 *   4. `cache` vieja — último recurso: mejor un horario caducado que ninguno, y se avisa.
 *   5. nada        — `snapshot: null`; quien llama decide (index.html se queda con
 *                    su horario de reserva y lo advierte).
 *
 * Toda la cascada cabe en 7,5 segundos: la web no puede quedarse esperando.
 *
 * La `anon key` viaja al navegador por diseño: no da acceso a nada por sí sola,
 * porque las políticas RLS solo dejan leer la versión publicada.
 *
 * Las consultas sobre la instantánea (próxima sesión, semana) se apoyan en
 * `js/shared/schedule-core.js`, el mismo núcleo que usa el panel: así la web y el
 * panel nunca discrepan. Aquí no se ejecuta lógica de recurrencia: el horario
 * llega ya expandido en la instantánea (contrato §2).
 *
 * Módulo ES nativo. Abierto con `file://` no hay red ni JSON accesible: todas las
 * lecturas fallan en silencio y la función devuelve `snapshot: null` sin lanzar.
 *
 * Uso:
 *   import { cargarHorario } from './js/public/schedule-data.js';
 *   const { snapshot, origen, aviso } = await cargarHorario();
 *
 * La instantánea se comparte entre llamadas: trátala como de solo lectura.
 */

import { nextSession, sessionsOfWeek } from '../shared/schedule-core.js';

/* ══════════ Constantes ══════════ */

/**
 * Clave de la caché local. La comparte el panel en modo demostración
 * (`js/data/local-repository.js`): al publicar allí, la web del mismo navegador
 * muestra el horario nuevo sin necesidad de Supabase.
 */
export const CLAVE_CACHE = 'ananda.horario.publicado.v1';

/** Edad máxima de la caché para considerarla al día. */
export const MAX_EDAD_CACHE_MS = 24 * 60 * 60 * 1000;

/** Tope de espera de una petición de red suelta. */
export const TIEMPO_MAXIMO_RED_MS = 6000;

/**
 * Tope de la cascada entera. Si Supabase agota su espera todavía queda margen
 * para pedir el JSON versionado: sin este presupuesto, dos esperas seguidas
 * sumarían doce segundos y la web ya habría seguido con su horario de reserva.
 */
export const TIEMPO_MAXIMO_TOTAL_MS = 7500;

/** Mínimo que se le concede al JSON versionado: es del mismo servidor y es rápido. */
const TIEMPO_MINIMO_ESTATICO_MS = 1500;

/** Fallback versionado, resuelto contra la ruta de este módulo (no de la página). */
export const RUTA_ESTATICA = '../../data/horario-publicado.json';

/** Consulta de la versión vigente. `is_current=eq.true` excluye los borradores. */
const CONSULTA_PUBLICADA =
  'publication_versions?is_current=eq.true&select=snapshot,version,published_at&limit=1';

/** Avisos breves en castellano. `null` cuando el dato viene fresco de la red. */
const AVISOS = Object.freeze({
  demo: 'Vista de demostración: horario publicado desde el panel en este mismo navegador.',
  cache: 'Mostrando el último horario guardado en este dispositivo.',
  cacheVieja: 'Mostrando un horario guardado hace tiempo. Confírmalo con el centro.',
  estatico: 'Mostrando el horario de la última publicación disponible.',
  vacio: 'No se ha podido cargar el horario publicado.'
});

/* ══════════ Utilidades ══════════ */

const dosCifras = (n) => String(n).padStart(2, '0');

/** Fecha de hoy en ISO, según el reloj del visitante. */
function hoyISO(fecha = new Date()) {
  return `${fecha.getFullYear()}-${dosCifras(fecha.getMonth() + 1)}-${dosCifras(fecha.getDate())}`;
}

/**
 * Instante actual como reloj de pared (`YYYY-MM-DDTHH:MM`), que es como el núcleo
 * compara las horas. El centro está en Europe/Madrid y el público es local; si
 * hace falta precisión, pásale el instante a mano a `proximaSesion()`.
 */
function ahoraLocalISO(fecha = new Date()) {
  return `${hoyISO(fecha)}T${dosCifras(fecha.getHours())}:${dosCifras(fecha.getMinutes())}`;
}

/** Sesiones de una instantánea, tolerando datos incompletos. */
function sesionesDe(snapshot) {
  return snapshot && Array.isArray(snapshot.sessions) ? snapshot.sessions : [];
}

/** Prácticas de una instantánea, tolerando datos incompletos. */
function practicasDe(snapshot) {
  return snapshot && Array.isArray(snapshot.practices) ? snapshot.practices : [];
}

/**
 * ¿Sirve esta instantánea para pintar la web?
 * Una respuesta vacía (nada publicado todavía, fila corrupta) no debe dejar el
 * horario en blanco: se rechaza y la cascada sigue con el origen siguiente.
 */
function esSnapshotUtil(valor) {
  return Boolean(valor) &&
    typeof valor === 'object' &&
    Array.isArray(valor.sessions) && valor.sessions.length > 0 &&
    Array.isArray(valor.practices) && valor.practices.length > 0;
}

/** Comparador dentro de un mismo día: hora y, a igualdad, título. */
function porHora(a, b) {
  const horaA = a.startTime || '';
  const horaB = b.startTime || '';
  if (horaA !== horaB) return horaA < horaB ? -1 : 1;
  return String(a.title || '').localeCompare(String(b.title || ''), 'es');
}

/** Normaliza un texto para compararlo sin tildes ni mayúsculas. */
function normaliza(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quita tildes y diacríticos
    .trim()
    .toLowerCase();
}

/* ══════════ 1. Versión publicada en Supabase ══════════ */

/**
 * Detecta una clave `service_role`. Esa clave salta la RLS y jamás debe viajar
 * al navegador: si aparece configurada, esta capa se niega a usarla.
 */
function esClaveDeServicio(clave) {
  try {
    const payload = String(clave).split('.')[1];
    if (!payload || typeof atob !== 'function') return false;
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return Boolean(json) && json.role === 'service_role';
  } catch {
    return false;
  }
}

/**
 * Lee la configuración sin romperse si el archivo falta o tiene un error de
 * sintaxis: la propietaria lo edita a mano, y un fallo ahí no puede dejar la web
 * sin horario. Import dinámico y, ante la duda, `null` (se sigue por la caché).
 *
 * Mismo criterio que `checkSupabaseConfig()` del panel, reescrito aquí para que
 * la web pública no arrastre el código del panel.
 *
 * @returns {Promise<{url: string, anonKey: string}|null>}
 */
async function leeConfiguracion() {
  try {
    const modulo = await import('../config/supabase-config.js');
    const config = modulo.supabaseConfig || modulo.default || {};
    const url = String(config.url || '').trim().replace(/\/+$/, '');
    const anonKey = String(config.anonKey || '').trim();

    if (!url || !anonKey) return null;                    // plantilla sin rellenar
    if (!/^https:\/\//i.test(url) || url.includes('xxxxxxxx')) return null;
    if (anonKey.split('.').length !== 3 || anonKey.length < 60) return null;
    if (esClaveDeServicio(anonKey)) {
      console.warn('[Ananda] La clave configurada parece service_role. Se ignora por seguridad.');
      return null;
    }
    return { url, anonKey };
  } catch {
    return null;
  }
}

/**
 * Pide un JSON con tope de tiempo. Devuelve `null` ante cualquier problema:
 * red caída, CORS, `file://`, respuesta con error, JSON ilegible o espera agotada.
 *
 * @param {string|URL} url
 * @param {RequestInit} [opciones]
 * @param {number} [tiempoMaximo] espera máxima en milisegundos
 * @returns {Promise<unknown|null>}
 */
async function pideJSON(url, opciones = {}, tiempoMaximo = TIEMPO_MAXIMO_RED_MS) {
  if (typeof fetch !== 'function') return null;
  const control = typeof AbortController === 'function' ? new AbortController() : null;
  const reloj = control ? setTimeout(() => control.abort(), tiempoMaximo) : null;
  try {
    const respuesta = await fetch(url, {
      ...opciones,
      signal: control ? control.signal : undefined
    });
    if (!respuesta.ok) return null;
    return await respuesta.json();
  } catch {
    return null;
  } finally {
    if (reloj) clearTimeout(reloj);
  }
}

/**
 * Trae la única fila vigente de `publication_versions` mediante PostgREST.
 * @param {{url: string, anonKey: string}} config
 * @param {number} [tiempoMaximo]
 * @returns {Promise<{snapshot: Object, version: number|null, publishedAt: string|null}|null>}
 */
async function desdeSupabase(config, tiempoMaximo) {
  const filas = await pideJSON(`${config.url}/rest/v1/${CONSULTA_PUBLICADA}`, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${config.anonKey}`,
      Accept: 'application/json'
    }
  }, tiempoMaximo);

  const fila = Array.isArray(filas) ? filas[0] : filas;
  if (!fila || typeof fila !== 'object' || !esSnapshotUtil(fila.snapshot)) return null;

  // La instantánea manda; los metadatos de la fila solo rellenan lo que falte.
  return {
    snapshot: fila.snapshot,
    version: fila.snapshot.version ?? fila.version ?? null,
    publishedAt: fila.snapshot.publishedAt ?? fila.published_at ?? null
  };
}

/* ══════════ 2. Caché del dispositivo ══════════ */

/**
 * Guarda la instantánea recién traída de la red, con marca de tiempo.
 * Misma forma que escribe el panel, para que las dos se lean igual.
 */
function guardaEnCache(publicado) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CLAVE_CACHE, JSON.stringify({
      snapshot: publicado.snapshot,
      version: publicado.version,
      publishedAt: publicado.publishedAt,
      guardadoEn: Date.now(),
      origen: 'supabase'
    }));
  } catch {
    // Navegación privada o almacenamiento lleno: la web funciona igual, sin caché.
  }
}

/**
 * Instantánea guardada en este dispositivo.
 * @returns {{snapshot: Object, guardadoEn: number}|null}
 */
function leeDeCache() {
  let crudo = null;
  try {
    if (typeof localStorage === 'undefined') return null;
    crudo = localStorage.getItem(CLAVE_CACHE);
  } catch {
    return null;
  }
  if (!crudo) return null;

  let entrada = null;
  try {
    entrada = JSON.parse(crudo);
  } catch {
    return null;
  }

  // Se admite tanto la envoltura con marca de tiempo como una instantánea suelta.
  const snapshot = entrada && entrada.snapshot ? entrada.snapshot : entrada;
  if (!esSnapshotUtil(snapshot)) return null;

  const marca = entrada && entrada.guardadoEn != null
    ? Number(entrada.guardadoEn)
    : Date.parse((entrada && entrada.publishedAt) || snapshot.publishedAt || '');

  return {
    snapshot,
    guardadoEn: Number.isFinite(marca) ? marca : 0,
    // Lo escribe el panel en modo demostración: sirve para no advertir de nada
    // cuando lo guardado es, de hecho, lo más reciente que existe.
    origen: entrada && entrada.origen ? entrada.origen : null,
  };
}

/** ¿La entrada guardada sigue estando al día? */
function esCacheReciente(entrada) {
  if (!entrada || !entrada.guardadoEn) return false;
  // Una marca en el futuro (reloj del móvil desajustado) se acepta como reciente.
  return Date.now() - entrada.guardadoEn < MAX_EDAD_CACHE_MS;
}

/* ══════════ 3. Fallback versionado ══════════ */

/**
 * Carga `data/horario-publicado.json`. La ruta se resuelve contra este módulo,
 * así que funciona igual en la raíz del dominio que en un subdirectorio.
 * @param {number} [tiempoMaximo]
 * @returns {Promise<Object|null>}
 */
async function desdeEstatico(tiempoMaximo) {
  let url = RUTA_ESTATICA;
  try {
    url = new URL(RUTA_ESTATICA, import.meta.url).href;
  } catch {
    // navegador sin soporte de URL relativa a módulo: se intenta la ruta tal cual
  }
  const datos = await pideJSON(url, { cache: 'no-cache' }, tiempoMaximo);
  return esSnapshotUtil(datos) ? datos : null;
}

/* ══════════ Carga en cascada ══════════ */

let promesaEnCurso = null;

/**
 * Recorre los orígenes en orden. Ninguna rama lanza: cada fallo baja al siguiente.
 * @returns {Promise<{snapshot: Object|null, origen: string|null, aviso: string|null}>}
 */
async function resuelveHorario() {
  const limite = Date.now() + TIEMPO_MAXIMO_TOTAL_MS;
  const restante = () => limite - Date.now();

  const config = await leeConfiguracion();
  if (config) {
    const publicado = await desdeSupabase(config, Math.min(TIEMPO_MAXIMO_RED_MS, restante()));
    if (publicado) {
      guardaEnCache(publicado);
      return { snapshot: publicado.snapshot, origen: 'supabase', aviso: null };
    }
  }

  const enCache = leeDeCache();
  if (esCacheReciente(enCache)) {
    // El panel en modo demostración publica en esta misma clave. Si la entrada viene
    // de ahí, es lo más reciente que existe: no tiene sentido advertir de nada.
    if (enCache.origen === 'demo') {
      return { snapshot: enCache.snapshot, origen: 'demo', aviso: AVISOS.demo };
    }
    return { snapshot: enCache.snapshot, origen: 'cache', aviso: AVISOS.cache };
  }

  const estatico = await desdeEstatico(
    Math.min(TIEMPO_MAXIMO_RED_MS, Math.max(TIEMPO_MINIMO_ESTATICO_MS, restante()))
  );
  if (estatico) {
    return { snapshot: estatico, origen: 'estatico', aviso: AVISOS.estatico };
  }

  // Caché caducada pero existente: mejor un horario viejo, advertido, que ninguno.
  if (enCache) {
    return { snapshot: enCache.snapshot, origen: 'cache', aviso: AVISOS.cacheVieja };
  }

  return { snapshot: null, origen: null, aviso: AVISOS.vacio };
}

/**
 * Carga el horario publicado.
 *
 * El resultado se memoriza: llamarla varias veces en la misma carga de página no
 * repite la petición. `recargar: true` fuerza una consulta nueva.
 *
 * @param {Object} [opciones]
 * @param {boolean} [opciones.recargar=false] ignora el resultado memorizado
 * @returns {Promise<{snapshot: Object|null, origen: 'supabase'|'cache'|'estatico'|null, aviso: string|null}>}
 *   `origen` solo es `null` cuando no se ha podido cargar ningún horario.
 */
export async function cargarHorario({ recargar = false } = {}) {
  if (!promesaEnCurso || recargar) promesaEnCurso = resuelveHorario();
  try {
    return { ...(await promesaEnCurso) };
  } catch {
    promesaEnCurso = null; // permite reintentar en la siguiente llamada
    return { snapshot: null, origen: null, aviso: AVISOS.vacio };
  }
}

/* ══════════ Consultas sobre la instantánea ══════════ */

/**
 * Primera sesión futura que no esté cancelada.
 * @param {Object} snapshot
 * @param {string} [ahoraISO] instante de referencia; por defecto, el reloj del visitante
 * @returns {Object|null}
 */
export function proximaSesion(snapshot, ahoraISO) {
  return nextSession(sesionesDe(snapshot), ahoraISO || ahoraLocalISO());
}

/**
 * Sesiones de la semana (lunes a domingo) que contiene la fecha indicada.
 * Incluye las canceladas: la web las muestra tachadas, con su motivo.
 * @param {Object} snapshot
 * @param {string} [fechaISO] cualquier día de esa semana; por defecto, hoy
 * @returns {Array<Object>}
 */
export function sesionesDeSemana(snapshot, fechaISO) {
  return sessionsOfWeek(sesionesDe(snapshot), fechaISO || hoyISO());
}

/**
 * Sesiones agrupadas por fecha, en orden de calendario y de hora.
 * Los días sin clase no aparecen.
 *
 * @param {Object} snapshot
 * @param {Object} [rango]
 * @param {string} [rango.from] primera fecha incluida
 * @param {string} [rango.to] última fecha incluida
 * @returns {Map<string, Array<Object>>} fecha ISO → sesiones de ese día
 */
export function sesionesPorDia(snapshot, { from, to } = {}) {
  const porFecha = new Map();
  for (const sesion of sesionesDe(snapshot)) {
    if (!sesion || typeof sesion.date !== 'string') continue;
    if (from && sesion.date < from) continue;
    if (to && sesion.date > to) continue;
    if (!porFecha.has(sesion.date)) porFecha.set(sesion.date, []);
    porFecha.get(sesion.date).push(sesion);
  }

  // Se reconstruye ordenado: un Map recorre en orden de inserción.
  const ordenado = new Map();
  for (const fecha of [...porFecha.keys()].sort()) {
    ordenado.set(fecha, porFecha.get(fecha).sort(porHora));
  }
  return ordenado;
}

/**
 * Ficha de una práctica del catálogo publicado.
 * @param {Object} snapshot
 * @param {string} slug
 * @returns {Object|null}
 */
export function practicaPorSlug(snapshot, slug) {
  if (!slug) return null;
  const buscado = String(slug).trim();
  return practicasDe(snapshot).find((practica) => practica && practica.slug === buscado) || null;
}

/**
 * Sesiones de las prácticas de una intención («activar», «soltar»…), ordenadas.
 * Alimenta el recomendador de la portada, así que por defecto deja fuera las
 * sesiones canceladas: no tiene sentido recomendar una clase que no se dará.
 *
 * @param {Object} snapshot
 * @param {string} intencion
 * @param {Object} [opciones]
 * @param {boolean} [opciones.incluirCanceladas=false]
 * @returns {Array<Object>}
 */
export function sesionesPorIntencion(snapshot, intencion, { incluirCanceladas = false } = {}) {
  const buscada = normaliza(intencion);
  if (!buscada) return [];

  const slugs = new Set(
    practicasDe(snapshot)
      .filter((practica) => practica && normaliza(practica.intention) === buscada)
      .map((practica) => practica.slug)
  );
  if (slugs.size === 0) return [];

  return sesionesDe(snapshot)
    .filter((sesion) => sesion && slugs.has(sesion.practiceSlug))
    .filter((sesion) => incluirCanceladas || sesion.status !== 'cancelled')
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : porHora(a, b)));
}
