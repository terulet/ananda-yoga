/**
 * Ananda Yoga · Repositorio local (modo demostración)
 * ----------------------------------------------------
 * Implementa el contrato §4 sobre `localStorage`, sin servidor ni credenciales.
 * Reproduce a mano las restricciones que en Postgres son CHECK/UNIQUE, para que
 * el panel se comporte igual en demostración que en producción.
 *
 * · Clave de almacenamiento: 'ananda.admin.v1'
 * · Latencia simulada de ~120 ms: los estados de carga del panel se ven de verdad.
 * · Si `localStorage` no está disponible (Safari en privado, cuota llena), el
 *   almacén se queda en memoria y se avisa por `repo.aviso`.
 */

import { ScheduleRepository, ENTITIES, newId, nowISO, clone } from './repository.js';
import { buildDemoSeed, DEMO_AVISO, todayISO, addDaysISO } from './demo-seed.js';

export const STORAGE_KEY = 'ananda.admin.v1';
const LATENCIA_MS = 120;
const VENTANA_PUBLICACION_DIAS = 90;

const ESTADOS_CLASE = ['active', 'inactive', 'archived'];
const TIPOS_EXCEPCION = ['cancelled', 'moved', 'modified', 'extra'];
const ESTADOS_EVENTO = ['draft', 'published', 'cancelled', 'archived'];
const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

const ACTOR_DEMO = { id: null, email: 'demostracion@ananda.local', full_name: 'Modo demostración', role: 'owner' };

/**
 * Clave que lee la web pública (js/public/schedule-data.js) como caché local.
 * En modo demostración es también el puente entre el panel y la web: al publicar
 * aquí, el sitio público del MISMO navegador muestra el horario nuevo. Así se
 * puede probar el ciclo completo sin haber configurado Supabase todavía.
 */
const CLAVE_WEB_PUBLICA = 'ananda.horario.publicado.v1';

