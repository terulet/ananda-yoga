/**
 * Ananda Yoga · Repositorio Supabase (producción)
 * ------------------------------------------------
 * Implementa el contrato §4 sobre PostgREST con la sesión autenticada. Quién
 * puede hacer qué lo decide la RLS del servidor: aquí no hay comprobaciones de
 * rol, solo traducción de los errores al castellano.
 *
 * Solo se usa la `anon key`. `service_role` jamás llega al navegador.
 */

import { ScheduleRepository, ENTITIES } from './repository.js';

/** Ventana que se publica por defecto, en días. */
const VENTANA_PUBLICACION_DIAS = 90;

const isoDe = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Lunes de la semana en curso: publicar desde aquí deja la rejilla semanal completa. */
function lunesDeEstaSemana() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const diaISO = d.getDay() === 0 ? 7 : d.getDay();
  d.setDate(d.getDate() - (diaISO - 1));
  return isoDe(d);
}

function sumaDias(iso, dias) {
  const [a, m, dd] = iso.split('-').map(Number);
  const d = new Date(a, m - 1, dd + dias);
  return isoDe(d);
}

const T = Object.freeze({
  profiles: 'profiles',
  practices: 'practices',
  teachers: 'teachers',
  classes: 'recurring_classes',
  exceptions: 'schedule_exceptions',
  closures: 'closures',
  events: 'events',
  publications: 'publication_versions',
  audit: 'audit_log',
});

/** Columnas de `publication_versions` sin el `snapshot` (jsonb pesado). */
const COLUMNAS_PUBLICACION = 'id, version, published_by, published_at, note, is_current';

/* ══════════ Traducción de errores ══════════ */

function traducirError(error, contexto = '') {
  if (!error) return new Error(contexto || 'Error desconocido.');

  const code = String(error.code ?? error.status ?? '');
  const mensaje = `${error.message ?? ''} ${error.details ?? ''} ${error.hint ?? ''}`.toLowerCase();
  const sufijo = contexto ? ` (${contexto})` : '';

  let texto;
  if (code === '42501' || mensaje.includes('row-level security') || mensaje.includes('violates row-level')) {
    texto = 'No tienes permiso para esta acción.';
  } else if (code === '401' || code === 'PGRST301' || mensaje.includes('jwt expired') || mensaje.includes('invalid claim')) {
    texto = 'Sesión caducada. Vuelve a iniciar sesión.';
  } else if (code === '403') {
    texto = 'No tienes permiso para esta acción.';
  } else if (code === '23505') {
    texto = 'Ya existe un registro con esos datos.';
  } else if (code === '23503') {
    texto = 'No se puede completar: hay otros datos que dependen de este registro.';
  } else if (code === '23514' || code === '23502') {
    texto = 'Algún dato no es válido: revisa día, hora, duración e intensidad.';
  } else if (code === '22007' || code === '22008') {
    texto = 'Alguna fecha u hora tiene un formato incorrecto.';
  } else if (code === 'PGRST116') {
    texto = 'No se ha encontrado el registro solicitado.';
  } else if (code === 'PGRST202') {
    texto = 'Falta una función en la base de datos: aplica las migraciones pendientes.';
  } else if (code === '429') {
    texto = 'Demasiadas peticiones seguidas. Espera unos segundos y vuelve a intentarlo.';
  } else if (mensaje.includes('failed to fetch') || mensaje.includes('networkerror') || error.name === 'TypeError') {
    texto = 'No se ha podido conectar con el servidor. Comprueba tu conexión.';
  } else {
    texto = error.message || 'La operación no se ha podido completar.';
  }

  const traducido = new Error(texto + sufijo);
  traducido.cause = error;
  traducido.code = code || null;
  return traducido;
}

export class SupabaseScheduleRepository extends ScheduleRepository {
  /** @param {object} client cliente de `@supabase/supabase-js` ya configurado */
  constructor(client) {
    super();
    if (!client) throw new Error('Falta el cliente de Supabase.');
    this.modo = 'supabase';
    this.aviso = null;
    this.client = client;
    this._usuario = undefined; // undefined = sin consultar; null = sin sesión
  }

