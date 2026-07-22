/**
 * Ananda Yoga · Capa de datos
 * ----------------------------
 * Interfaz única del repositorio (contrato §4) y selector automático entre las
 * dos implementaciones:
 *
 *   · SupabaseScheduleRepository — producción, PostgREST + RLS.
 *   · LocalScheduleRepository    — demostración, localStorage.
 *
 * Uso:
 *   import { getRepository } from '../../js/data/repository.js'
 *   const repo = await getRepository()
 *   repo.modo   // 'supabase' | 'local'
 *   repo.aviso  // texto en castellano que el panel muestra si no es producción
 *
 * Todos los métodos son asíncronos y lanzan `Error` con mensaje en castellano.
 */

import { supabaseConfig } from '../config/supabase-config.js';

/** CDN del SDK. Solo se carga en /admin/ y solo si hay credenciales válidas. */
export const SUPABASE_SDK_URL = 'https://esm.sh/@supabase/supabase-js@2';

/** Nombres de entidad usados en `audit_log.entity`. */
export const ENTITIES = Object.freeze({
  practice: 'practice',
  teacher: 'teacher',
  class: 'recurring_class',
  exception: 'schedule_exception',
  closure: 'closure',
  event: 'event',
  publication: 'publication_version',
});

/* ══════════ Utilidades compartidas por las dos implementaciones ══════════ */

