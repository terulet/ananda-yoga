/**
 * Ananda Yoga · Panel · Vista de Eventos
 * ---------------------------------------
 * Gestión de la tabla `events` del contrato §1: listado con filtro por estado,
 * alta, edición, duplicado y cambios de estado (publicar, cancelar, archivar).
 *
 * El panel escribe borradores: un evento no llega a la web pública hasta que se
 * publica el horario desde la vista «Publicaciones» (contrato §2, buildSnapshot
 * solo incluye eventos `published`/`cancelled` y visibles).
 *
 * Sin pagos: el precio es informativo y así se dice en la interfaz.
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { getRepository } from '../../../js/data/repository.js';
import { validateEvent } from '../../../js/shared/schedule-core.js';
import {
  EVENT_STATUS,
  EVENT_STATUS_LABELS,
  MAX_SHORT_TEXT_LENGTH,
  ROLES,
  TIMEZONE,
} from '../../../js/shared/constants.js';
import {
  abrirModal,
  cerrarModal,
  confirmar,
  el,
  estadoVacio,
  fmtDiaLargo,
  skeleton,
  toast,
  vaciar,
} from '../ui.js';

/* ══════════ Constantes de la vista ══════════ */

const FILTROS = Object.freeze([
  { valor: 'todos', etiqueta: 'Todos' },
  { valor: EVENT_STATUS.DRAFT, etiqueta: 'Borradores' },
  { valor: EVENT_STATUS.PUBLISHED, etiqueta: 'Publicados' },
  { valor: EVENT_STATUS.CANCELLED, etiqueta: 'Cancelados' },
  { valor: EVENT_STATUS.ARCHIVED, etiqueta: 'Archivados' },
]);

/** Roles que pueden crear y editar eventos (contrato §5). */
const ROLES_EDICION = Object.freeze([ROLES.OWNER, ROLES.EDITOR]);

const SIN_PERMISO = 'Tu cuenta es de solo lectura: puedes consultar los eventos, pero no modificarlos.';

/* ══════════ Permisos ══════════ */

function rolActual(ctx, usuario) {
  return (
    ctx?.rol ||
    ctx?.usuario?.role ||
    ctx?.user?.role ||
    usuario?.role ||
    ROLES.VIEWER
  );
}

/**
 * Resuelve un permiso. Si el panel expone `ctx.puede(accion)` manda su respuesta;
 * si no la conoce, se decide por rol según el contrato §5.
 */
function permitido(ctx, usuario, accion, rolesPermitidos) {
  if (ctx && typeof ctx.puede === 'function') {
    try {
      const respuesta = ctx.puede(accion);
      if (typeof respuesta === 'boolean') return respuesta;
    } catch {
      /* un `puede` que falla no debe tumbar la vista */
    }
  }
  return rolesPermitidos.includes(rolActual(ctx, usuario));
}

/* ══════════ Fechas en la zona del centro ══════════ */

let formateador = null;

/** Partes de fecha y hora de un instante, leídas en la zona del centro. */
function partesEnZona(valor) {
  const fecha = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(fecha.getTime())) return null;
  try {
    if (!formateador) {
      formateador = new Intl.DateTimeFormat('es-ES', {
        timeZone: TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      });
    }
    const partes = {};
    for (const parte of formateador.formatToParts(fecha)) {
      if (parte.type !== 'literal') partes[parte.type] = parte.value;
    }
    const hora = partes.hour === '24' ? '00' : partes.hour;
    return {
      fecha: `${partes.year}-${partes.month}-${partes.day}`,
      hora: `${hora}:${partes.minute}`,
    };
  } catch {
    // Navegador sin base de zonas horarias: se usa la hora local del equipo.
    const dosDigitos = (n) => String(n).padStart(2, '0');
    return {
      fecha: `${fecha.getFullYear()}-${dosDigitos(fecha.getMonth() + 1)}-${dosDigitos(fecha.getDate())}`,
      hora: `${dosDigitos(fecha.getHours())}:${dosDigitos(fecha.getMinutes())}`,
    };
  }
}

/**
 * Convierte fecha y hora escritas como reloj del centro en una marca ISO con
 * zona (UTC), que es lo que esperan `timestamptz` y el repositorio.
 */