  /* ══════════ Ayudantes ══════════ */

  async _select(tabla, contexto, aplicar = (q) => q) {
    const { data, error } = await aplicar(this.client.from(tabla).select('*'));
    if (error) throw traducirError(error, contexto);
    return data ?? [];
  }

  async _insert(tabla, fila, contexto) {
    const { data, error } = await this.client.from(tabla).insert(fila).select().single();
    if (error) throw traducirError(error, contexto);
    return data;
  }

  async _update(tabla, id, patch, contexto) {
    const { data, error } = await this.client.from(tabla).update(patch).eq('id', id).select().single();
    if (error) throw traducirError(error, contexto);
    if (!data) throw new Error(`No se ha encontrado el registro (${contexto}).`);
    return data;
  }

  async _delete(tabla, id, contexto) {
    const { error } = await this.client.from(tabla).delete().eq('id', id);
    if (error) throw traducirError(error, contexto);
    return true;
  }

  /* ══════════ Lecturas ══════════ */

  listPractices() {
    return this._select(T.practices, 'catálogo de prácticas', (q) => q.order('sort_order', { ascending: true }));
  }

  listTeachers() {
    return this._select(T.teachers, 'profesorado', (q) => q.order('name', { ascending: true }));
  }

  listClasses() {
    return this._select(T.classes, 'clases del horario', (q) =>
      q.order('weekday', { ascending: true }).order('start_time', { ascending: true }),
    );
  }

  listExceptions() {
    return this._select(T.exceptions, 'excepciones del horario', (q) =>
      q.order('exception_date', { ascending: true }),
    );
  }

  listClosures() {
    return this._select(T.closures, 'cierres del centro', (q) => q.order('start_date', { ascending: true }));
  }

  listEvents() {
    return this._select(T.events, 'eventos', (q) => q.order('starts_at', { ascending: true }));
  }

  /* ══════════ Clases recurrentes ══════════ */

  async createClass(input) {
    const usuario = await this.currentUser();
    const fila = await this._insert(T.classes, { ...input, created_by: usuario?.id ?? null }, 'crear la clase');
    await this._audit('create', ENTITIES.class, fila.id, `Clase creada (día ${fila.weekday}, ${fila.start_time})`);
    return fila;
  }

  async updateClass(id, patch) {
    const fila = await this._update(T.classes, id, { ...patch, updated_at: new Date().toISOString() }, 'modificar la clase');
    await this._audit('update', ENTITIES.class, id, `Clase modificada (día ${fila.weekday}, ${fila.start_time})`);
    return fila;
  }

  async deleteClass(id) {
    await this._delete(T.classes, id, 'eliminar la clase');
    await this._audit('delete', ENTITIES.class, id, 'Clase eliminada');
    return true;
  }

  /** Duplica la serie. La copia nace inactiva para no publicarla sin querer. */
  async duplicateClass(id) {
    const { data, error } = await this.client.from(T.classes).select('*').eq('id', id).single();
    if (error) throw traducirError(error, 'leer la clase que quieres duplicar');

    const usuario = await this.currentUser();
    const copia = { ...data };
    delete copia.id;
    delete copia.created_at;
    delete copia.updated_at;
    copia.title = copia.title ? `${copia.title} (copia)` : null;
    copia.status = 'inactive';
    copia.created_by = usuario?.id ?? null;

    const fila = await this._insert(T.classes, copia, 'duplicar la clase');
    await this._audit('create', ENTITIES.class, fila.id, 'Clase duplicada');
    return fila;
  }

  async setClassStatus(id, status) {
    const fila = await this._update(T.classes, id, { status, updated_at: new Date().toISOString() }, 'cambiar el estado de la clase');
    await this._audit(status === 'active' ? 'restore' : 'update', ENTITIES.class, id, `Estado de la clase: ${status}`);
    return fila;
  }