/** UUID v4. `crypto.randomUUID` no existe en Safari iOS < 15.4: hay respaldo. */
export function newId() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((n) => n.toString(16).padStart(2, '0'));
  return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`;
}

/** Marca temporal ISO con zona (UTC) para columnas `timestamptz`. */
export function nowISO() {
  return new Date().toISOString();
}

/** Copia profunda defensiva: el panel nunca debe mutar el almacén interno. */
export function clone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      /* objetos no clonables: se cae al respaldo JSON */
    }
  }
  return JSON.parse(JSON.stringify(value));
}

/* ══════════ Validación de la configuración ══════════ */

function decodeJwtPayload(token) {
  try {
    const part = String(token).split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const json = decodeURIComponent(
      [...raw].map((ch) => '%' + ch.charCodeAt(0).toString(16).padStart(2, '0')).join(''),
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Comprueba que la configuración sirve para conectar con Supabase.
 * @returns {{ok: boolean, motivo: string|null}}
 */
export function checkSupabaseConfig(config = supabaseConfig) {
  const url = typeof config?.url === 'string' ? config.url.trim() : '';
  const anonKey = typeof config?.anonKey === 'string' ? config.anonKey.trim() : '';

  if (!url || !anonKey) return { ok: false, motivo: 'Sin credenciales configuradas.' };

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, motivo: 'La URL del proyecto no es una dirección válida.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, motivo: 'La URL del proyecto debe empezar por https://' };
  }
  if (url.includes('xxxxxxxx')) {
    return { ok: false, motivo: 'La URL sigue siendo la del archivo de ejemplo.' };
  }

  if (anonKey.split('.').length !== 3 || anonKey.length < 60) {
    return { ok: false, motivo: 'La clave anon no tiene el formato esperado.' };
  }
  const payload = decodeJwtPayload(anonKey);
  if (payload?.role === 'service_role') {
    // Salvaguarda: esa clave salta la RLS y jamás debe estar en el navegador.
    return { ok: false, motivo: 'La clave configurada es service_role: no puede usarse en el navegador.' };
  }

  return { ok: true, motivo: null };
}

/** Atajo booleano. */
export function isSupabaseConfigured(config = supabaseConfig) {
  return checkSupabaseConfig(config).ok;
}

/* ══════════ Cliente de Supabase (único para todo el panel) ══════════ */

let clientPromise = null;

/**
 * Devuelve el cliente `supabase-js` compartido, o `null` si no hay credenciales.
 * Se comparte para que auth y datos usen la misma sesión y una sola instancia.
 * @returns {Promise<object|null>}
 */
export async function getSupabaseClient() {
  if (!checkSupabaseConfig().ok) return null;
  if (!clientPromise) {
    clientPromise = (async () => {
      const sdk = await import(/* @vite-ignore */ SUPABASE_SDK_URL);
      const createClient = sdk.createClient || sdk.default?.createClient;
      if (typeof createClient !== 'function') {
        throw new Error('El SDK de Supabase se ha cargado pero no expone createClient.');
      }
      return createClient(supabaseConfig.url.trim(), supabaseConfig.anonKey.trim(), {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storageKey: 'ananda.auth',
        },
        global: { headers: { 'x-client-info': 'ananda-admin' } },
      });
    })().catch((error) => {
      clientPromise = null; // permite reintentar en la siguiente llamada
      throw error;
    });
  }
  return clientPromise;
}

/* ══════════ Interfaz (contrato §4) ══════════ */

/**
 * Clase base. Define la superficie completa del repositorio; cada método lanza
 * hasta que una implementación lo sobrescribe.
 */
export class ScheduleRepository {
  constructor() {
    /** @type {'supabase'|'local'} */
    this.modo = 'local';
    /** @type {string|null} Aviso en castellano para mostrar en el panel. */
    this.aviso = null;
  }

  /** @protected */
  _noImplementado(metodo) {
    return Promise.reject(new Error(`El repositorio no implementa «${metodo}».`));
  }

  /* Lecturas */
  listPractices() { return this._noImplementado('listPractices'); }
  listTeachers() { return this._noImplementado('listTeachers'); }
  listClasses() { return this._noImplementado('listClasses'); }
  listExceptions() { return this._noImplementado('listExceptions'); }
  listClosures() { return this._noImplementado('listClosures'); }
  listEvents() { return this._noImplementado('listEvents'); }

  /* Clases recurrentes */
  createClass(_input) { return this._noImplementado('createClass'); }
  updateClass(_id, _patch) { return this._noImplementado('updateClass'); }
  deleteClass(_id) { return this._noImplementado('deleteClass'); }
  duplicateClass(_id) { return this._noImplementado('duplicateClass'); }
  setClassStatus(_id, _status) { return this._noImplementado('setClassStatus'); }

  /* Excepciones y cierres */
  createException(_input) { return this._noImplementado('createException'); }
  deleteException(_id) { return this._noImplementado('deleteException'); }
  createClosure(_input) { return this._noImplementado('createClosure'); }
  deleteClosure(_id) { return this._noImplementado('deleteClosure'); }

  /* Eventos */
  createEvent(_input) { return this._noImplementado('createEvent'); }
  updateEvent(_id, _patch) { return this._noImplementado('updateEvent'); }
  deleteEvent(_id) { return this._noImplementado('deleteEvent'); }

  /* Publicación */
  publish(_opciones) { return this._noImplementado('publish'); }
  listPublications() { return this._noImplementado('listPublications'); }
  rollback(_versionId) { return this._noImplementado('rollback'); }
  currentSnapshot() { return this._noImplementado('currentSnapshot'); }

  /* Auditoría */
  logAudit(_entry) { return this._noImplementado('logAudit'); }
  listAudit(_limit) { return this._noImplementado('listAudit'); }

  /* Extras comunes (fuera del contrato mínimo, mismos en las dos implementaciones) */

  /** Publicación concreta con su `snapshot` completo. `listPublications()` solo devuelve metadatos. */
  getPublication(_versionId) { return this._noImplementado('getPublication'); }

  /** Usuario en sesión: `{ id, email, full_name, role }` o `null` en modo local. */
  currentUser() { return this._noImplementado('currentUser'); }
}

/* ══════════ Selector automático ══════════ */

let repoPromise = null;

/**
 * Devuelve el repositorio adecuado (singleton).
 * Con credenciales válidas intenta Supabase; si el SDK no carga o la
 * configuración no sirve, cae a local con un aviso. Nunca lanza por esto.
 *
 * @param {{forzarLocal?: boolean}} [opciones]
 * @returns {Promise<ScheduleRepository>}
 */
export async function getRepository(opciones = {}) {
  if (opciones.forzarLocal) return crearLocal('Modo demostración forzado: los cambios solo se guardan en este navegador.');
  if (!repoPromise) repoPromise = seleccionarRepositorio();
  return repoPromise;
}

/** Olvida el repositorio y el cliente cacheados (útil en tests y al reconfigurar). */
export function resetRepository() {
  repoPromise = null;
  clientPromise = null;
}

async function seleccionarRepositorio() {
  const config = checkSupabaseConfig();

  if (!config.ok) {
    return crearLocal(
      'Modo demostración: sin conexión con Supabase, los datos son de ejemplo y se guardan solo en este navegador. ' +
        `(${config.motivo})`,
    );
  }

  try {
    const client = await getSupabaseClient();
    const { SupabaseScheduleRepository } = await import('./supabase-repository.js');
    return new SupabaseScheduleRepository(client);
  } catch (error) {
    console.warn('[ananda] No se ha podido iniciar Supabase, se usa el modo demostración.', error);
    return crearLocal(
      'No se ha podido cargar la conexión con Supabase (revisa la red o la configuración). ' +
        'El panel funciona en modo demostración y los cambios no se publicarán.',
    );
  }
}

async function crearLocal(aviso) {
  const { LocalScheduleRepository } = await import('./local-repository.js');
  const repo = new LocalScheduleRepository();
  await repo.init();
  repo.aviso = [aviso, repo.aviso].filter(Boolean).join(' ');
  return repo;
}

export default getRepository;