function isoDesdeReloj(fechaISO, horaHHMM) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaISO || ''))) return null;
  if (!/^\d{2}:\d{2}$/.test(String(horaHHMM || ''))) return null;

  const objetivo = new Date(`${fechaISO}T${horaHHMM}:00Z`).getTime();
  let candidato = new Date(objetivo);
  if (Number.isNaN(candidato.getTime())) return null;

  // Se ajusta el instante hasta que el reloj del centro marca la hora pedida.
  // Dos pasadas bastan: la segunda solo hace falta en los saltos de hora.
  for (let i = 0; i < 2; i++) {
    const leidas = partesEnZona(candidato);
    if (!leidas) break;
    if (leidas.fecha === fechaISO && leidas.hora === horaHHMM) break;
    const desfase = new Date(`${leidas.fecha}T${leidas.hora}:00Z`).getTime() - objetivo;
    if (desfase === 0) break;
    candidato = new Date(candidato.getTime() - desfase);
  }
  return candidato.toISOString();
}

/** Fecha y hora legibles de un evento: «jueves, 12 de septiembre de 2026 · 19:00». */
function fechaLegible(iso) {
  const partes = partesEnZona(iso);
  if (!partes) return 'Fecha por confirmar';
  return `${fmtDiaLargo(partes.fecha)} · ${partes.hora}`;
}

/* ══════════ Texto y números ══════════ */

