/**
 * Ananda Yoga · Capa de datos de la web pública
 * ----------------------------------------------
 * Trae el horario que la propietaria ha PUBLICADO desde el panel. Nunca lee
 * borradores: solo la versión marcada como vigente.
 *
 * Estrategia en cascada, de más fresco a más resistente:
 *   1. Supabase, si hay configuración. Petición REST directa, sin SDK: la web
 *      pública no carga ni una dependencia externa.
 *   2. Caché del navegador, si tiene menos de 24 horas.
 *   3. `data/horario-publicado.json`, la copia versionada en el repositorio.
 *   4. Nada: quien llama decide (index.html se queda con su horario de reserva).
 *
 * Módulo ES nativo. Funciona también abierto con file://, degradando al fallback.
 */

const CLAVE_CACHE = 'ananda.horario.publicado.v1';
const CACHE_MAX_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 6000;
const RUTA_FALLBACK = new URL('../../data/horario-publicado.json', import.meta.url).href;

/* ══════════ Configuración ══════════ */

/** Lee la configuración de Supabase sin romperse si el archivo no existe. */
async function leerConfig() {
  try {
    const mod = await import('../config/supabase-config.js');
    const cfg = mod.supabaseConfig || mod.default || {};
    const url = String(cfg.url || '').trim().replace(/\/+$/, '');
    const anonKey = String(cfg.anonKey || '').trim();
    if (!url || !anonKey) return null;
    if (!/^https?:\/\//i.test(url)) return null;
    // Una clave de servicio jamás debe estar aquí; si aparece, se ignora.
    if (esClaveDeServicio(anonKey)) {
      console.warn('[Ananda] La clave configurada parece service_role. Se ignora por seguridad.');
      return null;
    }
    return { url, anonKey };
  } catch {
    return null;
  }
}

/** Detecta una clave `service_role` mirando el payload del JWT. */
function esClaveDeServicio(clave) {
  try {
    const [, payload] = clave.split('.');
    if (!payload) return false;
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return json && json.role === 'service_role';
  } catch {
    return false;
  }
}

/* ══════════ Caché ══════════ */

function leerCache() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const crudo = localStorage.getItem(CLAVE_CACHE);
    if (!crudo) return null;
    const dato = JSON.parse(crudo);
    if (!dato || !dato.snapshot) return null;
    return dato;
  } catch {
    return null;
  }
}

function guardaCache(snapshot) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CLAVE_CACHE, JSON.stringify({
      snapshot,
      version: snapshot.version ?? null,
      publishedAt: snapshot.publishedAt ?? null,
      guardadoEn: Date.now(),
      origen: 'supabase',
    }));
  } catch {
    // almacenamiento lleno o navegación privada: no es motivo para fallar
  }
}

/* ══════════ Orígenes ══════════ */

/** Pide a PostgREST la única fila con `is_current = true`. */
async function desdeSupabase(cfg) {
  const url = `${cfg.url}/rest/v1/publication_versions` +
    '?is_current=eq.true&select=snapshot,version,published_at&limit=1';
  const ctrl = new AbortController();
  const reloj = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${cfg.anonKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const filas = await res.json();
    const fila = Array.isArray(filas) ? filas[0] : null;
    if (!fila || !fila.snapshot) return null;
    const snapshot = fila.snapshot;
    // La instantánea manda, pero completamos metadatos si vinieran vacíos.
    if (snapshot.version == null && fila.version != null) snapshot.version = fila.version;
    if (!snapshot.publishedAt && fila.published_at) snapshot.publishedAt = fila.published_at;
    return snapshot;
  } catch {
    return null;
  } finally {
    clearTimeout(reloj);
  }
}

/** Copia versionada en el repositorio. */
async function desdeEstatico() {
  try {
    const res = await fetch(RUTA_FALLBACK, { cache: 'no-cache' });
    if (!res.ok) return null;
    const snapshot = await res.json();
    return snapshot && Array.isArray(snapshot.sessions) ? snapshot : null;
  } catch {
    return null;
  }
}

