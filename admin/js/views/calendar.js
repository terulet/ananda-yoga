/**
 * Ananda Yoga · Panel · Vista de Calendario
 * ------------------------------------------
 * Todo lo que ocurre sobre una FECHA concreta, sin tocar la serie semanal
 * (contrato §1, tablas `schedule_exceptions` y `closures`):
 *
 *   A. Calendario semanal navegable con las sesiones ya expandidas.
 *   B. Acciones sobre una sesión suelta: cancelar, restaurar, cambiar, añadir.
 *   E. Copiar el horario de una semana a otra, con previsualización obligatoria.
 *   F. Festivos y cierres del centro.
 *
 * Principio de la vista: las clases recurrentes NUNCA se modifican desde aquí.
 * Un día festivo no borra la clase de los martes: se guarda un cierre y la
 * sesión de ese martes aparece cancelada al expandir el horario. Así el día que
 * se quita el cierre, la clase vuelve sola.
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { getRepository } from '../../../js/data/repository.js';
import {
  addDays,
  applyClosures,
  daysBetween,
  expandSchedule,
  isValidDateISO,
  planCopyWeek,
  weekRange,
} from '../../../js/shared/schedule-core.js';
import {
  DEFAULT_CLOSURE_REASON,
  DEFAULT_DURATION_MIN,
  EXCEPTION_TYPE,
  MAX_DURATION_MIN,
  MAX_TITLE_LENGTH,
  MIN_DURATION_MIN,
  ROLES,
  SESSION_STATUS,
  TIMEZONE,
  WEEKDAY_NAMES,
  WEEKDAY_SHORT_NAMES,
} from '../../../js/shared/constants.js';
import {
  abrirModal,
  cerrarModal,
  confirmar,
  el,
  estadoVacio,
  fmtDiaLargo,
  fmtFecha,
  fmtHora,
  skeleton,
  toast,
  vaciar,
} from '../ui.js';

/* ══════════ Constantes de la vista ══════════ */

/** Roles que pueden tocar el calendario (contrato §5). */
const ROLES_EDICION = Object.freeze([ROLES.OWNER, ROLES.EDITOR]);

const SIN_PERMISO =
  'Tu cuenta es de solo lectura: puedes consultar el calendario, pero no cambiarlo.';

const SECCIONES = Object.freeze([
  { clave: 'semana', etiqueta: 'Semana' },
  { clave: 'copiar', etiqueta: 'Copiar semana' },
  { clave: 'cierres', etiqueta: 'Festivos y cierres' },
]);

/** Etiquetas de los estados que distingue el calendario. */
const ESTADO_ETIQUETAS = Object.freeze({
  programada: 'Programada',
  cancelada: 'Cancelada',
  cerrada: 'Centro cerrado',
  movida: 'Cambio de hora',
  modificada: 'Modificada',
  suelta: 'Sesión suelta',
  completa: 'Completa',
  espera: 'Lista de espera',
});

/** Leyenda del calendario, en el mismo orden que se explica a la usuaria. */
const LEYENDA = Object.freeze([
  'programada',
  'movida',
  'modificada',
  'suelta',
  'cancelada',
]);

const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Un cierre más largo que esto casi siempre es un error de tecleo. */
const MAX_DIAS_CIERRE = 366;

/* ══════════ Permisos ══════════ */