function slugify(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quita tildes y diacríticos
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/** Añade un sufijo numérico hasta que el slug no choque con ninguno existente. */
function slugUnico(base, ocupados) {
  const raiz = slugify(base) || 'evento';
  if (!ocupados.has(raiz)) return raiz;
  for (let i = 2; i < 100; i++) {
    const intento = `${raiz}-${i}`.slice(0, 60);
    if (!ocupados.has(intento)) return intento;
  }
  return `${raiz}-${Date.now().toString(36)}`.slice(0, 60);
}

/** «12,50» o «12.50» → 1250 céntimos. Devuelve NaN si no es un número válido. */
function euroACentimos(texto) {
  const limpio = String(texto ?? '').trim().replace(/[€\s]/g, '').replace(',', '.');
  if (limpio === '') return null;
  const numero = Number(limpio);
  if (!Number.isFinite(numero) || numero < 0) return Number.NaN;
  return Math.round(numero * 100);
}

/** 1250 → «12,50». */
function centimosAEuros(centimos) {
  if (centimos === null || centimos === undefined || centimos === '') return '';
  const numero = Number(centimos);
  if (!Number.isFinite(numero)) return '';
  return (numero / 100).toFixed(2).replace('.', ',');
}

/** 1250 → «12,50 €». */
function precioLegible(centimos) {
  const euros = centimosAEuros(centimos);
  return euros ? `${euros} €` : '';
}

function textoONull(valor) {
  const texto = String(valor ?? '').trim();
  return texto === '' ? null : texto;
}

function enteroONull(valor) {
  const texto = String(valor ?? '').trim();
  if (texto === '') return null;
  const numero = Number(texto);
  return Number.isFinite(numero) ? Math.trunc(numero) : Number.NaN;
}

/* ══════════ Estilos mínimos de la vista ══════════ */

const ID_ESTILOS = 'estilos-vista-eventos';

const CSS = `
.vista-eventos { display: grid; gap: 1rem; }
.eventos-cabecera { display: flex; flex-wrap: wrap; gap: .75rem; align-items: flex-start; justify-content: space-between; }
.eventos-titulo { margin: 0; font-size: 1.35rem; line-height: 1.2; }
.eventos-intro { margin: .25rem 0 0; font-size: .88rem; opacity: .78; max-width: 46ch; }
.eventos-filtros { display: flex; flex-wrap: wrap; gap: .4rem; }
.eventos-filtro { font: inherit; font-size: .85rem; padding: .35rem .8rem; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(2,89,174,.3); background: transparent; color: inherit; }
.eventos-filtro[aria-pressed="true"] { background: var(--azul, #0259AE); border-color: var(--azul, #0259AE); color: #fff; }
.eventos-lista { display: grid; gap: .75rem; margin: 0; padding: 0; list-style: none; }
.eventos-tarjeta { display: grid; gap: .5rem; padding: .9rem 1rem; border-radius: 14px;
  border: 1px solid rgba(2,89,174,.18); background: rgba(192,239,247,.12); }
.eventos-tarjeta--pasado { opacity: .68; }
.eventos-tarjeta__fecha { font-size: .82rem; letter-spacing: .04em; text-transform: uppercase; opacity: .8; }
.eventos-tarjeta__titulo { margin: 0; font-size: 1.05rem; line-height: 1.25; }
.eventos-tarjeta__resumen { margin: 0; font-size: .9rem; opacity: .85; }
.eventos-tarjeta__datos { display: flex; flex-wrap: wrap; gap: .35rem .9rem; font-size: .85rem; opacity: .85; margin: 0; padding: 0; list-style: none; }
.eventos-chips { display: flex; flex-wrap: wrap; gap: .35rem; }
.eventos-chip { font-size: .75rem; padding: .2rem .6rem; border-radius: 999px; border: 1px solid currentColor; white-space: nowrap; }
.eventos-chip--draft { color: #5a6b7a; }
.eventos-chip--published { color: var(--azul, #0259AE); background: rgba(16,174,210,.14); }
.eventos-chip--cancelled { color: #a4241c; background: rgba(164,36,28,.08); }
.eventos-chip--archived { color: #6b7280; }
.eventos-chip--aviso { color: #8a5a00; background: rgba(255,196,0,.12); }
.eventos-acciones { display: flex; flex-wrap: wrap; gap: .4rem; }
.eventos-acciones .boton { font-size: .85rem; }
.eventos-formulario { display: grid; gap: .85rem; max-height: min(68vh, 620px); overflow-y: auto;
  -webkit-overflow-scrolling: touch; padding-right: .2rem; }
.eventos-campo { display: grid; gap: .25rem; }
.eventos-campo__etiqueta { font-size: .85rem; font-weight: 600; }
.eventos-campo__control { font: inherit; padding: .5rem .6rem; border-radius: 10px; width: 100%;
  border: 1px solid rgba(2,89,174,.35); background: rgba(255,255,255,.7); color: #063B64; }
.eventos-campo__control:focus-visible { outline: 2px solid var(--turquesa, #10AED2); outline-offset: 1px; }
.eventos-campo__control[aria-invalid="true"] { border-color: #a4241c; }
.eventos-campo__ayuda { margin: 0; font-size: .78rem; opacity: .72; }
.eventos-campo__error { margin: 0; font-size: .8rem; color: #a4241c; min-height: 0; }
.eventos-campo__error:empty { display: none; }
.eventos-campo--fila { display: flex; align-items: flex-start; gap: .5rem; }
.eventos-campo--fila input { width: auto; }
.eventos-pareja { display: grid; gap: .85rem; }
.eventos-nota { margin: 0; font-size: .82rem; opacity: .75; }
@media (min-width: 34rem) { .eventos-pareja { grid-template-columns: 1fr 1fr; } }
`;

function inyectarEstilos() {
  if (document.getElementById(ID_ESTILOS)) return;
  document.head.appendChild(el('style', { id: ID_ESTILOS, html: CSS }));
}

/* ══════════ Formulario ══════════ */

function campo({ id, etiqueta, control, ayuda, clase }) {
  return el(
    'div',
    { class: ['eventos-campo', clase] },
    el('label', { class: 'eventos-campo__etiqueta', for: id }, etiqueta),
    control,
    ayuda ? el('p', { class: 'eventos-campo__ayuda', id: `${id}-ayuda`, text: ayuda }) : null,
    el('p', { class: 'eventos-campo__error', id: `${id}-error`, role: 'alert' }),
  );
}

/**
 * Construye el formulario de un evento.
 * @param {object|null} evento fila de `events` a editar, o null para uno nuevo
 * @param {Set<string>} slugsOcupados slugs de los demás eventos
 */
function construirFormulario(evento, slugsOcupados) {
  const inicial = evento || {};
  const partes = inicial.starts_at ? partesEnZona(inicial.starts_at) : null;

  const control = (tag, props) => el(tag, { class: 'eventos-campo__control', ...props });

  const entradas = {
    title: control('input', { id: 'ev-title', type: 'text', maxlength: '160', required: true, value: inicial.title ?? '' }),
    slug: control('input', { id: 'ev-slug', type: 'text', maxlength: '60', value: inicial.slug ?? '' }),
    fecha: control('input', { id: 'ev-fecha', type: 'date', value: partes?.fecha ?? '' }),
    hora: control('input', { id: 'ev-hora', type: 'time', value: partes?.hora ?? '19:00' }),
    duration_min: control('input', { id: 'ev-duracion', type: 'number', min: '5', max: '480', step: '5', inputmode: 'numeric', value: inicial.duration_min ?? 90 }),
    location: control('input', { id: 'ev-lugar', type: 'text', maxlength: '160', value: inicial.location ?? '' }),
    capacity: control('input', { id: 'ev-aforo', type: 'number', min: '0', step: '1', inputmode: 'numeric', value: inicial.capacity ?? '' }),
    price: control('input', { id: 'ev-precio', type: 'text', inputmode: 'decimal', placeholder: '0,00', value: centimosAEuros(inicial.price_cents) }),
    summary: control('textarea', { id: 'ev-resumen', rows: '2', maxlength: String(MAX_SHORT_TEXT_LENGTH), value: inicial.summary ?? '' }),
    description: control('textarea', { id: 'ev-descripcion', rows: '5', value: inicial.description ?? '' }),
    image_url: control('input', { id: 'ev-imagen', type: 'url', placeholder: 'https://…', value: inicial.image_url ?? '' }),
    booking_url: control('input', { id: 'ev-reserva', type: 'url', placeholder: 'https://…', value: inicial.booking_url ?? '' }),
    visible: el('input', { id: 'ev-visible', type: 'checkbox', checked: inicial.visible !== false }),
  };

  // El slug se genera desde el título mientras la usuaria no lo toque a mano.
  let slugManual = Boolean(inicial.slug);
  entradas.slug.addEventListener('input', () => {
    slugManual = entradas.slug.value.trim() !== '';
  });
  entradas.title.addEventListener('input', () => {
    if (slugManual) return;
    entradas.slug.value = slugUnico(entradas.title.value, slugsOcupados);
  });

  const formulario = el(
    'form',
    { class: 'eventos-formulario', novalidate: true, autocomplete: 'off' },
    campo({
      id: 'ev-title',
      etiqueta: 'Título del evento',
      control: entradas.title,
      ayuda: 'Por ejemplo: Baño de sonido de luna llena.',
    }),
    campo({
      id: 'ev-slug',
      etiqueta: 'Dirección web (slug)',
      control: entradas.slug,
      ayuda: 'Se genera desde el título. Solo minúsculas, números y guiones.',
    }),
    el(
      'div',
      { class: 'eventos-pareja' },
      campo({ id: 'ev-fecha', etiqueta: 'Fecha', control: entradas.fecha }),
      campo({ id: 'ev-hora', etiqueta: 'Hora de inicio', control: entradas.hora }),
    ),
    el(
      'div',
      { class: 'eventos-pareja' },
      campo({ id: 'ev-duracion', etiqueta: 'Duración (minutos)', control: entradas.duration_min }),
      campo({ id: 'ev-aforo', etiqueta: 'Plazas (opcional)', control: entradas.capacity }),
    ),
    campo({ id: 'ev-lugar', etiqueta: 'Lugar', control: entradas.location, ayuda: 'Sala principal, playa de la Perola…' }),
    campo({
      id: 'ev-precio',
      etiqueta: 'Precio en euros (opcional)',
      control: entradas.price,
      ayuda: 'Solo informativo: la web no cobra ni gestiona reservas. El pago se hace fuera de la web.',
    }),
    campo({
      id: 'ev-resumen',
      etiqueta: 'Resumen breve',
      control: entradas.summary,
      ayuda: `Una o dos frases, máximo ${MAX_SHORT_TEXT_LENGTH} caracteres. Es lo que se ve en la tarjeta del evento.`,
    }),
    campo({ id: 'ev-descripcion', etiqueta: 'Descripción completa', control: entradas.description }),
    campo({ id: 'ev-imagen', etiqueta: 'Imagen (opcional)', control: entradas.image_url, ayuda: 'Enlace a la imagen, o una ruta del sitio que empiece por /.' }),
    campo({
      id: 'ev-reserva',
      etiqueta: 'Enlace de reserva (opcional)',
      control: entradas.booking_url,
      ayuda: 'Si usas un formulario o WhatsApp para apuntarse, pega aquí el enlace.',
    }),
    el(
      'div',
      { class: 'eventos-campo eventos-campo--fila' },
      entradas.visible,
      el(
        'label',
        { class: 'eventos-campo__etiqueta', for: 'ev-visible' },
        'Mostrar en la web cuando esté publicado',
      ),
    ),
    el('p', {
      class: 'eventos-nota',
      text: 'Al guardar, el evento queda en el panel. Para que se vea en la web hay que publicarlo y después publicar los cambios desde «Publicaciones».',
    }),
  );

  /** Datos del formulario en el formato de la tabla `events`. */
  function valores() {
    const precio = euroACentimos(entradas.price.value);
    const aforo = enteroONull(entradas.capacity.value);
    const duracion = enteroONull(entradas.duration_min.value);
    return {
      title: textoONull(entradas.title.value),
      slug: textoONull(entradas.slug.value) || slugify(entradas.title.value),
      summary: textoONull(entradas.summary.value),
      description: textoONull(entradas.description.value),
      starts_at: isoDesdeReloj(entradas.fecha.value, entradas.hora.value),
      duration_min: duracion,
      location: textoONull(entradas.location.value),
      capacity: aforo,
      price_cents: precio,
      image_url: textoONull(entradas.image_url.value),
      booking_url: textoONull(entradas.booking_url.value),
      visible: entradas.visible.checked,
    };
  }

  /** Errores propios del formulario, previos a `validateEvent`. */
  function erroresLocales(datos) {
    const errores = {};
    if (!entradas.fecha.value || !entradas.hora.value) {
      errores.starts_at = 'Indica la fecha y la hora del evento.';
    } else if (!datos.starts_at) {
      errores.starts_at = 'La fecha o la hora no son válidas.';
    }
    if (Number.isNaN(datos.price_cents)) {
      errores.price_cents = 'El precio debe ser un número, por ejemplo 12 o 12,50.';
    }
    if (Number.isNaN(datos.capacity)) errores.capacity = 'Las plazas deben ser un número entero.';
    if (Number.isNaN(datos.duration_min)) errores.duration_min = 'La duración debe ser un número de minutos.';
    if (datos.slug && slugsOcupados.has(datos.slug)) {
      errores.slug = 'Ya hay otro evento con esa dirección web. Cámbiala.';
    }
    return errores;
  }

  const CAMPO_POR_ERROR = {
    title: 'ev-title',
    slug: 'ev-slug',
    starts_at: 'ev-fecha',
    duration_min: 'ev-duracion',
    capacity: 'ev-aforo',
    price_cents: 'ev-precio',
    summary: 'ev-resumen',
    description: 'ev-descripcion',
    image_url: 'ev-imagen',
    booking_url: 'ev-reserva',
    status: 'ev-title',
  };

  function limpiarErrores() {
    for (const nodo of formulario.querySelectorAll('.eventos-campo__error')) nodo.textContent = '';
    for (const nodo of formulario.querySelectorAll('[aria-invalid]')) nodo.removeAttribute('aria-invalid');
  }

  /** Pinta los errores y devuelve el primer control afectado. */
  function pintarErrores(errores) {
    limpiarErrores();
    let primero = null;
    for (const [clave, mensaje] of Object.entries(errores)) {
      const id = CAMPO_POR_ERROR[clave] || 'ev-title';
      const aviso = formulario.querySelector(`#${id}-error`);
      const control = formulario.querySelector(`#${id}`);
      if (aviso) aviso.textContent = mensaje;
      if (control) {
        control.setAttribute('aria-invalid', 'true');
        control.setAttribute('aria-describedby', `${id}-error`);
        if (!primero) primero = control;
      }
    }
    return primero;
  }

  return { nodo: formulario, valores, erroresLocales, pintarErrores, limpiarErrores };
}

/* ══════════ Vista ══════════ */

/**
 * Monta la vista de eventos.
 * @param {HTMLElement} contenedor
 * @param {object} ctx contexto del panel: `{ repo, usuario, puede }`
 * @returns {Promise<Function>} función de desmontaje
 */
export async function montar(contenedor, ctx = {}) {
  inyectarEstilos();

  const estado = {
    vivo: true,
    repo: ctx.repo || ctx.repositorio || null,
    usuario: ctx.usuario || ctx.user || null,
    eventos: [],
    filtro: 'todos',
    error: null,
  };

  contenedor.classList.add('vista-eventos');
  contenedor.setAttribute('aria-busy', 'true');
  vaciar(contenedor).appendChild(skeleton(4));

  const puedeEditar = () => permitido(ctx, estado.usuario, 'editar', ROLES_EDICION);

  async function cargar() {
    estado.error = null;
    if (!estado.repo) estado.repo = await getRepository();
    if (!estado.usuario && typeof estado.repo.currentUser === 'function') {
      estado.usuario = await estado.repo.currentUser().catch(() => null);
    }
    estado.eventos = await estado.repo.listEvents();
  }

  async function recargar() {
    try {
      estado.eventos = await estado.repo.listEvents();
    } catch (error) {
      toast(error?.message || 'No se ha podido actualizar la lista de eventos.', 'error');
    }
    if (estado.vivo) pintar();
  }

  /* ---- Acciones ---- */

  function slugsDe(exceptoId) {
    return new Set(estado.eventos.filter((ev) => ev.id !== exceptoId).map((ev) => ev.slug).filter(Boolean));
  }

  function abrirFormulario(evento, { duplicar = false } = {}) {
    const esNuevo = !evento?.id || duplicar;
    const ocupados = slugsDe(duplicar ? null : evento?.id);
    const base = duplicar
      ? {
          ...evento,
          id: null,
          title: `${evento.title} (copia)`,
          slug: slugUnico(`${evento.slug || slugify(evento.title)}-copia`, ocupados),
          status: EVENT_STATUS.DRAFT,
          visible: false,
        }
      : evento;

    const formulario = construirFormulario(base, ocupados);

    async function guardar() {
      const datos = formulario.valores();
      const errores = { ...formulario.erroresLocales(datos) };
      const validacion = validateEvent({ ...datos, status: esNuevo ? EVENT_STATUS.DRAFT : evento.status });
      if (!validacion.ok) Object.assign(errores, validacion.errors);

      if (Object.keys(errores).length > 0) {
        const primero = formulario.pintarErrores(errores);
        if (primero) primero.focus();
        toast('Revisa los campos marcados en rojo.', 'error');
        return;
      }
      formulario.limpiarErrores();

      try {
        if (esNuevo) {
          await estado.repo.createEvent({ ...datos, status: EVENT_STATUS.DRAFT });
          toast('Evento creado como borrador.', 'ok');
        } else {
          await estado.repo.updateEvent(evento.id, datos);
          toast('Evento guardado.', 'ok');
        }
        cerrarModal();
        await recargar();
      } catch (error) {
        const mensaje = error?.message || 'No se ha podido guardar el evento.';
        if (/slug|direcci/i.test(mensaje)) formulario.pintarErrores({ slug: mensaje });
        toast(mensaje, 'error');
      }
    }

    formulario.nodo.addEventListener('submit', (ev) => {
      ev.preventDefault();
      guardar();
    });

    abrirModal({
      titulo: esNuevo ? 'Nuevo evento' : 'Editar evento',
      contenido: formulario.nodo,
      acciones: [
        { texto: 'Cancelar', variante: 'secundario' },
        { texto: esNuevo ? 'Crear evento' : 'Guardar cambios', variante: 'primario', cerrar: false, onClick: guardar },
      ],
    });
  }

  async function cambiarEstado(evento, cambios, mensajeOk) {
    try {
      await estado.repo.updateEvent(evento.id, cambios);
      toast(mensajeOk, 'ok');
      await recargar();
    } catch (error) {
      toast(error?.message || 'No se ha podido cambiar el estado del evento.', 'error');
    }
  }

  async function publicar(evento) {
    await cambiarEstado(
      evento,
      { status: EVENT_STATUS.PUBLISHED, visible: true },
      'Evento publicado. Recuerda publicar los cambios para que aparezca en la web.',
    );
  }

  async function cancelar(evento) {
    const ok = await confirmar({
      titulo: '¿Cancelar el evento?',
      mensaje:
        `«${evento.title}» quedará marcado como cancelado.\n` +
        'Si ya estaba publicado, la web lo seguirá mostrando con el aviso de cancelado ' +
        '(así lo ve quien ya se había apuntado). El cambio llega a la web al publicar.',
      textoOk: 'Sí, cancelar el evento',
      textoCancelar: 'No, dejarlo como está',
      peligro: true,
    });
    if (!ok) return;
    await cambiarEstado(evento, { status: EVENT_STATUS.CANCELLED }, 'Evento cancelado.');
  }

  async function archivar(evento) {
    const ok = await confirmar({
      titulo: '¿Archivar el evento?',
      mensaje:
        `«${evento.title}» dejará de mostrarse en la web y se irá al filtro «Archivados».\n` +
        'No se borra nada: puedes recuperarlo cuando quieras.',
      textoOk: 'Sí, archivar',
      textoCancelar: 'No, dejarlo',
      peligro: true,
    });
    if (!ok) return;
    await cambiarEstado(evento, { status: EVENT_STATUS.ARCHIVED, visible: false }, 'Evento archivado.');
  }

  async function volverABorrador(evento) {
    await cambiarEstado(
      evento,
      { status: EVENT_STATUS.DRAFT, visible: false },
      'Evento devuelto a borrador: ya no se mostrará en la web.',
    );
  }

  /* ---- Pintado ---- */

  function tarjeta(evento, ahoraISO) {
    const editable = puedeEditar();
    const pasado = String(evento.starts_at || '') < ahoraISO;
    const estadoEvento = evento.status || EVENT_STATUS.DRAFT;

    const chips = el(
      'div',
      { class: 'eventos-chips' },
      el('span', {
        class: `eventos-chip eventos-chip--${estadoEvento}`,
        text: EVENT_STATUS_LABELS[estadoEvento] || estadoEvento,
      }),
      estadoEvento === EVENT_STATUS.PUBLISHED && evento.visible === false
        ? el('span', { class: 'eventos-chip eventos-chip--aviso', text: 'Oculto en la web' })
        : null,
      pasado ? el('span', { class: 'eventos-chip eventos-chip--archived', text: 'Ya ha pasado' }) : null,
    );

    const datos = el(
      'ul',
      { class: 'eventos-tarjeta__datos' },
      evento.location ? el('li', { text: `Lugar: ${evento.location}` }) : null,
      evento.duration_min ? el('li', { text: `Duración: ${evento.duration_min} min` }) : null,
      evento.capacity !== null && evento.capacity !== undefined
        ? el('li', { text: `Plazas: ${evento.capacity}` })
        : null,
      evento.price_cents !== null && evento.price_cents !== undefined && evento.price_cents !== ''
        ? el('li', { text: `Precio: ${precioLegible(evento.price_cents)} (informativo)` })
        : null,
      evento.booking_url ? el('li', { text: 'Tiene enlace de reserva' }) : null,
    );

    const boton = (texto, variante, onClick, titulo) =>
      el(
        'button',
        {
          type: 'button',
          class: `boton boton--${variante}`,
          disabled: !editable,
          title: editable ? titulo || null : SIN_PERMISO,
          onClick: editable ? onClick : null,
        },
        texto,
      );

    const acciones = el(
      'div',
      { class: 'eventos-acciones' },
      boton('Editar', 'secundario', () => abrirFormulario(evento)),
      boton('Duplicar', 'secundario', () => abrirFormulario(evento, { duplicar: true }), 'Crea una copia en borrador'),
      estadoEvento !== EVENT_STATUS.PUBLISHED
        ? boton('Publicar', 'primario', () => publicar(evento), 'Lo prepara para que se vea en la web')
        : null,
      estadoEvento !== EVENT_STATUS.CANCELLED && estadoEvento !== EVENT_STATUS.ARCHIVED
        ? boton('Cancelar', 'peligro', () => cancelar(evento))
        : null,
      estadoEvento !== EVENT_STATUS.ARCHIVED ? boton('Archivar', 'peligro', () => archivar(evento)) : null,
      estadoEvento === EVENT_STATUS.CANCELLED || estadoEvento === EVENT_STATUS.ARCHIVED
        ? boton('Volver a borrador', 'secundario', () => volverABorrador(evento))
        : null,
    );

    return el(
      'li',
      { class: ['eventos-tarjeta', pasado ? 'eventos-tarjeta--pasado' : null] },
      el('p', { class: 'eventos-tarjeta__fecha', text: fechaLegible(evento.starts_at) }),
      el('h3', { class: 'eventos-tarjeta__titulo', text: evento.title || 'Evento sin título' }),
      chips,
      evento.summary ? el('p', { class: 'eventos-tarjeta__resumen', text: evento.summary }) : null,
      datos.childNodes.length ? datos : null,
      acciones,
    );
  }

  function pintar() {
    vaciar(contenedor);
    contenedor.removeAttribute('aria-busy');

    if (estado.error) {
      contenedor.appendChild(
        estadoVacio({
          titulo: 'No se han podido cargar los eventos',
          mensaje: estado.error,
          accion: {
            texto: 'Reintentar',
            onClick: async () => {
              contenedor.setAttribute('aria-busy', 'true');
              vaciar(contenedor).appendChild(skeleton(4));
              try {
                await cargar();
              } catch (error) {
                estado.error = error?.message || 'No se han podido cargar los eventos.';
              }
              if (estado.vivo) pintar();
            },
          },
        }),
      );
      return;
    }

    const editable = puedeEditar();
    const conteo = (valor) =>
      valor === 'todos'
        ? estado.eventos.length
        : estado.eventos.filter((ev) => (ev.status || EVENT_STATUS.DRAFT) === valor).length;

    const cabecera = el(
      'header',
      { class: 'eventos-cabecera' },
      el(
        'div',
        null,
        el('h1', { class: 'eventos-titulo titulo-vista', text: 'Eventos' }),
        el('p', {
          class: 'eventos-intro',
          text: 'Talleres, baños de sonido y encuentros puntuales. Los precios son informativos: la web no cobra ni reserva plazas.',
        }),
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'boton boton--primario',
          disabled: !editable,
          title: editable ? null : SIN_PERMISO,
          onClick: editable ? () => abrirFormulario(null) : null,
        },
        'Nuevo evento',
      ),
    );

    const filtros = el(
      'div',
      { class: 'eventos-filtros', role: 'group', 'aria-label': 'Filtrar eventos por estado' },
      FILTROS.map((filtro) =>
        el(
          'button',
          {
            type: 'button',
            class: 'eventos-filtro',
            'aria-pressed': String(estado.filtro === filtro.valor),
            onClick: () => {
              estado.filtro = filtro.valor;
              pintar();
            },
          },
          `${filtro.etiqueta} (${conteo(filtro.valor)})`,
        ),
      ),
    );

    contenedor.appendChild(cabecera);
    if (!editable) {
      contenedor.appendChild(el('p', { class: 'eventos-nota', text: SIN_PERMISO }));
    }
    contenedor.appendChild(filtros);

    const visibles = estado.eventos
      .filter((ev) => estado.filtro === 'todos' || (ev.status || EVENT_STATUS.DRAFT) === estado.filtro)
      .sort((a, b) => String(a.starts_at || '').localeCompare(String(b.starts_at || '')));

    if (visibles.length === 0) {
      contenedor.appendChild(
        estadoVacio({
          titulo: estado.eventos.length === 0 ? 'Todavía no hay eventos' : 'Ningún evento con ese estado',
          mensaje:
            estado.eventos.length === 0
              ? 'Cuando organices un taller o un baño de sonido, créalo aquí y publícalo cuando esté listo.'
              : 'Prueba con otro filtro para ver el resto de eventos.',
          accion:
            editable && estado.eventos.length === 0
              ? { texto: 'Crear el primer evento', onClick: () => abrirFormulario(null) }
              : null,
        }),
      );
      return;
    }

    const ahoraISO = new Date().toISOString();
    const lista = el('ul', { class: 'eventos-lista' });
    for (const evento of visibles) lista.appendChild(tarjeta(evento, ahoraISO));
    contenedor.appendChild(lista);
  }

  try {
    await cargar();
  } catch (error) {
    estado.error = error?.message || 'No se han podido cargar los eventos.';
  }
  if (!estado.vivo) return () => {};
  pintar();

  return function desmontar() {
    estado.vivo = false;
    contenedor.classList.remove('vista-eventos');
  };
}

export default montar;