/* ══════════ Entrada principal ══════════ */

/**
 * Carga el horario publicado.
 * @returns {Promise<{snapshot: object|null, origen: string, aviso: string|null}>}
 *          origen ∈ 'supabase' | 'cache' | 'estatico' | 'ninguno'
 */
export async function cargarHorario() {
  const cfg = await leerConfig();

  if (cfg) {
    const snapshot = await desdeSupabase(cfg);
    if (snapshot) {
      guardaCache(snapshot);
      return { snapshot, origen: 'supabase', aviso: null };
    }
  }

  const cache = leerCache();
  if (cache && Date.now() - (cache.guardadoEn || 0) < CACHE_MAX_MS) {
    return {
      snapshot: cache.snapshot,
      origen: 'cache',
      aviso: 'Mostrando el último horario guardado en este dispositivo.',
    };
  }

  const estatico = await desdeEstatico();
  if (estatico) {
    return {
      snapshot: estatico,
      origen: 'estatico',
      aviso: 'Mostrando el horario de la última publicación disponible.',
    };
  }

  // Caché caducada pero existente: mejor un horario viejo que ninguno.
  if (cache) {
    return {
      snapshot: cache.snapshot,
      origen: 'cache',
      aviso: 'Mostrando un horario guardado hace tiempo. Confírmalo con el centro.',
    };
  }

  return { snapshot: null, origen: 'ninguno', aviso: null };
}

/* ══════════ Ayudas sobre la instantánea ══════════ */

const aFecha = (s) => {
  const [a, m, d] = String(s.date).split('-').map(Number);
  const [hh, mm] = String(s.startTime || '00:00').split(':').map(Number);
  return new Date(a, m - 1, d, hh, mm, 0, 0);
};

/** Primera sesión futura que no esté cancelada. */
export function proximaSesion(snapshot, ahoraISO) {
  if (!snapshot || !Array.isArray(snapshot.sessions)) return null;
  const ahora = ahoraISO ? new Date(ahoraISO) : new Date();
  return snapshot.sessions
    .filter((s) => s.status !== 'cancelled' && aFecha(s) > ahora)
    .sort((a, b) => aFecha(a) - aFecha(b))[0] || null;
}

/** Sesiones de la semana que empieza en `lunesISO` (7 días). */
export function sesionesDeSemana(snapshot, lunesISO) {
  if (!snapshot || !Array.isArray(snapshot.sessions)) return [];
  const [a, m, d] = lunesISO.split('-').map(Number);
  const fin = new Date(a, m - 1, d + 6);
  const finISO = `${fin.getFullYear()}-${String(fin.getMonth() + 1).padStart(2, '0')}-${String(fin.getDate()).padStart(2, '0')}`;
  return snapshot.sessions.filter((s) => s.date >= lunesISO && s.date <= finISO);
}

/** Sesiones agrupadas por fecha. */
export function sesionesPorDia(snapshot) {
  const mapa = new Map();
  if (!snapshot || !Array.isArray(snapshot.sessions)) return mapa;
  for (const s of snapshot.sessions) {
    if (!mapa.has(s.date)) mapa.set(s.date, []);
    mapa.get(s.date).push(s);
  }
  return mapa;
}

/** Ficha de una práctica por su slug. */
export function practicaPorSlug(snapshot, slug) {
  if (!snapshot || !Array.isArray(snapshot.practices)) return null;
  return snapshot.practices.find((p) => p.slug === slug) || null;
}

/** Sesiones cuyas prácticas responden a una intención («soltar», «calmar»…). */
export function sesionesPorIntencion(snapshot, intencion) {
  if (!snapshot || !Array.isArray(snapshot.sessions)) return [];
  const slugs = new Set((snapshot.practices || [])
    .filter((p) => p.intention === intencion)
    .map((p) => p.slug));
  return snapshot.sessions.filter((s) => slugs.has(s.practiceSlug));
}