  /* ══════════ Excepciones y cierres ══════════ */

  async createException(input) {
    const usuario = await this.currentUser();
    const fila = await this._insert(T.exceptions, { ...input, created_by: usuario?.id ?? null }, 'crear la excepción');
    const accion = fila.type === 'cancelled' ? 'cancel' : 'create';
    await this._audit(accion, ENTITIES.exception, fila.id, `Excepción «${fila.type}» el ${fila.exception_date}`);
    return fila;
  }

  async deleteException(id) {
    await this._delete(T.exceptions, id, 'eliminar la excepción');
    await this._audit('delete', ENTITIES.exception, id, 'Excepción eliminada');
    return true;
  }

  async createClosure(input) {
    const usuario = await this.currentUser();
    const fila = await this._insert(T.closures, { ...input, created_by: usuario?.id ?? null }, 'crear el cierre');
    await this._audit('close', ENTITIES.closure, fila.id, `Cierre del ${fila.start_date} al ${fila.end_date}`);
    return fila;
  }

  async deleteClosure(id) {
    await this._delete(T.closures, id, 'eliminar el cierre');
    await this._audit('delete', ENTITIES.closure, id, 'Cierre eliminado');
    return true;
  }

  /* ══════════ Eventos ══════════ */

  async createEvent(input) {
    const usuario = await this.currentUser();
    const fila = await this._insert(T.events, { ...input, created_by: usuario?.id ?? null }, 'crear el evento');
    await this._audit('create', ENTITIES.event, fila.id, `Evento creado: ${fila.title}`);
    return fila;
  }

  async updateEvent(id, patch) {
    const fila = await this._update(T.events, id, { ...patch, updated_at: new Date().toISOString() }, 'modificar el evento');
    await this._audit('update', ENTITIES.event, id, `Evento modificado: ${fila.title}`);
    return fila;
  }

  async deleteEvent(id) {
    await this._delete(T.events, id, 'eliminar el evento');
    await this._audit('delete', ENTITIES.event, id, 'Evento eliminado');
    return true;
  }

  /* ══════════ Publicación ══════════ */

  /**
   * Publica llamando a la RPC `publish_schedule`: el servidor construye la
   * instantánea y marca la versión actual dentro de una transacción.
   */
  async publish({ note = null, from = null, to = null } = {}) {
    // La instantánea se construye en el cliente con el mismo núcleo que usa el
    // modo local, y el servidor la guarda de forma atómica comprobando el rol.
    const { buildSnapshot } = await import('../shared/schedule-core.js');
    const desde = from || lunesDeEstaSemana();
    const hasta = to || sumaDias(desde, VENTANA_PUBLICACION_DIAS);
    if (hasta < desde) {
      throw new Error('El rango de publicación es incorrecto: la fecha final es anterior a la inicial.');
    }

    const [practices, teachers, classes, exceptions, closures, events] = await Promise.all([
      this.listPractices(), this.listTeachers(), this.listClasses(),
      this.listExceptions(), this.listClosures(), this.listEvents(),
    ]);

    const snapshot = buildSnapshot({
      practices, teachers, classes, exceptions, closures, events,
      from: desde, to: hasta,
    });

    // La firma de la función SQL es publish_schedule(snapshot jsonb, nota text).
    const { data, error } = await this.client.rpc('publish_schedule', { snapshot, nota: note });
    if (error) throw traducirError(error, 'publicar el horario');
    const fila = Array.isArray(data) ? data[0] : data;
    // publish_schedule ya deja constancia en audit_log dentro de la transacción.
    return fila;
  }

  /** Metadatos, de la más reciente a la más antigua. El `snapshot` se pide aparte. */
  async listPublications() {
    const { data, error } = await this.client
      .from(T.publications)
      .select(COLUMNAS_PUBLICACION)
      .order('version', { ascending: false });
    if (error) throw traducirError(error, 'historial de publicaciones');
    return data ?? [];
  }