function rolActual(ctx, usuario) {
  return ctx?.rol || ctx?.usuario?.role || ctx?.user?.role || usuario?.role || ROLES.VIEWER;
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

/* ══════════ Fechas ══════════ */

let formateadorFecha = null;

/** Hoy en la zona del centro, como fecha ISO. */
function hoyISO() {
  const ahora = new Date();
  try {
    if (!formateadorFecha) {
      formateadorFecha = new Intl.DateTimeFormat('es-ES', {
        timeZone: TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
    }
    const partes = {};
    for (const parte of formateadorFecha.formatToParts(ahora)) {
      if (parte.type !== 'literal') partes[parte.type] = parte.value;
    }
    if (partes.year && partes.month && partes.day) {
      return `${partes.year}-${partes.month}-${partes.day}`;
    }
  } catch {
    /* navegador sin base de zonas horarias: se usa la hora del equipo */
  }
  const dosDigitos = (n) => String(n).padStart(2, '0');
  return `${ahora.getFullYear()}-${dosDigitos(ahora.getMonth() + 1)}-${dosDigitos(ahora.getDate())}`;
}

/** Lunes de la semana que contiene una fecha; si la fecha no vale, la de hoy. */
function lunesDe(fechaISO) {
  const rango = weekRange(fechaISO) || weekRange(hoyISO());
  return rango ? rango.from : hoyISO();
}

/** «del 20/07/2026 al 26/07/2026». */
function rotuloSemana(lunes) {
  const rango = weekRange(lunes);
  if (!rango) return '';
  return `del ${fmtFecha(rango.from)} al ${fmtFecha(rango.to)}`;
}

/** Las siete fechas de una semana, empezando en lunes. */
function diasDeSemana(lunes) {
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const fecha = addDays(lunes, i);
    if (fecha) dias.push(fecha);
  }
  return dias;
}

/* ══════════ Texto y números ══════════ */

function textoONull(valor) {
  const texto = String(valor ?? '').trim();
  return texto === '' ? null : texto;
}

/** Entero, `null` si viene vacío, `NaN` si no es un número. */
function enteroONull(valor) {
  const texto = String(valor ?? '').trim();
  if (texto === '') return null;
  const numero = Number(texto);
  return Number.isFinite(numero) ? Math.trunc(numero) : Number.NaN;
}

/** «1 sesión» / «3 sesiones». */
function plural(cantidad, singular, pluralTexto) {
  return `${cantidad} ${cantidad === 1 ? singular : pluralTexto}`;
}

/* ══════════ Clasificación de sesiones ══════════ */

/** Índice de excepciones para saber de dónde viene cada sesión. */
function indexarExcepciones(excepciones) {
  const porId = new Map();
  const porClaseFecha = new Map();
  for (const excepcion of Array.isArray(excepciones) ? excepciones : []) {
    if (!excepcion || !excepcion.id) continue;
    porId.set(excepcion.id, excepcion);
    if (excepcion.recurring_class_id && excepcion.exception_date) {
      porClaseFecha.set(`${excepcion.recurring_class_id}|${excepcion.exception_date}`, excepcion);
    }
  }
  return { porId, porClaseFecha };
}

/** Excepción que ha dado origen (o ha alterado) una sesión, si la hay. */
function excepcionDe(sesion, indice) {
  if (!sesion) return null;
  if (typeof sesion.id === 'string' && sesion.id.startsWith('extra:')) {
    return indice.porId.get(sesion.id.slice(6)) || null;
  }
  if (!sesion.classId) return null;
  return indice.porClaseFecha.get(`${sesion.classId}|${sesion.date}`) || null;
}

/**
 * Clave visual de la sesión. Distingue lo que la usuaria necesita ver de un
 * vistazo: programada, movida, modificada, suelta, cancelada a mano o cancelada
 * por un cierre del centro.
 */
function claveEstado(sesion, excepcion) {
  if (sesion.status === SESSION_STATUS.CANCELLED) {
    return excepcion && excepcion.type === EXCEPTION_TYPE.CANCELLED ? 'cancelada' : 'cerrada';
  }
  if (excepcion && excepcion.type === EXCEPTION_TYPE.EXTRA) return 'suelta';
  if (sesion.status === SESSION_STATUS.MOVED) return 'movida';
  if (excepcion && excepcion.type === EXCEPTION_TYPE.MODIFIED) return 'modificada';
  if (sesion.status === SESSION_STATUS.FULL) return 'completa';
  if (sesion.status === SESSION_STATUS.WAITLIST) return 'espera';
  return 'programada';
}

/* ══════════ Estilos de la vista ══════════ */

const ID_ESTILOS = 'estilos-vista-calendario';

const CSS = `
.vista-calendario { display: grid; gap: 1rem; }
.cal-cabecera { display: grid; gap: .3rem; }
.cal-titulo { margin: 0; font-size: 1.35rem; line-height: 1.2; }
.cal-intro { margin: 0; font-size: .88rem; color: var(--texto-suave); max-width: 62ch; }
.cal-vivo { margin: 0; font-size: .85rem; font-weight: 600; color: var(--texto-suave); }
.cal-vivo:empty { display: none; }
.cal-nota { margin: 0; font-size: .82rem; color: var(--texto-tenue); max-width: 62ch; }

.cal-tabs { display: flex; flex-wrap: wrap; gap: .4rem; }
.cal-panel { display: grid; gap: 1rem; }
.cal-panel:focus { outline: none; }
.cal-panel:focus-visible { outline: 3px solid var(--foco); outline-offset: 4px; border-radius: var(--radio); }

.cal-barra { display: flex; flex-wrap: wrap; gap: .45rem; align-items: center; }
.cal-barra__espacio { margin-left: auto; }
.cal-rotulo { margin: 0; font-size: 1rem; font-weight: 700; }

.cal-semana { display: grid; gap: .6rem; }
@media (min-width: 62rem) {
  .cal-semana { grid-template-columns: repeat(7, minmax(0, 1fr)); align-items: start; }
}

.cal-dia {
  display: grid; gap: .45rem; padding: .6rem;
  border: 1px solid var(--borde); border-radius: var(--radio); background: var(--superficie);
}
.cal-dia--hoy { border-color: var(--turquesa); box-shadow: inset 0 0 0 1px var(--turquesa); }
.cal-dia--cerrado { background: var(--peligro-fondo); }
.cal-dia__titulo {
  margin: 0; display: flex; flex-wrap: wrap; gap: .3rem; align-items: baseline;
  font-size: .82rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
  color: var(--texto-tenue);
}
.cal-dia__numero { font-size: 1.05rem; color: var(--texto); }
.cal-dia__cierre { margin: 0; font-size: .78rem; font-weight: 600; color: var(--peligro); }
.cal-dia__lista { display: grid; gap: .4rem; }
.cal-dia__vacio { margin: 0; font-size: .82rem; color: var(--texto-tenue); }

.cal-sesion {
  display: grid; gap: .15rem; width: 100%; min-height: var(--toque);
  padding: .5rem .6rem; text-align: left; font: inherit; color: inherit; cursor: pointer;
  background: var(--superficie-suave); border: 1px solid var(--borde);
  border-left: 4px solid var(--azul); border-radius: var(--radio-chico);
}
.cal-sesion:hover { background: var(--superficie-2); }
.cal-sesion:focus-visible { outline: 3px solid var(--foco); outline-offset: 2px; }
.cal-sesion__hora { font-size: .95rem; font-weight: 700; }
.cal-sesion__titulo { font-size: .9rem; }
.cal-sesion__meta { font-size: .78rem; color: var(--texto-tenue); }
.cal-sesion--movida { border-left-color: var(--agua); }
.cal-sesion--modificada { border-left-color: var(--alerta); }
.cal-sesion--suelta { border-left-color: var(--turquesa); border-style: dashed; }
.cal-sesion--completa { border-left-color: var(--peligro); }
.cal-sesion--espera { border-left-color: var(--alerta); }
.cal-sesion--cancelada,
.cal-sesion--cerrada { border-left-color: var(--peligro); background: var(--peligro-fondo); }
.cal-sesion--cancelada .cal-sesion__titulo,
.cal-sesion--cerrada .cal-sesion__titulo { text-decoration: line-through; }

.chip--cerrada { color: var(--peligro); background: var(--peligro-fondo); }
.chip--modificada { color: var(--alerta); background: var(--alerta-fondo); }
.chip--suelta { color: var(--agua); background: transparent; border-style: dashed; }

.cal-leyenda { display: flex; flex-wrap: wrap; gap: .35rem .8rem; margin: 0; font-size: .78rem; color: var(--texto-tenue); }
.cal-leyenda__punto {
  display: inline-block; width: .65rem; height: .65rem; margin-right: .35rem;
  border-radius: 2px; background: var(--azul); vertical-align: baseline;
}
.cal-leyenda__punto--movida { background: var(--agua); }
.cal-leyenda__punto--modificada { background: var(--alerta); }
.cal-leyenda__punto--suelta { background: var(--turquesa); }
.cal-leyenda__punto--cancelada { background: var(--peligro); }

.cal-bloque {
  display: grid; gap: .8rem; padding: 1rem;
  border: 1px solid var(--borde); border-radius: var(--radio); background: var(--superficie);
}
.cal-bloque__titulo { margin: 0; font-size: 1.05rem; line-height: 1.25; }
.cal-bloque__texto { margin: 0; font-size: .88rem; color: var(--texto-suave); }

.cal-casillas { display: grid; gap: .2rem; max-height: 18rem; overflow-y: auto; -webkit-overflow-scrolling: touch; }
.cal-casilla {
  display: flex; align-items: center; gap: .6rem; min-height: var(--toque);
  padding: .2rem .3rem; font-size: .9rem; cursor: pointer;
}
.cal-casilla input { flex: none; width: 1.25rem; height: 1.25rem; accent-color: var(--azul); }
.cal-casilla__meta { color: var(--texto-tenue); font-size: .8rem; }

.cal-resultado { display: grid; gap: .7rem; }
.cal-grupo { display: grid; gap: .25rem; }
.cal-grupo__titulo { margin: 0; font-size: .88rem; font-weight: 700; }
.cal-grupo__titulo--ok { color: var(--exito); }
.cal-grupo__titulo--aviso { color: var(--alerta); }
.cal-grupo__titulo--error { color: var(--peligro); }
.cal-grupo__lista { display: grid; gap: .15rem; margin: 0; padding: 0; list-style: none; font-size: .85rem; color: var(--texto-suave); }
.cal-grupo__lista li { padding-left: .9rem; text-indent: -.9rem; }

.cal-lista { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
.cal-item {
  display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; justify-content: space-between;
  padding: .6rem .7rem; border: 1px solid var(--borde); border-radius: var(--radio-chico);
  background: var(--superficie-suave);
}
.cal-item__texto { display: grid; gap: .1rem; font-size: .9rem; }
.cal-item__meta { font-size: .78rem; color: var(--texto-tenue); }

.cal-detalle { display: grid; gap: .35rem; margin: 0 0 .9rem; padding: 0; font-size: .9rem; }
.cal-detalle div { display: flex; flex-wrap: wrap; gap: .4rem; }
.cal-detalle dt { font-weight: 700; color: var(--texto-tenue); }
.cal-detalle dd { margin: 0; }
.cal-acciones-modal { display: grid; gap: .5rem; }
`;

function inyectarEstilos() {
  if (document.getElementById(ID_ESTILOS)) return;
  document.head.appendChild(el('style', { id: ID_ESTILOS, html: CSS }));
}

/* ══════════ Piezas de formulario (reutilizan admin.css) ══════════ */

function control(tag, props) {
  return el(tag, { class: 'campo__control', ...props });
}

function campo({ id, etiqueta, control: nodo, ayuda, clase }) {
  if (ayuda && nodo) nodo.setAttribute('aria-describedby', `${id}-ayuda`);
  return el(
    'div',
    { class: ['campo', clase] },
    el('label', { class: 'campo__etiqueta', for: id }, etiqueta),
    nodo,
    ayuda ? el('p', { class: 'campo__ayuda', id: `${id}-ayuda`, text: ayuda }) : null,
    el('p', { class: 'campo__error', id: `${id}-error`, role: 'alert' }),
  );
}

function limpiarErrores(formulario) {
  for (const nodo of formulario.querySelectorAll('.campo__error')) nodo.textContent = '';
  for (const nodo of formulario.querySelectorAll('[aria-invalid]')) nodo.removeAttribute('aria-invalid');
}

/**
 * Pinta los errores junto a su campo y lleva el foco al primero.
 * @param {HTMLElement} formulario
 * @param {Object<string,string>} errores mapa `idDelCampo → mensaje`
 * @returns {boolean} true si no había errores
 */
function marcarErrores(formulario, errores) {
  limpiarErrores(formulario);
  let primero = null;
  for (const [id, mensaje] of Object.entries(errores)) {
    const aviso = formulario.querySelector(`#${id}-error`);
    const nodo = formulario.querySelector(`#${id}`);
    if (aviso) aviso.textContent = mensaje;
    if (nodo) {
      nodo.setAttribute('aria-invalid', 'true');
      if (!primero) primero = nodo;
    }
  }
  if (primero) primero.focus();
  return Object.keys(errores).length === 0;
}

/** Desplegable de profesoras con una opción neutra al principio. */
function selectorProfesoras(id, profesoras, seleccionada, textoNeutro) {
  const selector = control('select', { id, name: id });
  selector.appendChild(el('option', { value: '' }, textoNeutro));
  for (const profesora of profesoras) {
    selector.appendChild(el('option', { value: profesora.id }, profesora.name || 'Sin nombre'));
  }
  selector.value = seleccionada || '';
  return selector;
}

/** Desplegable de prácticas. */
function selectorPracticas(id, practicas, seleccionada) {
  const selector = control('select', { id, name: id, required: true });
  selector.appendChild(el('option', { value: '' }, 'Elige una práctica'));
  for (const practica of practicas) {
    selector.appendChild(el('option', { value: practica.id }, practica.name || practica.slug));
  }
  selector.value = seleccionada || '';
  return selector;
}

/* ══════════ Vista ══════════ */

/**
 * Monta la vista de calendario.
 * @param {HTMLElement} contenedor
 * @param {object} ctx contexto del panel: `{ repo, usuario, rol, puede }`
 * @returns {Promise<Function>} función de desmontaje
 */
export async function montar(contenedor, ctx = {}) {
  inyectarEstilos();

  const estado = {
    vivo: true,
    repo: ctx.repo || ctx.repositorio || null,
    usuario: ctx.usuario || ctx.user || null,
    practices: [],
    teachers: [],
    classes: [],
    exceptions: [],
    closures: [],
    lunes: lunesDe(hoyISO()),
    seccion: 'semana',
    error: null,
    copia: null,
    nodoVivo: null,
    nodoPanel: null,
  };

  contenedor.classList.add('vista-calendario');
  contenedor.setAttribute('aria-busy', 'true');
  vaciar(contenedor).appendChild(skeleton(6));

  const puedeEditar = () => permitido(ctx, estado.usuario, 'editar', ROLES_EDICION);

  /* ---- Datos ---- */

  async function cargar() {
    estado.error = null;
    if (!estado.repo) estado.repo = await getRepository();
    if (!estado.usuario && typeof estado.repo.currentUser === 'function') {
      estado.usuario = await estado.repo.currentUser().catch(() => null);
    }
    const [practices, teachers, classes, exceptions, closures] = await Promise.all([
      estado.repo.listPractices(),
      estado.repo.listTeachers(),
      estado.repo.listClasses(),
      estado.repo.listExceptions(),
      estado.repo.listClosures(),
    ]);
    estado.practices = Array.isArray(practices) ? practices : [];
    estado.teachers = Array.isArray(teachers) ? teachers : [];
    estado.classes = Array.isArray(classes) ? classes : [];
    estado.exceptions = Array.isArray(exceptions) ? exceptions : [];
    estado.closures = Array.isArray(closures) ? closures : [];
  }

  /** Vuelve a leer lo que cambia al editar y repinta la sección abierta. */
  async function recargar({ anuncio } = {}) {
    try {
      const [classes, exceptions, closures] = await Promise.all([
        estado.repo.listClasses(),
        estado.repo.listExceptions(),
        estado.repo.listClosures(),
      ]);
      estado.classes = Array.isArray(classes) ? classes : estado.classes;
      estado.exceptions = Array.isArray(exceptions) ? exceptions : estado.exceptions;
      estado.closures = Array.isArray(closures) ? closures : estado.closures;
    } catch (error) {
      toast(error?.message || 'No se ha podido actualizar el calendario.', 'error');
    }
    if (!estado.vivo) return;
    estado.copia = null; // la previsualización guardada ya no vale
    pintarPanel({ enfocar: true });
    if (anuncio) anunciar(anuncio);
  }

  /** Sesiones ya expandidas de un rango (contrato §3). */
  function sesionesDe(desde, hasta) {
    return expandSchedule({
      classes: estado.classes,
      exceptions: estado.exceptions,
      closures: estado.closures,
      practices: estado.practices,
      teachers: estado.teachers,
      from: desde,
      to: hasta,
    });
  }

  function practicasOrdenadas() {
    return estado.practices
      .filter((practica) => practica && practica.id)
      .slice()
      .sort((a, b) => {
        const ordenA = Number(a.sort_order ?? 999);
        const ordenB = Number(b.sort_order ?? 999);
        if (ordenA !== ordenB) return ordenA - ordenB;
        return String(a.name || '').localeCompare(String(b.name || ''), 'es');
      });
  }

  function profesorasOrdenadas() {
    return estado.teachers
      .filter((profesora) => profesora && profesora.id && profesora.active !== false)
      .slice()
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
  }

  function claseDe(id) {
    return estado.classes.find((cls) => cls.id === id) || null;
  }

  /** Cierre que cubre una fecha, si lo hay. */
  function cierreDe(fechaISO) {
    return (
      estado.closures.find(
        (cierre) => fechaISO >= String(cierre.start_date) && fechaISO <= String(cierre.end_date),
      ) || null
    );
  }

  /* ---- Avisos ---- */

  function anunciar(texto) {
    if (estado.nodoVivo) estado.nodoVivo.textContent = String(texto || '');
  }

  /* ---- Escritura ---- */

  /**
   * Sustituye la excepción de una sesión. El índice único (clase, fecha) obliga a
   * borrar antes de crear; las sesiones sueltas no tienen ese índice, así que se
   * crean primero y solo después se retira la anterior.
   */
  async function reemplazarExcepcion(existente, entrada) {
    if (entrada.type === EXCEPTION_TYPE.EXTRA) {
      const creada = await estado.repo.createException(entrada);
      if (existente) {
        try {
          await estado.repo.deleteException(existente.id);
        } catch (error) {
          console.warn('[ananda] La sesión suelta anterior no se ha podido retirar.', error);
        }
      }
      return creada;
    }
    if (existente) await estado.repo.deleteException(existente.id);
    return estado.repo.createException(entrada);
  }

  /**
   * Normaliza una sesión suelta: viaja siempre sin clase asociada, como hace el
   * repositorio local, para no chocar con el índice único (clase, fecha).
   */
  function comoSesionSuelta(entrada) {
    return { ...entrada, type: EXCEPTION_TYPE.EXTRA, recurring_class_id: null };
  }

  /* ---- Acciones sobre una sesión ---- */

  function abrirSesion(sesion, excepcion) {
    const clave = claveEstado(sesion, excepcion);
    const editable = puedeEditar();
    const esSuelta = clave === 'suelta';
    const cerradaPorCierre = clave === 'cerrada';
    const cancelada = sesion.status === SESSION_STATUS.CANCELLED;

    const detalle = el(
      'dl',
      { class: 'cal-detalle' },
      el('div', null, el('dt', { text: 'Día' }), el('dd', { text: fmtDiaLargo(sesion.date) })),
      el(
        'div',
        null,
        el('dt', { text: 'Hora' }),
        el('dd', { text: `${fmtHora(sesion.startTime)} · ${sesion.durationMin} min` }),
      ),
      el('div', null, el('dt', { text: 'Profesora' }), el('dd', { text: sesion.teacher || '—' })),
      sesion.capacity !== null && sesion.capacity !== undefined
        ? el('div', null, el('dt', { text: 'Aforo' }), el('dd', { text: String(sesion.capacity) }))
        : null,
      sesion.spotsAvailable !== null && sesion.spotsAvailable !== undefined
        ? el(
            'div',
            null,
            el('dt', { text: 'Plazas libres' }),
            el('dd', { text: String(sesion.spotsAvailable) }),
          )
        : null,
      el('div', null, el('dt', { text: 'Estado' }), el('dd', { text: ESTADO_ETIQUETAS[clave] })),
      sesion.reason
        ? el('div', null, el('dt', { text: 'Motivo' }), el('dd', { text: sesion.reason }))
        : null,
    );

    const boton = (texto, variante, onClick) =>
      el(
        'button',
        {
          type: 'button',
          class: `boton boton--${variante} boton--bloque`,
          disabled: !editable,
          title: editable ? null : SIN_PERMISO,
          onClick: editable ? onClick : null,
        },
        texto,
      );

    const acciones = el('div', { class: 'cal-acciones-modal' });

    if (cerradaPorCierre) {
      acciones.appendChild(
        el('p', {
          class: 'cal-nota',
          text:
            'Esta sesión está cancelada por un cierre del centro. Para recuperarla, quita el cierre ' +
            'en «Festivos y cierres»: la clase recurrente sigue intacta.',
        }),
      );
      acciones.appendChild(
        el(
          'button',
          {
            type: 'button',
            class: 'boton boton--secundario boton--bloque',
            onClick: () => {
              cerrarModal();
              cambiarSeccion('cierres');
            },
          },
          'Ir a festivos y cierres',
        ),
      );
    } else if (esSuelta) {
      acciones.appendChild(boton('Cambiar esta sesión suelta', 'secundario', () => abrirCambio(sesion, excepcion)));
      acciones.appendChild(boton('Quitar esta sesión suelta', 'peligro', () => quitarSuelta(sesion, excepcion)));
    } else if (cancelada) {
      acciones.appendChild(boton('Restaurar esta sesión', 'primario', () => restaurarSesion(sesion, excepcion)));
    } else {
      acciones.appendChild(boton('Cambiar solo esta sesión', 'secundario', () => abrirCambio(sesion, excepcion)));
      acciones.appendChild(boton('Cancelar esta sesión', 'peligro', () => abrirCancelacion(sesion)));
      if (excepcion) {
        acciones.appendChild(
          boton('Deshacer el cambio de este día', 'secundario', () => restaurarSesion(sesion, excepcion)),
        );
      }
    }

    if (!editable) {
      acciones.appendChild(el('p', { class: 'cal-nota', text: SIN_PERMISO }));
    }

    abrirModal({
      titulo: sesion.title || 'Sesión',
      contenido: el('div', null, detalle, acciones),
      acciones: [{ texto: 'Cerrar', variante: 'secundario' }],
    });
  }

  /** Cancelar una sesión concreta: crea una excepción `cancelled` con su motivo. */
  function abrirCancelacion(sesion) {
    const entradaMotivo = control('input', {
      id: 'cal-cancelar-motivo',
      type: 'text',
      maxlength: '160',
      value: '',
      placeholder: 'Festivo, formación, enfermedad…',
    });

    const formulario = el(
      'form',
      { class: 'formulario formulario--modal', novalidate: true, autocomplete: 'off' },
      el('p', {
        class: 'cal-nota',
        text: `Se cancela solo la sesión del ${fmtDiaLargo(sesion.date)}. La clase de todas las semanas no se toca.`,
      }),
      campo({
        id: 'cal-cancelar-motivo',
        etiqueta: 'Motivo (se ve en la web)',
        control: entradaMotivo,
        ayuda: 'Escríbelo en pocas palabras: es lo que leerán las alumnas.',
      }),
    );

    async function guardar() {
      const motivo = textoONull(entradaMotivo.value);
      if (!marcarErrores(formulario, motivo ? {} : { 'cal-cancelar-motivo': 'Indica el motivo de la cancelación.' })) {
        return;
      }
      try {
        await estado.repo.createException({
          recurring_class_id: sesion.classId,
          exception_date: sesion.date,
          type: EXCEPTION_TYPE.CANCELLED,
          reason: motivo,
        });
        cerrarModal();
        toast('Sesión cancelada. Publica los cambios para que se vea en la web.', 'ok');
        await recargar({ anuncio: `Cancelada la sesión de ${sesion.title} del ${fmtFecha(sesion.date)}.` });
      } catch (error) {
        toast(error?.message || 'No se ha podido cancelar la sesión.', 'error');
      }
    }

    formulario.addEventListener('submit', (evento) => {
      evento.preventDefault();
      guardar();
    });

    abrirModal({
      titulo: `Cancelar ${sesion.title}`,
      contenido: formulario,
      acciones: [
        { texto: 'No, dejarlo', variante: 'secundario' },
        { texto: 'Sí, cancelar la sesión', variante: 'peligro', cerrar: false, onClick: guardar },
      ],
    });
  }

  /** Deshacer la excepción de una fecha: la sesión vuelve a su horario normal. */
  async function restaurarSesion(sesion, excepcion) {
    if (!excepcion) {
      toast('Esta sesión no tiene ningún cambio guardado que deshacer.', 'info');
      return;
    }
    const ok = await confirmar({
      titulo: '¿Restaurar la sesión?',
      mensaje:
        `«${sesion.title}» del ${fmtDiaLargo(sesion.date)} volverá a su horario de siempre.\n` +
        'Se borra el cambio guardado para ese día; la clase recurrente no se toca.',
      textoOk: 'Sí, restaurar',
      textoCancelar: 'No, dejarlo',
    });
    if (!ok) return;
    try {
      await estado.repo.deleteException(excepcion.id);
      toast('Sesión restaurada.', 'ok');
      await recargar({ anuncio: `Restaurada la sesión de ${sesion.title} del ${fmtFecha(sesion.date)}.` });
    } catch (error) {
      toast(error?.message || 'No se ha podido restaurar la sesión.', 'error');
    }
  }

  /** Quitar una sesión suelta: se borra su excepción `extra`. */
  async function quitarSuelta(sesion, excepcion) {
    if (!excepcion) return;
    const ok = await confirmar({
      titulo: '¿Quitar la sesión suelta?',
      mensaje: `Desaparecerá «${sesion.title}» del ${fmtDiaLargo(sesion.date)}. No afecta a ninguna clase semanal.`,
      textoOk: 'Sí, quitarla',
      textoCancelar: 'No, dejarla',
      peligro: true,
    });
    if (!ok) return;
    try {
      await estado.repo.deleteException(excepcion.id);
      toast('Sesión suelta eliminada.', 'ok');
      await recargar({ anuncio: `Eliminada la sesión suelta del ${fmtFecha(sesion.date)}.` });
    } catch (error) {
      toast(error?.message || 'No se ha podido quitar la sesión suelta.', 'error');
    }
  }

  /**
   * Cambiar solo una fecha: hora, duración, profesora o plazas.
   * Si cambia la hora se guarda como `moved`; si no, como `modified`.
   */
  function abrirCambio(sesion, excepcion) {
    const esSuelta = Boolean(excepcion && excepcion.type === EXCEPTION_TYPE.EXTRA);
    const clase = claseDe(sesion.classId);
    const profesoras = profesorasOrdenadas();
    const profesoraActual =
      (excepcion && excepcion.new_teacher_id) || (clase && clase.teacher_id) || '';

    const entradas = {
      hora: control('input', { id: 'cal-cambio-hora', type: 'time', value: fmtHora(sesion.startTime) }),
      duracion: control('input', {
        id: 'cal-cambio-duracion',
        type: 'number',
        min: String(MIN_DURATION_MIN),
        max: String(MAX_DURATION_MIN),
        step: '5',
        inputmode: 'numeric',
        value: sesion.durationMin ?? DEFAULT_DURATION_MIN,
      }),
      profesora: selectorProfesoras(
        'cal-cambio-profesora',
        profesoras,
        profesoraActual,
        esSuelta ? 'Equipo Ananda' : 'La de siempre',
      ),
      aforo: control('input', {
        id: 'cal-cambio-aforo',
        type: 'number',
        min: '0',
        step: '1',
        inputmode: 'numeric',
        value: sesion.capacity ?? '',
      }),
      plazas: control('input', {
        id: 'cal-cambio-plazas',
        type: 'number',
        min: '0',
        step: '1',
        inputmode: 'numeric',
        value: sesion.spotsAvailable ?? '',
      }),
      motivo: control('input', {
        id: 'cal-cambio-motivo',
        type: 'text',
        maxlength: '160',
        value: (excepcion && excepcion.reason) || '',
        placeholder: 'Cambio de sala, sustitución…',
      }),
    };

    const formulario = el(
      'form',
      { class: 'formulario formulario--modal', novalidate: true, autocomplete: 'off' },
      el('p', {
        class: 'cal-nota',
        text: `El cambio afecta solo al ${fmtDiaLargo(sesion.date)}. El resto de semanas siguen igual.`,
      }),
      el(
        'div',
        { class: 'campo-grupo campo-grupo--dos' },
        campo({ id: 'cal-cambio-hora', etiqueta: 'Hora de inicio', control: entradas.hora }),
        campo({ id: 'cal-cambio-duracion', etiqueta: 'Duración (minutos)', control: entradas.duracion }),
      ),
      campo({ id: 'cal-cambio-profesora', etiqueta: 'Profesora', control: entradas.profesora }),
      el(
        'div',
        { class: 'campo-grupo campo-grupo--dos' },
        campo({ id: 'cal-cambio-aforo', etiqueta: 'Aforo (opcional)', control: entradas.aforo }),
        campo({ id: 'cal-cambio-plazas', etiqueta: 'Plazas libres (opcional)', control: entradas.plazas }),
      ),
      campo({
        id: 'cal-cambio-motivo',
        etiqueta: 'Motivo (opcional, se ve en la web)',
        control: entradas.motivo,
      }),
    );

    async function guardar() {
      const hora = String(entradas.hora.value || '').slice(0, 5);
      const duracion = enteroONull(entradas.duracion.value);
      const aforo = enteroONull(entradas.aforo.value);
      const plazas = enteroONull(entradas.plazas.value);
      const errores = {};

      if (!RE_HORA.test(hora)) errores['cal-cambio-hora'] = 'La hora debe escribirse como HH:MM, por ejemplo 18:30.';
      if (duracion === null || Number.isNaN(duracion)) {
        errores['cal-cambio-duracion'] = 'Indica la duración en minutos.';
      } else if (duracion < MIN_DURATION_MIN || duracion > MAX_DURATION_MIN) {
        errores['cal-cambio-duracion'] = `La duración debe estar entre ${MIN_DURATION_MIN} y ${MAX_DURATION_MIN} minutos.`;
      }
      if (Number.isNaN(aforo) || (aforo !== null && aforo < 0)) {
        errores['cal-cambio-aforo'] = 'El aforo debe ser un número entero de 0 o más.';
      }
      if (Number.isNaN(plazas) || (plazas !== null && plazas < 0)) {
        errores['cal-cambio-plazas'] = 'Las plazas libres deben ser un número entero de 0 o más.';
      } else if (plazas !== null && aforo !== null && !Number.isNaN(aforo) && plazas > aforo) {
        errores['cal-cambio-plazas'] = 'Las plazas libres no pueden superar el aforo.';
      }
      if (esSuelta && !excepcion.practice_id) {
        errores['cal-cambio-hora'] = 'Esta sesión suelta no tiene práctica: bórrala y créala de nuevo.';
      }
      if (!marcarErrores(formulario, errores)) return;

      const tipo = esSuelta
        ? EXCEPTION_TYPE.EXTRA
        : hora !== fmtHora(sesion.startTime)
          ? EXCEPTION_TYPE.MOVED
          : EXCEPTION_TYPE.MODIFIED;

      const entrada = {
        recurring_class_id: esSuelta ? null : sesion.classId,
        exception_date: sesion.date,
        type: tipo,
        new_start_time: hora,
        new_duration_min: duracion,
        new_teacher_id: textoONull(entradas.profesora.value),
        new_capacity: aforo,
        new_spots_available: plazas,
        practice_id: esSuelta ? excepcion.practice_id : null,
        title: esSuelta ? excepcion.title ?? null : null,
        reason: textoONull(entradas.motivo.value),
      };

      let borrada = false;
      try {
        if (excepcion && tipo !== EXCEPTION_TYPE.EXTRA) borrada = true;
        await reemplazarExcepcion(excepcion, entrada);
        cerrarModal();
        toast('Cambio guardado para ese día.', 'ok');
        await recargar({ anuncio: `Cambiada la sesión de ${sesion.title} del ${fmtFecha(sesion.date)}.` });
      } catch (error) {
        const detalle = error?.message || 'No se ha podido guardar el cambio.';
        toast(
          borrada
            ? `${detalle} Además se ha quitado el cambio que había guardado para ese día: revísalo.`
            : detalle,
          'error',
        );
        if (borrada) await recargar();
      }
    }

    formulario.addEventListener('submit', (evento) => {
      evento.preventDefault();
      guardar();
    });

    abrirModal({
      titulo: `Cambiar ${sesion.title}`,
      contenido: formulario,
      acciones: [
        { texto: 'Cancelar', variante: 'secundario' },
        { texto: 'Guardar el cambio', variante: 'primario', cerrar: false, onClick: guardar },
      ],
    });
  }

  /** Añadir una sesión suelta que no pertenece a ninguna serie. */
  function abrirSuelta(fechaPorDefecto) {
    const practicas = practicasOrdenadas();
    if (practicas.length === 0) {
      toast('Primero hay que crear alguna práctica en el catálogo.', 'error');
      return;
    }
    const profesoras = profesorasOrdenadas();

    const entradas = {
      practica: selectorPracticas('cal-suelta-practica', practicas, ''),
      titulo: control('input', {
        id: 'cal-suelta-titulo',
        type: 'text',
        maxlength: String(MAX_TITLE_LENGTH),
        placeholder: 'Se usa el nombre de la práctica si lo dejas vacío',
      }),
      fecha: control('input', { id: 'cal-suelta-fecha', type: 'date', value: fechaPorDefecto || hoyISO() }),
      hora: control('input', { id: 'cal-suelta-hora', type: 'time', value: '18:30' }),
      duracion: control('input', {
        id: 'cal-suelta-duracion',
        type: 'number',
        min: String(MIN_DURATION_MIN),
        max: String(MAX_DURATION_MIN),
        step: '5',
        inputmode: 'numeric',
        value: DEFAULT_DURATION_MIN,
      }),
      profesora: selectorProfesoras('cal-suelta-profesora', profesoras, '', 'Equipo Ananda'),
      aforo: control('input', { id: 'cal-suelta-aforo', type: 'number', min: '0', step: '1', inputmode: 'numeric' }),
      plazas: control('input', { id: 'cal-suelta-plazas', type: 'number', min: '0', step: '1', inputmode: 'numeric' }),
      motivo: control('input', {
        id: 'cal-suelta-motivo',
        type: 'text',
        maxlength: '160',
        placeholder: 'Taller de luna llena, clase de recuperación…',
      }),
    };

    const formulario = el(
      'form',
      { class: 'formulario formulario--modal', novalidate: true, autocomplete: 'off' },
      el('p', {
        class: 'cal-nota',
        text: 'Una sesión suelta ocurre un solo día. No crea ninguna clase semanal.',
      }),
      campo({ id: 'cal-suelta-practica', etiqueta: 'Práctica', control: entradas.practica }),
      campo({ id: 'cal-suelta-titulo', etiqueta: 'Título (opcional)', control: entradas.titulo }),
      el(
        'div',
        { class: 'campo-grupo campo-grupo--dos' },
        campo({ id: 'cal-suelta-fecha', etiqueta: 'Fecha', control: entradas.fecha }),
        campo({ id: 'cal-suelta-hora', etiqueta: 'Hora de inicio', control: entradas.hora }),
      ),
      campo({ id: 'cal-suelta-duracion', etiqueta: 'Duración (minutos)', control: entradas.duracion }),
      campo({ id: 'cal-suelta-profesora', etiqueta: 'Profesora', control: entradas.profesora }),
      el(
        'div',
        { class: 'campo-grupo campo-grupo--dos' },
        campo({ id: 'cal-suelta-aforo', etiqueta: 'Aforo (opcional)', control: entradas.aforo }),
        campo({ id: 'cal-suelta-plazas', etiqueta: 'Plazas libres (opcional)', control: entradas.plazas }),
      ),
      campo({ id: 'cal-suelta-motivo', etiqueta: 'Nota (opcional, se ve en la web)', control: entradas.motivo }),
    );

    async function guardar() {
      const fecha = String(entradas.fecha.value || '').slice(0, 10);
      const hora = String(entradas.hora.value || '').slice(0, 5);
      const duracion = enteroONull(entradas.duracion.value);
      const aforo = enteroONull(entradas.aforo.value);
      const plazas = enteroONull(entradas.plazas.value);
      const errores = {};

      if (!textoONull(entradas.practica.value)) errores['cal-suelta-practica'] = 'Elige la práctica de la sesión.';
      if (!isValidDateISO(fecha)) errores['cal-suelta-fecha'] = 'Elige una fecha válida.';
      if (!RE_HORA.test(hora)) errores['cal-suelta-hora'] = 'La hora debe escribirse como HH:MM, por ejemplo 18:30.';
      if (duracion === null || Number.isNaN(duracion)) {
        errores['cal-suelta-duracion'] = 'Indica la duración en minutos.';
      } else if (duracion < MIN_DURATION_MIN || duracion > MAX_DURATION_MIN) {
        errores['cal-suelta-duracion'] = `La duración debe estar entre ${MIN_DURATION_MIN} y ${MAX_DURATION_MIN} minutos.`;
      }
      if (Number.isNaN(aforo) || (aforo !== null && aforo < 0)) {
        errores['cal-suelta-aforo'] = 'El aforo debe ser un número entero de 0 o más.';
      }
      if (Number.isNaN(plazas) || (plazas !== null && plazas < 0)) {
        errores['cal-suelta-plazas'] = 'Las plazas libres deben ser un número entero de 0 o más.';
      } else if (plazas !== null && aforo !== null && !Number.isNaN(aforo) && plazas > aforo) {
        errores['cal-suelta-plazas'] = 'Las plazas libres no pueden superar el aforo.';
      }
      if (!marcarErrores(formulario, errores)) return;

      try {
        await estado.repo.createException(
          comoSesionSuelta({
            exception_date: fecha,
            practice_id: entradas.practica.value,
            title: textoONull(entradas.titulo.value),
            new_start_time: hora,
            new_duration_min: duracion,
            new_teacher_id: textoONull(entradas.profesora.value),
            new_capacity: aforo,
            new_spots_available: plazas,
            reason: textoONull(entradas.motivo.value),
          }),
        );
        cerrarModal();
        estado.lunes = lunesDe(fecha);
        toast('Sesión suelta añadida.', 'ok');
        await recargar({ anuncio: `Añadida una sesión suelta el ${fmtFecha(fecha)}.` });
      } catch (error) {
        toast(error?.message || 'No se ha podido añadir la sesión suelta.', 'error');
      }
    }

    formulario.addEventListener('submit', (evento) => {
      evento.preventDefault();
      guardar();
    });

    abrirModal({
      titulo: 'Añadir sesión suelta',
      contenido: formulario,
      acciones: [
        { texto: 'Cancelar', variante: 'secundario' },
        { texto: 'Añadir la sesión', variante: 'primario', cerrar: false, onClick: guardar },
      ],
    });
  }

  /* ---- Panel A: la semana ---- */

  function pintarSesion(sesion, indice) {
    const excepcion = excepcionDe(sesion, indice);
    const clave = claveEstado(sesion, excepcion);
    const etiqueta = ESTADO_ETIQUETAS[clave];
    const meta = [sesion.teacher, `${sesion.durationMin} min`].filter(Boolean).join(' · ');

    const descripcion =
      `${sesion.title}, ${fmtDiaLargo(sesion.date)} a las ${fmtHora(sesion.startTime)}, ` +
      `${sesion.durationMin} minutos, ${etiqueta}` +
      `${sesion.reason ? `, motivo: ${sesion.reason}` : ''}. Abre las acciones de esta sesión.`;

    return el(
      'li',
      null,
      el(
        'button',
        {
          type: 'button',
          class: `cal-sesion cal-sesion--${clave}`,
          'aria-label': descripcion,
          onClick: () => abrirSesion(sesion, excepcion),
        },
        el('span', { class: 'cal-sesion__hora', text: fmtHora(sesion.startTime) }),
        el('span', { class: 'cal-sesion__titulo', text: sesion.title }),
        el('span', { class: 'cal-sesion__meta', text: meta }),
        el('span', { class: `chip chip--${clave}`, text: etiqueta }),
        sesion.reason ? el('span', { class: 'cal-sesion__meta', text: sesion.reason }) : null,
      ),
    );
  }

  function pintarDia(fecha, sesiones, indice, hoy) {
    const diaISO = Number(String(fecha).slice(8, 10));
    const nombre = WEEKDAY_NAMES[((new Date(`${fecha}T00:00:00Z`).getUTCDay() + 6) % 7) + 1];
    const cierre = cierreDe(fecha);

    const lista = el('ul', { class: 'cal-dia__lista' });
    for (const sesion of sesiones) lista.appendChild(pintarSesion(sesion, indice));

    return el(
      'section',
      {
        class: ['cal-dia', fecha === hoy ? 'cal-dia--hoy' : null, cierre ? 'cal-dia--cerrado' : null],
        'aria-label': `${fmtDiaLargo(fecha)}: ${plural(sesiones.length, 'sesión', 'sesiones')}`,
      },
      el(
        'h3',
        { class: 'cal-dia__titulo' },
        el('span', { class: 'cal-dia__numero', text: String(diaISO) }),
        el('span', { text: nombre }),
        fecha === hoy ? el('span', { class: 'chip chip--marca', text: 'Hoy' }) : null,
      ),
      cierre
        ? el('p', {
            class: 'cal-dia__cierre',
            text: `Cerrado · ${cierre.reason || DEFAULT_CLOSURE_REASON}`,
          })
        : null,
      sesiones.length ? lista : el('p', { class: 'cal-dia__vacio', text: 'Sin clases' }),
    );
  }

  function panelSemana() {
    const editable = puedeEditar();
    const hoy = hoyISO();

    const rotulo = el('p', { class: 'cal-rotulo' });
    const rejilla = el('div', { class: 'cal-semana' });

    function refrescar() {
      const rango = weekRange(estado.lunes);
      rotulo.textContent = `Semana ${rotuloSemana(estado.lunes)}`;
      const sesiones = sesionesDe(rango.from, rango.to);
      const indice = indexarExcepciones(estado.exceptions);
      vaciar(rejilla);
      for (const fecha of diasDeSemana(rango.from)) {
        rejilla.appendChild(
          pintarDia(
            fecha,
            sesiones.filter((sesion) => sesion.date === fecha),
            indice,
            hoy,
          ),
        );
      }
      return sesiones.length;
    }

    function irA(lunes, texto) {
      estado.lunes = lunes;
      const total = refrescar();
      anunciar(`${texto} ${rotuloSemana(estado.lunes)}. ${plural(total, 'sesión', 'sesiones')}.`);
    }

    const navegacion = el(
      'div',
      { class: 'cal-barra', role: 'group', 'aria-label': 'Cambiar de semana' },
      el(
        'button',
        {
          type: 'button',
          class: 'boton boton--secundario',
          onClick: () => irA(addDays(estado.lunes, -7), 'Semana anterior:'),
        },
        '← Semana anterior',
      ),
      el(
        'button',
        { type: 'button', class: 'boton boton--secundario', onClick: () => irA(lunesDe(hoyISO()), 'Semana de hoy:') },
        'Hoy',
      ),
      el(
        'button',
        {
          type: 'button',
          class: 'boton boton--secundario',
          onClick: () => irA(addDays(estado.lunes, 7), 'Semana siguiente:'),
        },
        'Semana siguiente →',
      ),
      el(
        'span',
        { class: 'cal-barra__espacio' },
        el(
          'button',
          {
            type: 'button',
            class: 'boton boton--primario',
            disabled: !editable,
            title: editable ? null : SIN_PERMISO,
            onClick: editable ? () => abrirSuelta(estado.lunes) : null,
          },
          'Añadir sesión suelta',
        ),
      ),
    );

    const leyenda = el(
      'p',
      { class: 'cal-leyenda' },
      LEYENDA.map((clave) =>
        el(
          'span',
          null,
          el('span', { class: `cal-leyenda__punto cal-leyenda__punto--${clave}`, 'aria-hidden': 'true' }),
          ESTADO_ETIQUETAS[clave],
        ),
      ),
    );

    refrescar();

    return el(
      'div',
      { class: 'cal-panel' },
      navegacion,
      rotulo,
      leyenda,
      rejilla,
      el('p', {
        class: 'cal-nota',
        text:
          'Toca una sesión para cancelarla, cambiar solo ese día o restaurarla. ' +
          'Los cambios llegan a la web cuando publicas desde «Publicaciones».',
      }),
    );
  }

  /* ---- Panel E: copiar semana ---- */

  /** Clases con sesiones en la semana de origen, para las casillas. */
  function clasesDeSemana(lunes) {
    const sesiones = sesionesDe(lunes, addDays(lunes, 6));
    const mapa = new Map();
    let sueltas = 0;
    for (const sesion of sesiones) {
      if (!sesion.classId) {
        sueltas++;
        continue;
      }
      if (!mapa.has(sesion.classId)) {
        mapa.set(sesion.classId, { id: sesion.classId, titulo: sesion.title, dias: [], total: 0 });
      }
      const item = mapa.get(sesion.classId);
      item.total++;
      const dia = WEEKDAY_SHORT_NAMES[sesion.weekday];
      if (dia && !item.dias.includes(dia)) item.dias.push(dia);
    }
    const clases = [...mapa.values()].sort((a, b) => String(a.titulo).localeCompare(String(b.titulo), 'es'));
    return { clases, sueltas };
  }

  function grupoResultado(titulo, variante, filas) {
    if (!filas.length) return null;
    const lista = el('ul', { class: 'cal-grupo__lista' });
    for (const fila of filas) lista.appendChild(el('li', { text: fila }));
    return el(
      'div',
      { class: 'cal-grupo' },
      el('h4', { class: `cal-grupo__titulo cal-grupo__titulo--${variante}`, text: titulo }),
      lista,
    );
  }

  function panelCopiar() {
    const editable = puedeEditar();
    const destinoInicial = estado.lunes;
    const origenInicial = addDays(destinoInicial, -7);

    if (!estado.copia) {
      estado.copia = { origen: origenInicial, destino: destinoInicial, seleccion: new Set(), listadas: null };
    }
    const copia = estado.copia;

    const entradaOrigen = control('input', { id: 'cal-copia-origen', type: 'date', value: copia.origen });
    const entradaDestino = control('input', { id: 'cal-copia-destino', type: 'date', value: copia.destino });
    const casillas = el('div', { class: 'cal-casillas', role: 'group', 'aria-label': 'Clases que se copian' });
    const resumenClases = el('p', { class: 'cal-bloque__texto' });
    const resultado = el('div', { class: 'cal-resultado', role: 'status', 'aria-live': 'polite' });
    const botonCopiar = el('button', { type: 'button', class: 'boton boton--primario', disabled: true }, 'Copiar');

    let planActual = null;

    function pintarCasillas() {
      const lunes = lunesDe(entradaOrigen.value);
      const { clases, sueltas } = clasesDeSemana(lunes);
      copia.listadas = clases;
      copia.seleccion = new Set(clases.map((clase) => clase.id));

      vaciar(casillas);
      if (clases.length === 0) {
        casillas.appendChild(
          el('p', {
            class: 'cal-bloque__texto',
            text: 'Esa semana no tiene ninguna clase recurrente.',
          }),
        );
      }
      for (const clase of clases) {
        const casilla = el('input', {
          type: 'checkbox',
          id: `cal-copia-clase-${clase.id}`,
          checked: true,
          onChange: (evento) => {
            if (evento.target.checked) copia.seleccion.add(clase.id);
            else copia.seleccion.delete(clase.id);
            recalcular();
          },
        });
        casillas.appendChild(
          el(
            'label',
            { class: 'cal-casilla', for: `cal-copia-clase-${clase.id}` },
            casilla,
            el(
              'span',
              null,
              clase.titulo,
              ' ',
              el('span', {
                class: 'cal-casilla__meta',
                text: `(${clase.dias.join(', ')} · ${plural(clase.total, 'sesión', 'sesiones')})`,
              }),
            ),
          ),
        );
      }

      resumenClases.textContent =
        sueltas > 0
          ? `La semana de origen tiene además ${plural(sueltas, 'sesión suelta', 'sesiones sueltas')}: se copian solo si dejas todas las clases marcadas.`
          : '';
    }

    function recalcular() {
      planActual = null;
      botonCopiar.disabled = true;
      vaciar(resultado);

      const origen = String(entradaOrigen.value || '').slice(0, 10);
      const destino = String(entradaDestino.value || '').slice(0, 10);
      copia.origen = origen;
      copia.destino = destino;

      if (!isValidDateISO(origen) || !isValidDateISO(destino)) {
        resultado.appendChild(
          el('p', { class: 'cal-bloque__texto', text: 'Elige las dos semanas para ver la previsualización.' }),
        );
        return;
      }

      const lunesOrigen = lunesDe(origen);
      const lunesDestino = lunesDe(destino);
      botonCopiar.textContent = `Copiar a la semana ${rotuloSemana(lunesDestino)}`;

      if (lunesOrigen === lunesDestino) {
        resultado.appendChild(
          el('p', {
            class: 'cal-bloque__texto',
            text: 'La semana de origen y la de destino son la misma: elige otra fecha.',
          }),
        );
        return;
      }
      const listadas = copia.listadas || [];
      if (listadas.length > 0 && copia.seleccion.size === 0) {
        resultado.appendChild(
          el('p', { class: 'cal-bloque__texto', text: 'Marca al menos una clase para copiar.' }),
        );
        return;
      }

      const todas = listadas.length > 0 && listadas.every((clase) => copia.seleccion.has(clase.id));
      const classIds = listadas.length > 0 && !todas ? [...copia.seleccion] : undefined;

      const plan = planCopyWeek(
        {
          classes: estado.classes,
          exceptions: estado.exceptions,
          practices: estado.practices,
          teachers: estado.teachers,
        },
        { fromMonday: lunesOrigen, toMonday: lunesDestino, classIds },
      );

      // Una sesión suelta necesita práctica (contrato §1): sin ella no se puede crear.
      const copiables = plan.creations.filter((item) => item.input && item.input.practice_id);
      const sinPractica = plan.creations.filter((item) => !(item.input && item.input.practice_id));

      planActual = { plan, copiables, sinPractica, lunesOrigen, lunesDestino };

      resultado.appendChild(
        el('p', {
          class: 'cal-bloque__texto',
          text:
            `Previsualización de la semana ${rotuloSemana(lunesOrigen)} a la semana ${rotuloSemana(lunesDestino)}: ` +
            `${plural(copiables.length, 'sesión se creará', 'sesiones se crearán')}, ` +
            `${plural(plan.skipped.length, 'se omite', 'se omiten')} y ` +
            `${plural(plan.conflicts.length, 'entra en conflicto', 'entran en conflicto')}.`,
        }),
      );

      resultado.appendChild(
        grupoResultado(
          `Se crearán (${copiables.length})`,
          'ok',
          copiables.map((item) => item.label),
        ),
      );
      resultado.appendChild(
        grupoResultado(
          `Se omiten (${plan.skipped.length})`,
          'aviso',
          plan.skipped.map((item) => `${item.label} — ${item.reason}`),
        ),
      );
      resultado.appendChild(
        grupoResultado(
          `Conflictos (${plan.conflicts.length})`,
          'error',
          plan.conflicts.map((item) => `${item.label || 'Sin sesión'} — ${item.reason}`),
        ),
      );
      resultado.appendChild(
        grupoResultado(
          `Sin práctica asignada (${sinPractica.length})`,
          'error',
          sinPractica.map((item) => `${item.label} — no se puede copiar: la clase no tiene práctica.`),
        ),
      );

      if (copiables.length === 0) {
        resultado.appendChild(
          el('p', {
            class: 'cal-bloque__texto',
            text:
              'No hay nada que copiar: todas las sesiones de esa semana ya existen en el destino, ' +
              'están canceladas o entran en conflicto. Revisa la lista de arriba.',
          }),
        );
        return;
      }
      botonCopiar.disabled = !editable;
    }

    async function ejecutar() {
      if (!planActual || planActual.copiables.length === 0) return;
      const { plan, copiables, lunesOrigen, lunesDestino } = planActual;

      const ok = await confirmar({
        titulo: '¿Copiar la semana?',
        mensaje:
          `Se crearán ${plural(copiables.length, 'sesión suelta', 'sesiones sueltas')} en la semana ${rotuloSemana(lunesDestino)}, ` +
          `copiadas de la semana ${rotuloSemana(lunesOrigen)}.\n` +
          'Las clases de todas las semanas no se tocan, y la semana de origen se queda igual.',
        textoOk: `Sí, copiar ${copiables.length}`,
        textoCancelar: 'No, revisar',
      });
      if (!ok) return;

      botonCopiar.disabled = true;
      let creadas = 0;
      const fallos = [];
      for (const item of copiables) {
        try {
          await estado.repo.createException(comoSesionSuelta(item.input));
          creadas++;
        } catch (error) {
          fallos.push(`${item.label} — ${error?.message || 'no se ha podido crear'}`);
        }
      }

      const resumen =
        `Copiada la semana ${rotuloSemana(lunesOrigen)} a la semana ${rotuloSemana(lunesDestino)}: ` +
        `${creadas} creadas, ${plan.skipped.length} omitidas, ${plan.conflicts.length} en conflicto` +
        `${fallos.length ? `, ${fallos.length} con error` : ''}.`;

      try {
        await estado.repo.logAudit({
          action: 'copy_week',
          entity: 'schedule_exception',
          entity_id: null,
          summary: resumen,
        });
      } catch (error) {
        // El historial no debe tumbar la copia, que ya está hecha.
        console.warn('[ananda] No se ha podido registrar la copia en el historial.', error);
      }

      if (fallos.length) {
        toast(`${creadas} sesiones copiadas y ${fallos.length} con error. ${fallos[0]}`, 'error');
      } else {
        toast(`${plural(creadas, 'sesión copiada', 'sesiones copiadas')}.`, 'ok');
      }
      estado.lunes = lunesDestino;
      await recargar({ anuncio: resumen });
    }

    entradaOrigen.addEventListener('change', () => {
      pintarCasillas();
      recalcular();
    });
    entradaDestino.addEventListener('change', recalcular);
    botonCopiar.addEventListener('click', ejecutar);

    const botonSemanaAnterior = el(
      'button',
      {
        type: 'button',
        class: 'boton boton--secundario',
        onClick: () => {
          const destino = lunesDe(entradaDestino.value || estado.lunes);
          entradaDestino.value = destino;
          entradaOrigen.value = addDays(destino, -7);
          pintarCasillas();
          recalcular();
        },
      },
      'Copiar la semana anterior',
    );

    pintarCasillas();
    recalcular();

    return el(
      'div',
      { class: 'cal-panel' },
      el(
        'section',
        { class: 'cal-bloque', 'aria-labelledby': 'cal-copia-titulo' },
        el('h3', { class: 'cal-bloque__titulo', id: 'cal-copia-titulo', text: 'Copiar el horario de una semana a otra' }),
        el('p', {
          class: 'cal-bloque__texto',
          text:
            'Se copian las sesiones de la semana de origen a la de destino como sesiones sueltas. ' +
            'Nunca se modifica ninguna clase semanal, y siempre verás antes qué va a pasar.',
        }),
        el(
          'div',
          { class: 'campo-grupo campo-grupo--dos' },
          campo({
            id: 'cal-copia-origen',
            etiqueta: 'Semana de origen',
            control: entradaOrigen,
            ayuda: 'Vale cualquier día de esa semana.',
          }),
          campo({
            id: 'cal-copia-destino',
            etiqueta: 'Semana de destino',
            control: entradaDestino,
            ayuda: 'Vale cualquier día de esa semana.',
          }),
        ),
        el('div', { class: 'cal-barra' }, botonSemanaAnterior),
        el('h4', { class: 'cal-grupo__titulo', text: 'Qué clases se copian' }),
        casillas,
        resumenClases,
      ),
      el(
        'section',
        { class: 'cal-bloque', 'aria-labelledby': 'cal-previa-titulo' },
        el('h3', { class: 'cal-bloque__titulo', id: 'cal-previa-titulo', text: 'Previsualización' }),
        resultado,
        el('div', { class: 'cal-barra' }, botonCopiar),
        !editable ? el('p', { class: 'cal-nota', text: SIN_PERMISO }) : null,
      ),
    );
  }

  /* ---- Panel F: festivos y cierres ---- */

  /**
   * Cuántas sesiones quedarían canceladas por un cierre nuevo.
   * Usa expandSchedule (con los cierres que ya hay) y applyClosures encima.
   */
  function impactoDeCierre(desde, hasta, motivo) {
    const antes = sesionesDe(desde, hasta);
    const despues = applyClosures(antes, [{ start_date: desde, end_date: hasta, reason: motivo }]);
    let nuevas = 0;
    for (let i = 0; i < antes.length; i++) {
      if (despues[i].status === SESSION_STATUS.CANCELLED && antes[i].status !== SESSION_STATUS.CANCELLED) {
        nuevas++;
      }
    }
    return { nuevas, parcial: antes.truncated === true };
  }

  function panelCierres() {
    const editable = puedeEditar();
    const hoy = hoyISO();

    const entradaDesde = control('input', { id: 'cal-cierre-desde', type: 'date', value: hoy });
    const entradaHasta = control('input', { id: 'cal-cierre-hasta', type: 'date', value: hoy });
    const entradaMotivo = control('input', {
      id: 'cal-cierre-motivo',
      type: 'text',
      maxlength: '160',
      placeholder: 'Vacaciones, festivo, obras…',
    });
    const aviso = el('p', { class: 'cal-bloque__texto', role: 'status', 'aria-live': 'polite' });

    /** Valida el formulario y devuelve los datos, o null si hay errores. */
    function leerFormulario({ marcar = true } = {}) {
      const desde = String(entradaDesde.value || '').slice(0, 10);
      const hasta = String(entradaHasta.value || '').slice(0, 10) || desde;
      const errores = {};
      if (!isValidDateISO(desde)) errores['cal-cierre-desde'] = 'Elige el primer día del cierre.';
      if (!isValidDateISO(hasta)) errores['cal-cierre-hasta'] = 'Elige el último día del cierre.';
      else if (isValidDateISO(desde) && hasta < desde) {
        errores['cal-cierre-hasta'] = 'El último día no puede ser anterior al primero.';
      } else if (isValidDateISO(desde) && daysBetween(desde, hasta) > MAX_DIAS_CIERRE) {
        errores['cal-cierre-hasta'] = 'Un cierre no puede durar más de un año. Revisa las fechas.';
      }
      if (marcar && !marcarErrores(formulario, errores)) return null;
      if (Object.keys(errores).length > 0) return null;
      return { desde, hasta, motivo: textoONull(entradaMotivo.value) || DEFAULT_CLOSURE_REASON };
    }

    function refrescarAviso() {
      const datos = leerFormulario({ marcar: false });
      if (!datos) {
        aviso.textContent = 'Elige las fechas del cierre para saber a cuántas sesiones afecta.';
        return;
      }
      const { nuevas, parcial } = impactoDeCierre(datos.desde, datos.hasta, datos.motivo);
      const dias = (daysBetween(datos.desde, datos.hasta) ?? 0) + 1;
      aviso.textContent =
        nuevas === 0
          ? `Cerrando ${plural(dias, 'día', 'días')} no se cancela ninguna sesión: no hay clases en esas fechas.`
          : `Cerrando ${plural(dias, 'día', 'días')} quedará${parcial ? 'n más de' : 'n'} ${plural(nuevas, 'sesión cancelada', 'sesiones canceladas')}.`;
    }

    const formulario = el(
      'form',
      { class: 'formulario', novalidate: true, autocomplete: 'off' },
      el(
        'div',
        { class: 'campo-grupo campo-grupo--dos' },
        campo({ id: 'cal-cierre-desde', etiqueta: 'Primer día cerrado', control: entradaDesde }),
        campo({
          id: 'cal-cierre-hasta',
          etiqueta: 'Último día cerrado',
          control: entradaHasta,
          ayuda: 'Para cerrar un solo día, pon la misma fecha en los dos campos.',
        }),
      ),
      campo({
        id: 'cal-cierre-motivo',
        etiqueta: 'Motivo (se ve en la web)',
        control: entradaMotivo,
        ayuda: 'Si lo dejas vacío se escribirá «Centro cerrado».',
      }),
      aviso,
      el(
        'div',
        { class: 'cal-barra' },
        el(
          'button',
          {
            type: 'submit',
            class: 'boton boton--primario',
            disabled: !editable,
            title: editable ? null : SIN_PERMISO,
          },
          'Marcar como cerrado',
        ),
      ),
    );

    entradaDesde.addEventListener('change', () => {
      if (entradaHasta.value < entradaDesde.value) entradaHasta.value = entradaDesde.value;
      refrescarAviso();
    });
    entradaHasta.addEventListener('change', refrescarAviso);
    entradaMotivo.addEventListener('input', () => {
      /* el motivo no cambia el recuento, pero sí el texto del aviso al confirmar */
    });

    formulario.addEventListener('submit', async (evento) => {
      evento.preventDefault();
      if (!editable) return;
      const datos = leerFormulario();
      if (!datos) return;

      const { nuevas, parcial } = impactoDeCierre(datos.desde, datos.hasta, datos.motivo);
      const ok = await confirmar({
        titulo: '¿Cerrar el centro esos días?',
        mensaje:
          `Del ${fmtDiaLargo(datos.desde)} al ${fmtDiaLargo(datos.hasta)}, motivo «${datos.motivo}».\n` +
          (nuevas === 0
            ? 'No hay ninguna sesión en esas fechas, así que no se cancelará nada.'
            : `Quedará${parcial ? 'n más de' : 'n'} ${plural(nuevas, 'sesión cancelada', 'sesiones canceladas')}.`) +
          '\nLas clases de todas las semanas siguen intactas: al quitar el cierre vuelven solas.',
        textoOk: 'Sí, cerrar esos días',
        textoCancelar: 'No, revisar',
        peligro: true,
      });
      if (!ok) return;

      try {
        await estado.repo.createClosure({
          start_date: datos.desde,
          end_date: datos.hasta,
          reason: datos.motivo,
        });
        toast('Cierre guardado. Publica los cambios para que se vea en la web.', 'ok');
        await recargar({
          anuncio: `Centro cerrado del ${fmtFecha(datos.desde)} al ${fmtFecha(datos.hasta)}: ${plural(nuevas, 'sesión cancelada', 'sesiones canceladas')}.`,
        });
      } catch (error) {
        toast(error?.message || 'No se ha podido guardar el cierre.', 'error');
      }
    });

    async function eliminar(cierre) {
      const ok = await confirmar({
        titulo: '¿Reabrir esos días?',
        mensaje:
          `Se quita el cierre del ${fmtDiaLargo(cierre.start_date)} al ${fmtDiaLargo(cierre.end_date)}.\n` +
          'Las clases de esas fechas volverán a aparecer, salvo las que hayas cancelado una a una.',
        textoOk: 'Sí, reabrir',
        textoCancelar: 'No, dejarlo cerrado',
      });
      if (!ok) return;
      try {
        await estado.repo.deleteClosure(cierre.id);
        toast('Cierre eliminado: esos días vuelven a estar abiertos.', 'ok');
        await recargar({
          anuncio: `Reabierto del ${fmtFecha(cierre.start_date)} al ${fmtFecha(cierre.end_date)}.`,
        });
      } catch (error) {
        toast(error?.message || 'No se ha podido quitar el cierre.', 'error');
      }
    }

    const ordenados = estado.closures
      .slice()
      .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)));

    const lista = el('ul', { class: 'cal-lista' });
    for (const cierre of ordenados) {
      const mismoDia = cierre.start_date === cierre.end_date;
      const dias = (daysBetween(cierre.start_date, cierre.end_date) ?? 0) + 1;
      const pasado = String(cierre.end_date) < hoy;
      lista.appendChild(
        el(
          'li',
          { class: 'cal-item' },
          el(
            'span',
            { class: 'cal-item__texto' },
            el('strong', {
              text: mismoDia
                ? fmtDiaLargo(cierre.start_date)
                : `Del ${fmtFecha(cierre.start_date)} al ${fmtFecha(cierre.end_date)}`,
            }),
            el('span', {
              class: 'cal-item__meta',
              text: `${cierre.reason || DEFAULT_CLOSURE_REASON} · ${plural(dias, 'día', 'días')}${pasado ? ' · ya pasó' : ''}`,
            }),
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'boton boton--peligro boton--pequeno',
              disabled: !editable,
              title: editable ? 'Quita el cierre y reabre esos días' : SIN_PERMISO,
              'aria-label': `Reabrir del ${fmtDiaLargo(cierre.start_date)} al ${fmtDiaLargo(cierre.end_date)}`,
              onClick: editable ? () => eliminar(cierre) : null,
            },
            'Reabrir',
          ),
        ),
      );
    }

    refrescarAviso();

    return el(
      'div',
      { class: 'cal-panel' },
      el(
        'section',
        { class: 'cal-bloque', 'aria-labelledby': 'cal-cierre-titulo' },
        el('h3', { class: 'cal-bloque__titulo', id: 'cal-cierre-titulo', text: 'Marcar días cerrados' }),
        el('p', {
          class: 'cal-bloque__texto',
          text:
            'Un festivo, un puente o unas vacaciones. Las clases recurrentes no se borran: ' +
            'las sesiones de esos días aparecen canceladas con el motivo que escribas.',
        }),
        formulario,
      ),
      el(
        'section',
        { class: 'cal-bloque', 'aria-labelledby': 'cal-cierres-titulo' },
        el('h3', { class: 'cal-bloque__titulo', id: 'cal-cierres-titulo', text: `Cierres guardados (${ordenados.length})` }),
        ordenados.length
          ? lista
          : estadoVacio({
              titulo: 'Todavía no hay cierres',
              mensaje: 'Cuando marques un festivo o unas vacaciones, aparecerán aquí para poder quitarlos.',
            }),
      ),
    );
  }

  /* ---- Pestañas y armazón ---- */

  function cambiarSeccion(clave, { enfocarPestana = false } = {}) {
    if (!SECCIONES.some((seccion) => seccion.clave === clave)) return;
    estado.seccion = clave;
    for (const boton of contenedor.querySelectorAll('[role="tab"]')) {
      const activa = boton.dataset.seccion === clave;
      boton.setAttribute('aria-selected', String(activa));
      boton.tabIndex = activa ? 0 : -1;
      if (activa && enfocarPestana) boton.focus();
    }
    pintarPanel();
  }

  function pintarPanel({ enfocar = false } = {}) {
    const panel = estado.nodoPanel;
    if (!panel) return;
    vaciar(panel);
    panel.setAttribute('aria-labelledby', `cal-tab-${estado.seccion}`);
    if (estado.seccion === 'copiar') panel.appendChild(panelCopiar());
    else if (estado.seccion === 'cierres') panel.appendChild(panelCierres());
    else panel.appendChild(panelSemana());
    if (enfocar) panel.focus();
  }

  function pintarPestanas() {
    const lista = el('div', { class: 'cal-tabs', role: 'tablist', 'aria-label': 'Secciones del calendario' });

    const botones = SECCIONES.map((seccion) =>
      el(
        'button',
        {
          type: 'button',
          class: 'filtro',
          role: 'tab',
          id: `cal-tab-${seccion.clave}`,
          'aria-selected': String(estado.seccion === seccion.clave),
          'aria-controls': 'cal-panel',
          tabindex: estado.seccion === seccion.clave ? '0' : '-1',
          dataset: { seccion: seccion.clave },
          onClick: () => cambiarSeccion(seccion.clave),
        },
        seccion.etiqueta,
      ),
    );

    lista.addEventListener('keydown', (evento) => {
      const teclas = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
      if (!teclas.includes(evento.key)) return;
      evento.preventDefault();
      const actual = SECCIONES.findIndex((seccion) => seccion.clave === estado.seccion);
      let siguiente = actual;
      if (evento.key === 'ArrowLeft') siguiente = (actual - 1 + SECCIONES.length) % SECCIONES.length;
      if (evento.key === 'ArrowRight') siguiente = (actual + 1) % SECCIONES.length;
      if (evento.key === 'Home') siguiente = 0;
      if (evento.key === 'End') siguiente = SECCIONES.length - 1;
      cambiarSeccion(SECCIONES[siguiente].clave, { enfocarPestana: true });
    });

    for (const boton of botones) lista.appendChild(boton);
    return lista;
  }

  function pintar() {
    vaciar(contenedor);
    contenedor.removeAttribute('aria-busy');

    if (estado.error) {
      contenedor.appendChild(
        estadoVacio({
          titulo: 'No se ha podido cargar el calendario',
          mensaje: estado.error,
          accion: {
            texto: 'Reintentar',
            onClick: async () => {
              contenedor.setAttribute('aria-busy', 'true');
              vaciar(contenedor).appendChild(skeleton(6));
              try {
                await cargar();
              } catch (error) {
                estado.error = error?.message || 'No se ha podido cargar el calendario.';
              }
              if (estado.vivo) pintar();
            },
          },
        }),
      );
      return;
    }

    estado.nodoVivo = el('p', { class: 'cal-vivo', role: 'status', 'aria-live': 'polite' });
    estado.nodoPanel = el('div', {
      id: 'cal-panel',
      role: 'tabpanel',
      tabindex: '-1',
      'aria-labelledby': `cal-tab-${estado.seccion}`,
    });

    contenedor.appendChild(
      el(
        'header',
        { class: 'cal-cabecera' },
        el('h1', { class: 'cal-titulo titulo-vista', text: 'Calendario' }),
        el('p', {
          class: 'cal-intro',
          text:
            'Lo que pasa en un día concreto: cancelar una clase, cambiarla solo esa vez, ' +
            'añadir una sesión suelta, copiar una semana o cerrar el centro por festivo.',
        }),
        estado.nodoVivo,
      ),
    );
    if (!puedeEditar()) contenedor.appendChild(el('p', { class: 'cal-nota', text: SIN_PERMISO }));
    contenedor.appendChild(pintarPestanas());
    contenedor.appendChild(estado.nodoPanel);

    pintarPanel();
  }

  try {
    await cargar();
  } catch (error) {
    estado.error = error?.message || 'No se ha podido cargar el calendario.';
  }
  if (!estado.vivo) return () => {};
  pintar();

  return function desmontar() {
    estado.vivo = false;
    contenedor.classList.remove('vista-calendario');
  };
}

export default montar;