/** Lunes de la semana en curso, en ISO. */
function lunesDeEstaSemana() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const diaISO = d.getDay() === 0 ? 7 : d.getDay();
  d.setDate(d.getDate() - (diaISO - 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function publicarEnLaWeb(publicacion) {
  try {
    if (typeof localStorage === 'undefined' || !publicacion?.snapshot) return;
    localStorage.setItem(CLAVE_WEB_PUBLICA, JSON.stringify({
      snapshot: publicacion.snapshot,
      version: publicacion.version,
      publishedAt: publicacion.published_at,
      guardadoEn: Date.now(),
      origen: 'demo',
    }));
  } catch {
    // almacenamiento lleno o en modo privado: la publicación no debe fallar por esto
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slugify(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quita tildes y diacríticos
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export class LocalScheduleRepository extends ScheduleRepository {
  constructor() {
    super();
    this.modo = 'local';
    this.aviso = DEMO_AVISO;
    this._memoria = null; // respaldo si localStorage falla
    this._sinAlmacen = false;
  }

  /** Carga o siembra el almacén. `getRepository()` lo llama al construir. */
  async init() {
    this._read();
    return this;
  }

  /* ══════════ Almacén ══════════ */

  _read() {
    if (this._memoria) return this._memoria;
    let crudo = null;
    try {
      crudo = localStorage.getItem(STORAGE_KEY);
    } catch {
      this._sinAlmacen = true;
      this.aviso = `${DEMO_AVISO} Además, este navegador no permite guardar datos: los cambios se perderán al recargar.`;
    }
    if (crudo) {
      try {
        const estado = JSON.parse(crudo);
        this._memoria = this._normalizar(estado);
        return this._memoria;
      } catch {
        console.warn('[ananda] Datos locales ilegibles: se vuelve a sembrar la demostración.');
      }
    }
    this._memoria = buildDemoSeed();
    this._write();
    return this._memoria;
  }

  /** Rellena colecciones que falten si el almacén viene de una versión anterior. */
  _normalizar(estado) {
    const base = {
      version: 1,
      demo: true,
      aviso: DEMO_AVISO,
      practices: [],
      teachers: [],
      classes: [],
      exceptions: [],
      closures: [],
      events: [],
      publications: [],
      audit: [],
    };
    return { ...base, ...estado };
  }

  _write() {
    if (this._sinAlmacen) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this._memoria));
    } catch {
      this._sinAlmacen = true;
      this.aviso = `${DEMO_AVISO} No se ha podido guardar en este navegador (espacio agotado o modo privado).`;
    }
  }

  async _tx(fn) {
    await sleep(LATENCIA_MS);
    const estado = this._read();
    const resultado = fn(estado);
    this._write();
    return clone(resultado);
  }

  async _query(fn) {
    await sleep(LATENCIA_MS);
    return clone(fn(this._read()));
  }

  /** Vuelve a los datos de demostración originales. Fuera del contrato, útil en el panel. */
  async resetDemo() {
    await sleep(LATENCIA_MS);
    this._memoria = buildDemoSeed();
    this._write();
    return true;
  }

  /* ══════════ Validaciones (equivalen a los CHECK del esquema) ══════════ */

  _buscar(coleccion, id, etiqueta) {
    const fila = this._read()[coleccion].find((x) => x.id === id);
    if (!fila) throw new Error(`No se ha encontrado ${etiqueta}.`);
    return fila;
  }

  _validarClase(input, { parcial = false } = {}) {
    const e = [];
    const tiene = (campo) => input[campo] !== undefined && input[campo] !== null;

    if (!parcial || tiene('practice_id')) {
      if (!tiene('practice_id')) e.push('Falta la práctica.');
      else if (!this._read().practices.some((p) => p.id === input.practice_id)) e.push('La práctica indicada no existe.');
    }
    if (!parcial || tiene('weekday')) {
      const d = Number(input.weekday);
      if (!Number.isInteger(d) || d < 1 || d > 7) e.push('El día de la semana debe ir de 1 (lunes) a 7 (domingo).');
    }
    if (!parcial || tiene('start_time')) {
      if (!RE_HORA.test(String(input.start_time || ''))) e.push('La hora de inicio debe tener el formato HH:MM.');
    }
    if (!parcial || tiene('duration_min')) {
      const n = Number(input.duration_min);
      if (!Number.isInteger(n) || n <= 0) e.push('La duración debe ser un número de minutos mayor que cero.');
    }
    if (!parcial || tiene('intensity')) {
      const n = Number(input.intensity);
      if (!Number.isInteger(n) || n < 1 || n > 3) e.push('La intensidad debe estar entre 1 y 3.');
    }
    if (!parcial || tiene('start_date')) {
      if (!RE_FECHA.test(String(input.start_date || ''))) e.push('La fecha de inicio debe ser AAAA-MM-DD.');
    }
    if (tiene('end_date')) {
      if (!RE_FECHA.test(String(input.end_date))) e.push('La fecha de fin debe ser AAAA-MM-DD.');
      else if (input.start_date && input.end_date < input.start_date) {
        e.push('La fecha de fin no puede ser anterior a la de inicio.');
      }
    }
    if (tiene('status') && !ESTADOS_CLASE.includes(input.status)) {
      e.push(`Estado no válido: usa ${ESTADOS_CLASE.join(', ')}.`);
    }
    if (tiene('teacher_id') && !this._read().teachers.some((t) => t.id === input.teacher_id)) {
      e.push('La profesora indicada no existe.');
    }
    if (e.length) throw new Error(e.join(' '));
  }

  _validarEvento(input, { parcial = false } = {}) {
    const e = [];
    const tiene = (campo) => input[campo] !== undefined && input[campo] !== null;

    if (!parcial || tiene('title')) {
      if (!String(input.title || '').trim()) e.push('El evento necesita un título.');
    }
    if (!parcial || tiene('starts_at')) {
      if (!input.starts_at || Number.isNaN(Date.parse(input.starts_at))) e.push('La fecha y hora de inicio no son válidas.');
    }
    if (tiene('duration_min')) {
      const n = Number(input.duration_min);
      if (!Number.isInteger(n) || n <= 0) e.push('La duración debe ser un número de minutos mayor que cero.');
    }
    if (tiene('status') && !ESTADOS_EVENTO.includes(input.status)) {
      e.push(`Estado no válido: usa ${ESTADOS_EVENTO.join(', ')}.`);
    }
    if (e.length) throw new Error(e.join(' '));
  }

  /* ══════════ Lecturas ══════════ */

  listPractices() {
    return this._query((s) => [...s.practices].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)));
  }

  listTeachers() {
    return this._query((s) => [...s.teachers].sort((a, b) => a.name.localeCompare(b.name, 'es')));
  }

  listClasses() {
    return this._query((s) =>
      [...s.classes].sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time)),
    );
  }

  listExceptions() {
    return this._query((s) => [...s.exceptions].sort((a, b) => a.exception_date.localeCompare(b.exception_date)));
  }

  listClosures() {
    return this._query((s) => [...s.closures].sort((a, b) => a.start_date.localeCompare(b.start_date)));
  }

  listEvents() {
    return this._query((s) => [...s.events].sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at))));
  }

  /* ══════════ Clases recurrentes ══════════ */

  async createClass(input) {
    this._validarClase(input);
    const ts = nowISO();
    const fila = {
      id: newId(),
      practice_id: input.practice_id,
      teacher_id: input.teacher_id ?? null,
      title: input.title ?? null,
      weekday: Number(input.weekday),
      start_time: input.start_time,
      duration_min: Number(input.duration_min),
      intensity: Number(input.intensity ?? 1),
      level: input.level ?? null,
      capacity: input.capacity ?? null,
      spots_available: input.spots_available ?? null,
      location: input.location ?? null,
      color_variant: input.color_variant ?? null,
      status: input.status ?? 'active',
      visible: input.visible ?? true,
      start_date: input.start_date ?? todayISO(),
      end_date: input.end_date ?? null,
      notes: input.notes ?? null,
      created_at: ts,
      updated_at: ts,
      created_by: null,
    };
    const creada = await this._tx((s) => {
      s.classes.push(fila);
      return fila;
    });
    await this._audit('create', ENTITIES.class, creada.id, `Clase creada: ${this._describirClase(creada)}`);
    return creada;
  }

  async updateClass(id, patch) {
    const actual = this._buscar('classes', id, 'la clase indicada');
    this._validarClase({ ...actual, ...patch }, { parcial: false });
    const actualizada = await this._tx((s) => {
      const fila = s.classes.find((c) => c.id === id);
      Object.assign(fila, patch, { id, updated_at: nowISO() });
      return fila;
    });
    await this._audit('update', ENTITIES.class, id, `Clase modificada: ${this._describirClase(actualizada)}`);
    return actualizada;
  }

  async deleteClass(id) {
    const actual = this._buscar('classes', id, 'la clase indicada');
    await this._tx((s) => {
      s.classes = s.classes.filter((c) => c.id !== id);
      // Las excepciones huérfanas no tienen sentido: se van con la serie.
      s.exceptions = s.exceptions.filter((x) => x.recurring_class_id !== id);
      return true;
    });
    await this._audit('delete', ENTITIES.class, id, `Clase eliminada: ${this._describirClase(actual)}`);
    return true;
  }

  /** Duplica una serie. La copia nace inactiva para no publicarla sin querer. */
  async duplicateClass(id) {
    const original = this._buscar('classes', id, 'la clase que quieres duplicar');
    const ts = nowISO();
    const copia = {
      ...clone(original),
      id: newId(),
      title: `${original.title || ''}`.trim() ? `${original.title} (copia)` : null,
      status: 'inactive',
      notes: [original.notes, 'Copia pendiente de revisar.'].filter(Boolean).join(' '),
      created_at: ts,
      updated_at: ts,
    };
    delete copia.demo;
    const creada = await this._tx((s) => {
      s.classes.push(copia);
      return copia;
    });
    await this._audit('create', ENTITIES.class, creada.id, `Clase duplicada desde ${this._describirClase(original)}`);
    return creada;
  }

  async setClassStatus(id, status) {
    if (!ESTADOS_CLASE.includes(status)) {
      throw new Error(`Estado no válido: usa ${ESTADOS_CLASE.join(', ')}.`);
    }
    this._buscar('classes', id, 'la clase indicada');
    const actualizada = await this._tx((s) => {
      const fila = s.classes.find((c) => c.id === id);
      fila.status = status;
      fila.updated_at = nowISO();
      return fila;
    });
    const accion = status === 'active' ? 'restore' : 'update';
    await this._audit(accion, ENTITIES.class, id, `Estado de la clase: ${status}`);
    return actualizada;
  }

  _describirClase(cls) {
    const practica = this._read().practices.find((p) => p.id === cls.practice_id);
    const nombre = cls.title || practica?.name || 'clase';
    return `${nombre}, día ${cls.weekday} a las ${cls.start_time}`;
  }

  /* ══════════ Excepciones ══════════ */

  async createException(input) {
    const tipo = input.type;
    if (!TIPOS_EXCEPCION.includes(tipo)) {
      throw new Error(`Tipo de excepción no válido: usa ${TIPOS_EXCEPCION.join(', ')}.`);
    }
    if (!RE_FECHA.test(String(input.exception_date || ''))) {
      throw new Error('La fecha de la excepción debe ser AAAA-MM-DD.');
    }
    if (tipo === 'extra') {
      if (!input.practice_id) throw new Error('Una sesión suelta necesita una práctica.');
      if (!this._read().practices.some((p) => p.id === input.practice_id)) {
        throw new Error('La práctica indicada no existe.');
      }
    } else {
      if (!input.recurring_class_id) throw new Error('Falta la clase sobre la que se aplica la excepción.');
      this._buscar('classes', input.recurring_class_id, 'la clase indicada');
      const duplicada = this._read().exceptions.some(
        (x) => x.recurring_class_id === input.recurring_class_id && x.exception_date === input.exception_date,
      );
      if (duplicada) throw new Error('Ya existe una excepción para esa clase en esa fecha.');
    }
    if (input.new_start_time != null && !RE_HORA.test(String(input.new_start_time))) {
      throw new Error('La nueva hora debe tener el formato HH:MM.');
    }

    const fila = {
      id: newId(),
      recurring_class_id: tipo === 'extra' ? null : input.recurring_class_id,
      exception_date: input.exception_date,
      type: tipo,
      new_start_time: input.new_start_time ?? null,
      new_duration_min: input.new_duration_min ?? null,
      new_teacher_id: input.new_teacher_id ?? null,
      new_capacity: input.new_capacity ?? null,
      new_spots_available: input.new_spots_available ?? null,
      practice_id: input.practice_id ?? null,
      title: input.title ?? null,
      reason: input.reason ?? null,
      created_at: nowISO(),
      created_by: null,
    };
    const creada = await this._tx((s) => {
      s.exceptions.push(fila);
      return fila;
    });
    const accion = tipo === 'cancelled' ? 'cancel' : 'create';
    await this._audit(accion, ENTITIES.exception, creada.id, `Excepción «${tipo}» el ${creada.exception_date}`);
    return creada;
  }

  async deleteException(id) {
    const actual = this._buscar('exceptions', id, 'la excepción indicada');
    await this._tx((s) => {
      s.exceptions = s.exceptions.filter((x) => x.id !== id);
      return true;
    });
    await this._audit('delete', ENTITIES.exception, id, `Excepción «${actual.type}» del ${actual.exception_date} eliminada`);
    return true;
  }

  /* ══════════ Cierres ══════════ */

  async createClosure(input) {
    if (!RE_FECHA.test(String(input.start_date || '')) || !RE_FECHA.test(String(input.end_date || ''))) {
      throw new Error('Las fechas del cierre deben ser AAAA-MM-DD.');
    }
    if (input.end_date < input.start_date) {
      throw new Error('La fecha de fin no puede ser anterior a la de inicio.');
    }
    const fila = {
      id: newId(),
      start_date: input.start_date,
      end_date: input.end_date,
      reason: input.reason ?? null,
      created_at: nowISO(),
      created_by: null,
    };
    const creada = await this._tx((s) => {
      s.closures.push(fila);
      return fila;
    });
    await this._audit('close', ENTITIES.closure, creada.id, `Cierre del ${creada.start_date} al ${creada.end_date}`);
    return creada;
  }

  async deleteClosure(id) {
    const actual = this._buscar('closures', id, 'el cierre indicado');
    await this._tx((s) => {
      s.closures = s.closures.filter((c) => c.id !== id);
      return true;
    });
    await this._audit('delete', ENTITIES.closure, id, `Cierre del ${actual.start_date} al ${actual.end_date} eliminado`);
    return true;
  }

  /* ══════════ Eventos ══════════ */

  async createEvent(input) {
    this._validarEvento(input);
    const slug = input.slug || slugify(input.title);
    if (this._read().events.some((ev) => ev.slug === slug)) {
      throw new Error('Ya existe un evento con esa dirección (slug).');
    }
    const ts = nowISO();
    const fila = {
      id: newId(),
      title: input.title,
      slug,
      summary: input.summary ?? null,
      description: input.description ?? null,
      starts_at: new Date(input.starts_at).toISOString(),
      duration_min: input.duration_min ?? null,
      location: input.location ?? null,
      capacity: input.capacity ?? null,
      price_cents: input.price_cents ?? null,
      image_url: input.image_url ?? null,
      booking_url: input.booking_url ?? null,
      status: input.status ?? 'draft',
      visible: input.visible ?? false,
      created_at: ts,
      updated_at: ts,
      created_by: null,
    };
    const creado = await this._tx((s) => {
      s.events.push(fila);
      return fila;
    });
    await this._audit('create', ENTITIES.event, creado.id, `Evento creado: ${creado.title}`);
    return creado;
  }

  async updateEvent(id, patch) {
    const actual = this._buscar('events', id, 'el evento indicado');
    this._validarEvento({ ...actual, ...patch });
    if (patch.slug && patch.slug !== actual.slug && this._read().events.some((ev) => ev.slug === patch.slug)) {
      throw new Error('Ya existe un evento con esa dirección (slug).');
    }
    const actualizado = await this._tx((s) => {
      const fila = s.events.find((ev) => ev.id === id);
      Object.assign(fila, patch, { id, updated_at: nowISO() });
      if (patch.starts_at) fila.starts_at = new Date(patch.starts_at).toISOString();
      return fila;
    });
    await this._audit('update', ENTITIES.event, id, `Evento modificado: ${actualizado.title}`);
    return actualizado;
  }

  async deleteEvent(id) {
    const actual = this._buscar('events', id, 'el evento indicado');
    await this._tx((s) => {
      s.events = s.events.filter((ev) => ev.id !== id);
      return true;
    });
    await this._audit('delete', ENTITIES.event, id, `Evento eliminado: ${actual.title}`);
    return true;
  }

  /* ══════════ Publicación ══════════ */

  /**
   * Serializa el horario vigente a una versión nueva y la marca como actual.
   * @param {{note?: string, from?: string, to?: string}} [opciones]
   */
  async publish({ note = null, from = null, to = null } = {}) {
    const { buildSnapshot } = await this._core();
    const estado = this._read();
    // Se publica desde el lunes de esta semana, no desde hoy: si no, la rejilla
    // semanal de la web sale coja los días ya pasados de la semana en curso.
    const desde = from || lunesDeEstaSemana();
    const hasta = to || addDaysISO(desde, VENTANA_PUBLICACION_DIAS);
    if (hasta < desde) throw new Error('El rango de publicación es incorrecto: la fecha final es anterior a la inicial.');

    const version = estado.publications.reduce((max, p) => Math.max(max, p.version || 0), 0) + 1;
    const snapshot = buildSnapshot({
      practices: clone(estado.practices),
      teachers: clone(estado.teachers),
      classes: clone(estado.classes),
      exceptions: clone(estado.exceptions),
      closures: clone(estado.closures),
      events: clone(estado.events),
      from: desde,
      to: hasta,
      version,
    });

    const fila = {
      id: newId(),
      version,
      snapshot,
      published_by: null,
      published_by_email: ACTOR_DEMO.email,
      published_at: nowISO(),
      note,
      is_current: true,
    };
    const publicada = await this._tx((s) => {
      s.publications.forEach((p) => {
        p.is_current = false;
      });
      s.publications.push(fila);
      return fila;
    });
    await this._audit('publish', ENTITIES.publication, publicada.id, `Versión ${version} publicada (${desde} → ${hasta})`);
    publicarEnLaWeb(publicada);
    return publicada;
  }

  /** Metadatos de las publicaciones, de la más reciente a la más antigua (sin el snapshot). */
  listPublications() {
    return this._query((s) =>
      [...s.publications]
        .sort((a, b) => (b.version || 0) - (a.version || 0))
        .map(({ snapshot, ...meta }) => meta),
    );
  }

  getPublication(versionId) {
    return this._query((s) => s.publications.find((p) => p.id === versionId) || null);
  }

  /**
   * Restaura una versión anterior creando una publicación nueva con su
   * instantánea. No se borra historial: volver atrás también queda registrado.
   */
  async rollback(versionId) {
    const origen = this._read().publications.find((p) => p.id === versionId);
    if (!origen) throw new Error('No se ha encontrado la versión que quieres restaurar.');

    const nuevaVersion = this._read().publications.reduce((max, p) => Math.max(max, p.version || 0), 0) + 1;
    const fila = {
      id: newId(),
      version: nuevaVersion,
      snapshot: { ...clone(origen.snapshot), version: nuevaVersion, publishedAt: nowISO() },
      published_by: null,
      published_by_email: ACTOR_DEMO.email,
      published_at: nowISO(),
      note: `Restaurada la versión ${origen.version}.`,
      is_current: true,
    };
    const restaurada = await this._tx((s) => {
      s.publications.forEach((p) => {
        p.is_current = false;
      });
      s.publications.push(fila);
      return fila;
    });
    await this._audit('rollback', ENTITIES.publication, restaurada.id, `Restaurada la versión ${origen.version}`);
    publicarEnLaWeb(restaurada);
    return restaurada;
  }

  currentSnapshot() {
    return this._query((s) => s.publications.find((p) => p.is_current)?.snapshot ?? null);
  }

  /* ══════════ Auditoría ══════════ */

  async logAudit(entry) {
    const fila = {
      id: newId(),
      actor_id: entry.actor_id ?? ACTOR_DEMO.id,
      actor_email: entry.actor_email ?? ACTOR_DEMO.email,
      action: entry.action,
      entity: entry.entity ?? null,
      entity_id: entry.entity_id ?? null,
      summary: entry.summary ?? null,
      created_at: nowISO(),
    };
    return this._tx((s) => {
      s.audit.push(fila);
      if (s.audit.length > 500) s.audit = s.audit.slice(-500); // el almacén local tiene cuota
      return fila;
    });
  }

  listAudit(limit = 50) {
    return this._query((s) =>
      [...s.audit].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, limit),
    );
  }

  /** Registro interno: nunca debe tumbar la operación que lo dispara. */
  async _audit(action, entity, entityId, summary) {
    try {
      await this.logAudit({ action, entity, entity_id: entityId, summary });
    } catch (error) {
      console.warn('[ananda] No se ha podido registrar la acción en el historial.', error);
    }
  }

  /* ══════════ Sesión ══════════ */

  async currentUser() {
    await sleep(LATENCIA_MS);
    return { ...ACTOR_DEMO };
  }

  /* ══════════ Núcleo compartido ══════════ */

  /** Carga perezosa de `schedule-core.js`: solo hace falta al publicar. */
  async _core() {
    if (!this._corePromise) {
      this._corePromise = import('../shared/schedule-core.js').catch((error) => {
        this._corePromise = null;
        console.warn('[ananda] No se ha podido cargar el núcleo de horarios.', error);
        throw new Error('No se ha podido cargar el núcleo de horarios: no es posible publicar.');
      });
    }
    return this._corePromise;
  }
}

export default LocalScheduleRepository;