  async getPublication(versionId) {
    const { data, error } = await this.client.from(T.publications).select('*').eq('id', versionId).maybeSingle();
    if (error) throw traducirError(error, 'leer la publicación');
    return data ?? null;
  }

  /**
   * Restaura una versión anterior. Se intenta la RPC `rollback_schedule`
   * (transaccional); si la base de datos no la tiene, se reproduce en dos pasos
   * copiando la instantánea a una versión nueva.
   */
  async rollback(versionId) {
    // La firma de la función SQL es rollback_to_version(version_id uuid).
    const { data, error } = await this.client.rpc('rollback_to_version', { version_id: versionId });
    if (!error) {
      const fila = Array.isArray(data) ? data[0] : data;
      await this._audit('rollback', ENTITIES.publication, fila?.id ?? versionId, `Restaurada la versión ${fila?.version ?? ''}`.trim());
      return fila;
    }
    if (String(error.code) !== 'PGRST202') throw traducirError(error, 'restaurar la versión');

    const origen = await this.getPublication(versionId);
    if (!origen) throw new Error('No se ha encontrado la versión que quieres restaurar.');
    const usuario = await this.currentUser();

    const { error: errorActual } = await this.client
      .from(T.publications)
      .update({ is_current: false })
      .eq('is_current', true);
    if (errorActual) throw traducirError(errorActual, 'restaurar la versión');

    const fila = await this._insert(
      T.publications,
      {
        snapshot: { ...origen.snapshot, publishedAt: new Date().toISOString() },
        published_by: usuario?.id ?? null,
        note: `Restaurada la versión ${origen.version}.`,
        is_current: true,
      },
      'restaurar la versión',
    );
    await this._audit('rollback', ENTITIES.publication, fila.id, `Restaurada la versión ${origen.version}`);
    return fila;
  }

  async currentSnapshot() {
    const { data, error } = await this.client
      .from(T.publications)
      .select('snapshot')
      .eq('is_current', true)
      .maybeSingle();
    if (error) throw traducirError(error, 'leer la versión publicada');
    return data?.snapshot ?? null;
  }

  /* ══════════ Auditoría ══════════ */

  async logAudit(entry) {
    const usuario = await this.currentUser();
    const fila = {
      actor_id: entry.actor_id ?? usuario?.id ?? null,
      actor_email: entry.actor_email ?? usuario?.email ?? null,
      action: entry.action,
      entity: entry.entity ?? null,
      entity_id: entry.entity_id ?? null,
      summary: entry.summary ?? null,
    };
    return this._insert(T.audit, fila, 'registrar la acción en el historial');
  }

  async listAudit(limit = 50) {
    const { data, error } = await this.client
      .from(T.audit)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw traducirError(error, 'historial de cambios');
    return data ?? [];
  }

  /** Registro interno: si falla, no debe tumbar la operación que lo dispara. */
  async _audit(action, entity, entityId, summary) {
    try {
      await this.logAudit({ action, entity, entity_id: entityId, summary });
    } catch (error) {
      console.warn('[ananda] No se ha podido registrar la acción en el historial.', error);
    }
  }

  /* ══════════ Sesión ══════════ */

  /** Usuario en sesión con su rol de `profiles`. Se cachea durante la sesión. */
  async currentUser() {
    if (this._usuario !== undefined) return this._usuario;

    const { data, error } = await this.client.auth.getUser();
    if (error || !data?.user) {
      this._usuario = null;
      return null;
    }
    const { user } = data;
    const { data: perfil } = await this.client
      .from(T.profiles)
      .select('id, email, full_name, role')
      .eq('id', user.id)
      .maybeSingle();

    this._usuario = {
      id: user.id,
      email: perfil?.email ?? user.email ?? null,
      full_name: perfil?.full_name ?? null,
      role: perfil?.role ?? 'viewer',
    };
    return this._usuario;
  }

  /** El panel la llama tras iniciar o cerrar sesión para no servir un rol antiguo. */
  clearUserCache() {
    this._usuario = undefined;
  }
}

export { traducirError };
export default SupabaseScheduleRepository;
