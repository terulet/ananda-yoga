/**
 * Ananda Yoga · Panel · Vista de Horarios
 * ----------------------------------------
 * Gestión de `recurring_classes` (contrato §1): el horario semanal del centro.
 *
 * Se ve la semana completa —en escritorio, siete columnas de lunes a domingo;
 * en móvil, la misma información apilada por días— y desde ahí se crea, edita,
 * duplica, pausa, archiva o elimina cada serie.
 *
 * Al editar una clase que ya lleva semanas en marcha se pregunta el alcance del
 * cambio (contrato §3 y §5 del encargo):
 *   · «Solo esta sesión»      → `schedule_exceptions` de tipo `modified`/`moved`.
 *   · «Esta y las siguientes» → `splitSeriesForFuture`: cierra la serie el día
 *                               anterior y crea otra desde la fecha elegida.
 *   · «Toda la serie»         → `updateClass` de toda la vida.
 *
 * Nada de lo que se guarda aquí llega a la web pública hasta que se publica
 * desde la vista «Publicaciones» (contrato §2).
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { ENTITIES, getRepository } from '../../../js/data/repository.js';
import { splitSeriesForFuture, validateClass } from '../../../js/shared/schedule-core.js';
import {
  CLASS_STATUS,
  CLASS_STATUS_LABELS,
  COLOR_VARIANTS,
  DEFAULT_DURATION_MIN,
  DEFAULT_TEACHER_NAME,
  EXCEPTION_TYPE,
  INTENSITY_LABELS,
  MAX_DURATION_MIN,
  MAX_LONG_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_DURATION_MIN,
  ROLES,
  TIMEZONE,
  WEEKDAYS,
  WEEKDAY_NAMES,
} from '../../../js/shared/constants.js';
import {
  abrirModal,
  cerrarModal,
  confirmar,
  el,
  estadoVacio,
  fmtFecha,
  fmtHora,
  skeleton,
  toast,
  vaciar,
} from '../ui.js';

/* ══════════ Constantes de la vista ══════════ */

/** Roles que pueden tocar el horario (contrato §5). */
const ROLES_EDICION = Object.freeze([ROLES.OWNER, ROLES.EDITOR]);

const SIN_PERMISO = 'Tu cuenta es de solo lectura: puedes consultar el horario, pero no modificarlo.';

const RECORDATORIO = 'Recuerda publicar los cambios para que se vean en la web.';

/** Columnas de `recurring_classes` que edita este formulario. */
const COLUMNAS_CLASE = Object.freeze([
  'practice_id',
  'teacher_id',
  'title',
  'weekday',
  'start_time',
  'duration_min',
  'intensity',
  'level',
  'capacity',
  'spots_available',
  'location',
  'color_variant',
  'status',
  'visible',
  'start_date',
  'end_date',
  'notes',
]);

/** Campos que una excepción de un solo día sí puede sustituir (contrato §1). */
const CAMPOS_DE_EXCEPCION = Object.freeze({
  start_time: 'new_start_time',
  duration_min: 'new_duration_min',
  teacher_id: 'new_teacher_id',
  capacity: 'new_capacity',
  spots_available: 'new_spots_available',
  title: 'title',
});

/** Nombres en castellano de cada columna, para explicar qué no se puede hacer. */
const NOMBRE_DE_CAMPO = Object.freeze({
  practice_id: 'la práctica',
  teacher_id: 'la profesora',
  title: 'el título',
  weekday: 'el día de la semana',
  start_time: 'la hora',
  duration_min: 'la duración',
  intensity: 'la intensidad',
  level: 'el nivel',
  capacity: 'el aforo',
  spots_available: 'las plazas libres',
  location: 'la ubicación',
  color_variant: 'el color',
  status: 'el estado',
  visible: 'la visibilidad en la web',
  start_date: 'la fecha de inicio',
  end_date: 'la fecha de fin',
  notes: 'las notas',
});

/** Etiquetas de las variantes de color. */
const ETIQUETA_COLOR = Object.freeze({
  azul: 'Azul',
  'azul-medio': 'Azul medio',
  agua: 'Agua',
  turquesa: 'Turquesa',
  cian: 'Cian',
  hielo: 'Hielo',
});

/** Alcance de una edición sobre una serie ya en marcha. */
const ALCANCE = Object.freeze({ UNA: 'una', SIGUIENTES: 'siguientes', SERIE: 'serie' });

/** Cuántas fechas futuras se ofrecen al elegir el alcance. */
const MAX_FECHAS_ALCANCE = 12;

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

/* ══════════ Fechas y horas (sin sustos de zona horaria) ══════════ */

let formateadorDia = null;

/** Hoy en el calendario del centro, como `YYYY-MM-DD`. */
function hoyISO() {
  try {
    if (!formateadorDia) {
      formateadorDia = new Intl.DateTimeFormat('en-CA', {
        timeZone: TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
    }
    return formateadorDia.format(new Date()).slice(0, 10);
  } catch {
    // Navegador sin base de zonas horarias: se usa la fecha local del equipo.
    const ahora = new Date();
    const dos = (n) => String(n).padStart(2, '0');
    return `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}`;
  }
}

function esFechaISO(valor) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(valor ?? ''));
}

/** Día ISO (1 = lunes … 7 = domingo), calculado en UTC para evitar desfases. */
function diaIso(iso) {
  if (!esFechaISO(iso)) return null;
  const [a, m, d] = iso.split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return dia === 0 ? 7 : dia;
}

function sumarDias(iso, dias) {
  if (!esFechaISO(iso)) return null;
  const [a, m, d] = iso.split('-').map(Number);
  const fecha = new Date(Date.UTC(a, m - 1, d));
  fecha.setUTCDate(fecha.getUTCDate() + dias);
  return fecha.toISOString().slice(0, 10);
}

/** `18:30:00` → `18:30`. Devuelve cadena vacía si no hay hora. */
function horaCorta(valor) {
  return fmtHora(valor) || '';
}

/** Hora de fin a partir de la de inicio y la duración: `18:30` + 75 → `19:45`. */
function horaFin(inicio, minutos) {
  const hora = horaCorta(inicio);
  const duracion = Number(minutos);
  if (!hora || !Number.isFinite(duracion) || duracion <= 0) return '';
  const [h, m] = hora.split(':').map(Number);
  const total = (h * 60 + m + Math.round(duracion)) % (24 * 60);
  const dos = (n) => String(n).padStart(2, '0');
  return `${dos(Math.floor(total / 60))}:${dos(total % 60)}`;
}

/**
 * Fechas en las que toca esa serie, a partir de una fecha dada.
 * @param {object} cls fila de `recurring_classes`
 * @param {{desde?: string, limite?: number}} [opciones]
 * @returns {string[]} fechas ISO en orden
 */
function fechasDeLaSerie(cls, { desde = hoyISO(), limite = MAX_FECHAS_ALCANCE } = {}) {
  const weekday = Number(cls?.weekday);
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) return [];

  const inicioSerie = esFechaISO(cls.start_date) ? cls.start_date : desde;
  const arranque = inicioSerie > desde ? inicioSerie : desde;
  const fin = esFechaISO(cls.end_date) ? cls.end_date : null;

  const primerDia = diaIso(arranque);
  if (primerDia === null) return [];

  let cursor = sumarDias(arranque, (weekday - primerDia + 7) % 7);
  const fechas = [];
  while (cursor && fechas.length < limite && (!fin || cursor <= fin)) {
    fechas.push(cursor);
    cursor = sumarDias(cursor, 7);
  }
  return fechas;
}

/** ¿La serie ya ha dado alguna sesión antes de hoy? */
function tieneSesionesPasadas(cls, hoy = hoyISO()) {
  if (!esFechaISO(cls?.start_date)) return false;
  const [primera] = fechasDeLaSerie(cls, { desde: cls.start_date, limite: 1 });
  if (!primera) return false;
  return primera < hoy;
}

/* ══════════ Texto y números ══════════ */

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

function quitarTildes(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quita tildes y diacríticos
    .toLowerCase();
}

function capitalizar(texto) {
  const cadena = String(texto ?? '');
  return cadena ? cadena.charAt(0).toUpperCase() + cadena.slice(1) : '';
}

/** Une una lista en castellano: «la práctica, el nivel y las notas». */
function enumerar(lista) {
  const partes = lista.filter(Boolean);
  if (partes.length <= 1) return partes.join('');
  return `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`;
}

/** Compara dos valores tratando `null`, `undefined` y '' como lo mismo. */
function mismoValor(a, b) {
  const normal = (v) => (v === null || v === undefined || v === '' ? '' : String(v));
  return normal(a) === normal(b);
}

/** Deja solo las columnas de la tabla: el repositorio inserta lo que le llega. */
function soloColumnas(fila) {
  const limpio = {};
  for (const columna of COLUMNAS_CLASE) {
    if (fila && Object.prototype.hasOwnProperty.call(fila, columna)) limpio[columna] = fila[columna];
  }
  return limpio;
}

/** Valores de una clase en el mismo formato que devuelve el formulario. */
function valoresDeClase(cls) {
  return {
    practice_id: cls?.practice_id ?? null,
    teacher_id: cls?.teacher_id ?? null,
    title: cls?.title ?? null,
    weekday: cls?.weekday === null || cls?.weekday === undefined ? null : Number(cls.weekday),
    start_time: horaCorta(cls?.start_time) || null,
    duration_min:
      cls?.duration_min === null || cls?.duration_min === undefined ? null : Number(cls.duration_min),
    intensity: cls?.intensity === null || cls?.intensity === undefined ? null : Number(cls.intensity),
    level: cls?.level ?? null,
    capacity: cls?.capacity === null || cls?.capacity === undefined ? null : Number(cls.capacity),
    spots_available:
      cls?.spots_available === null || cls?.spots_available === undefined
        ? null
        : Number(cls.spots_available),
    location: cls?.location ?? null,
    color_variant: cls?.color_variant ?? null,
    status: cls?.status || CLASS_STATUS.ACTIVE,
    visible: cls?.visible !== false,
    start_date: cls?.start_date ?? null,
    end_date: cls?.end_date ?? null,
    notes: cls?.notes ?? null,
  };
}

/** Columnas cuyo valor ha cambiado respecto al original. */
function diferencias(original, nuevos) {
  const cambios = {};
  for (const columna of COLUMNAS_CLASE) {
    if (!mismoValor(nuevos[columna], original[columna])) cambios[columna] = nuevos[columna];
  }
  return cambios;
}

/* ══════════ Estilos propios de la vista ══════════ */

const ID_ESTILOS = 'estilos-vista-horarios';

const CSS = `
.vista-horarios { display: grid; gap: 1rem; }
.horarios-cabecera { display: flex; flex-wrap: wrap; gap: .75rem; align-items: flex-start; justify-content: space-between; }
.horarios-cabecera__textos { display: grid; gap: .25rem; min-width: 0; }
.horarios-filtros { display: grid; gap: .6rem; }
.horarios-filtros__campos { display: grid; gap: .6rem; }
@media (min-width: 34rem) { .horarios-filtros__campos { grid-template-columns: 1fr 1fr; } }
@media (min-width: 60rem) { .horarios-filtros__campos { grid-template-columns: 2fr 1fr 1fr 1fr 1fr; } }
.horarios-filtros .campo__control { width: 100%; min-width: 0; }
.horarios-semana { display: grid; gap: .8rem; }
@media (min-width: 64rem) {
  .horarios-semana--completa { grid-template-columns: repeat(7, minmax(0, 1fr)); gap: .5rem; align-items: start; }
}
.horarios-dia { display: grid; gap: .5rem; align-content: start; padding: .7rem;
  border: 1px solid var(--borde, rgba(2,89,174,.18)); border-radius: var(--radio, 14px);
  background: var(--superficie, #fff); }
.horarios-dia__titulo { margin: 0; font-size: .82rem; font-weight: 700; letter-spacing: .06em;
  text-transform: uppercase; color: var(--texto-tenue, rgba(6,59,100,.56)); }
.horarios-dia__lista { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
.horarios-dia__vacio { margin: 0; font-size: .82rem; color: var(--texto-tenue, rgba(6,59,100,.56)); }
/* En móvil los días sin clases estorban; en escritorio la columna se queda para que la semana cuadre. */
.horarios-dia--vacio { display: none; }
@media (min-width: 64rem) { .horarios-dia--vacio { display: grid; opacity: .65; } }
.horarios-clase { display: grid; gap: .4rem; padding: .6rem .7rem;
  border: 1px solid var(--borde, rgba(2,89,174,.18)); border-left: 4px solid var(--azul, #0259AE);
  border-radius: var(--radio-chico, 10px); background: var(--superficie-suave, rgba(192,239,247,.22)); }
.horarios-clase--inactive { border-left-color: var(--alerta, #8A5A00); opacity: .82; }
.horarios-clase--archived { border-left-color: var(--texto-tenue, rgba(6,59,100,.56)); opacity: .68; }
.horarios-clase--color-azul { border-left-color: var(--azul, #0259AE); }
.horarios-clase--color-azul-medio { border-left-color: var(--azul-medio, #0974C0); }
.horarios-clase--color-agua { border-left-color: var(--agua, #0198CE); }
.horarios-clase--color-turquesa { border-left-color: var(--turquesa, #10AED2); }
.horarios-clase--color-cian { border-left-color: var(--cian, #34C5E4); }
.horarios-clase--color-hielo { border-left-color: var(--hielo, #C0EFF7); }
.horarios-clase__hora { margin: 0; font-size: .88rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.horarios-clase__titulo { margin: 0; font-size: 1rem; line-height: 1.25; }
.horarios-clase__datos { display: grid; gap: .15rem; margin: 0; padding: 0; list-style: none;
  font-size: .82rem; color: var(--texto-suave, rgba(6,59,100,.76)); }
.horarios-clase__notas { margin: 0; font-size: .8rem; color: var(--texto-tenue, rgba(6,59,100,.56)); }
.horarios-clase__acciones { display: flex; flex-wrap: wrap; gap: .3rem; }
.horarios-clase__acciones .boton { padding: .35rem .7rem; font-size: .82rem; }
.horarios-alcance { display: grid; gap: .6rem; }
.horarios-alcance__opcion { display: grid; gap: .15rem; }
.horarios-alcance__ayuda { margin: 0 0 0 1.85rem; font-size: .78rem; color: var(--texto-tenue, rgba(6,59,100,.56)); }
.horarios-formulario .campo--fila { align-items: center; }
`;

function inyectarEstilos() {
  if (document.getElementById(ID_ESTILOS)) return;
  document.head.appendChild(el('style', { id: ID_ESTILOS, html: CSS }));
}

/* ══════════ Piezas de formulario ══════════ */

function campo({ id, etiqueta, control, ayuda, clase }) {
  return el(
    'div',
    { class: ['campo', clase] },
    el('label', { class: 'campo__etiqueta', for: id }, etiqueta),
    control,
    ayuda ? el('p', { class: 'campo__ayuda', id: `${id}-ayuda`, text: ayuda }) : null,
    el('p', { class: 'campo__error', id: `${id}-error`, role: 'alert' }),
  );
}

function opcion(valor, texto, seleccionado) {
  return el('option', { value: String(valor ?? ''), selected: Boolean(seleccionado) }, texto);
}

/** Qué campo del formulario ilumina cada error de `validateClass`. */
const CAMPO_POR_ERROR = Object.freeze({
  practice_id: 'cls-practica',
  teacher_id: 'cls-profesora',
  title: 'cls-titulo',
  weekday: 'cls-dia',
  start_time: 'cls-hora',
  duration_min: 'cls-duracion',
  intensity: 'cls-intensidad',
  level: 'cls-nivel',
  capacity: 'cls-aforo',
  spots_available: 'cls-plazas',
  location: 'cls-lugar',
  color_variant: 'cls-color',
  status: 'cls-estado',
  visible: 'cls-visible',
  start_date: 'cls-inicio',
  end_date: 'cls-fin',
  notes: 'cls-notas',
  alcance: 'cls-alcance',
});

/**
 * Construye el formulario de una clase con todos los campos del contrato §1.
 *
 * @param {object} opciones
 * @param {object|null} opciones.clase fila a editar, o null para una nueva
 * @param {Array<object>} opciones.practicas
 * @param {Array<object>} opciones.profesoras
 * @param {Array<string>} opciones.niveles niveles ya usados, como sugerencia
 * @param {Array<string>} opciones.fechas fechas futuras de la serie (alcance)
 * @param {boolean} opciones.pedirAlcance si hay que preguntar a qué sesiones afecta
 */
function construirFormulario({ clase, practicas, profesoras, niveles, fechas, pedirAlcance }) {
  const inicial = valoresDeClase(clase || {});
  const esNueva = !clase?.id;
  const hoy = hoyISO();

  const control = (tag, props) => el(tag, { class: 'campo__control', ...props });

  const entradas = {
    practice_id: control('select', { id: 'cls-practica', required: true }),
    teacher_id: control('select', { id: 'cls-profesora' }),
    title: control('input', {
      id: 'cls-titulo',
      type: 'text',
      maxlength: String(MAX_TITLE_LENGTH),
      value: inicial.title ?? '',
    }),
    weekday: control('select', { id: 'cls-dia', required: true }),
    start_time: control('input', {
      id: 'cls-hora',
      type: 'time',
      required: true,
      value: inicial.start_time ?? '18:30',
    }),
    duration_min: control('input', {
      id: 'cls-duracion',
      type: 'number',
      inputmode: 'numeric',
      min: String(MIN_DURATION_MIN),
      max: String(MAX_DURATION_MIN),
      step: '5',
      required: true,
      value: inicial.duration_min ?? DEFAULT_DURATION_MIN,
    }),
    intensity: control('select', { id: 'cls-intensidad', required: true }),
    level: control('input', {
      id: 'cls-nivel',
      type: 'text',
      maxlength: '80',
      list: 'cls-niveles',
      value: inicial.level ?? '',
    }),
    capacity: control('input', {
      id: 'cls-aforo',
      type: 'number',
      inputmode: 'numeric',
      min: '0',
      step: '1',
      value: inicial.capacity ?? '',
    }),
    spots_available: control('input', {
      id: 'cls-plazas',
      type: 'number',
      inputmode: 'numeric',
      min: '0',
      step: '1',
      value: inicial.spots_available ?? '',
    }),
    location: control('input', {
      id: 'cls-lugar',
      type: 'text',
      maxlength: '160',
      value: inicial.location ?? '',
    }),
    color_variant: control('select', { id: 'cls-color' }),
    status: control('select', { id: 'cls-estado' }),
    visible: el('input', { id: 'cls-visible', type: 'checkbox', checked: inicial.visible !== false }),
    start_date: control('input', {
      id: 'cls-inicio',
      type: 'date',
      required: true,
      value: inicial.start_date ?? hoy,
    }),
    end_date: control('input', { id: 'cls-fin', type: 'date', value: inicial.end_date ?? '' }),
    notes: control('textarea', {
      id: 'cls-notas',
      rows: '3',
      maxlength: String(MAX_LONG_TEXT_LENGTH),
      value: inicial.notes ?? '',
    }),
  };

  /* Opciones de los desplegables. */
  for (const practica of practicas) {
    const etiqueta = practica.active === false ? `${practica.name} (no activa)` : practica.name;
    entradas.practice_id.appendChild(opcion(practica.id, etiqueta, practica.id === inicial.practice_id));
  }
  if (!inicial.practice_id) entradas.practice_id.selectedIndex = practicas.length ? 0 : -1;

  entradas.teacher_id.appendChild(opcion('', `Sin asignar (${DEFAULT_TEACHER_NAME})`, !inicial.teacher_id));
  for (const profesora of profesoras) {
    const etiqueta = profesora.active === false ? `${profesora.name} (no activa)` : profesora.name;
    entradas.teacher_id.appendChild(opcion(profesora.id, etiqueta, profesora.id === inicial.teacher_id));
  }

  const diaPorDefecto = inicial.weekday ?? diaIso(hoy) ?? 1;
  for (const dia of WEEKDAYS) {
    entradas.weekday.appendChild(opcion(dia.value, capitalizar(dia.name), dia.value === diaPorDefecto));
  }

  for (const nivel of [1, 2, 3]) {
    entradas.intensity.appendChild(
      opcion(nivel, `${nivel} · ${INTENSITY_LABELS[nivel]}`, nivel === (inicial.intensity ?? 1)),
    );
  }

  entradas.color_variant.appendChild(opcion('', 'El de la práctica', !inicial.color_variant));
  for (const variante of COLOR_VARIANTS) {
    entradas.color_variant.appendChild(
      opcion(variante, ETIQUETA_COLOR[variante] || capitalizar(variante), variante === inicial.color_variant),
    );
  }

  for (const valor of [CLASS_STATUS.ACTIVE, CLASS_STATUS.INACTIVE, CLASS_STATUS.ARCHIVED]) {
    entradas.status.appendChild(opcion(valor, CLASS_STATUS_LABELS[valor], valor === inicial.status));
  }

  const sugerencias = el(
    'datalist',
    { id: 'cls-niveles' },
    niveles.map((nivel) => el('option', { value: nivel })),
  );

  /* Al elegir práctica, una clase nueva hereda sus valores mientras no se toquen. */
  const tocados = new Set();
  for (const nombre of ['intensity', 'level', 'color_variant']) {
    entradas[nombre].addEventListener('input', () => tocados.add(nombre));
    entradas[nombre].addEventListener('change', () => tocados.add(nombre));
  }
  if (esNueva) {
    const heredar = () => {
      const practica = practicas.find((p) => p.id === entradas.practice_id.value);
      if (!practica) return;
      if (!tocados.has('intensity') && practica.default_intensity) {
        entradas.intensity.value = String(practica.default_intensity);
      }
      if (!tocados.has('level') && practica.level) entradas.level.value = practica.level;
      if (!tocados.has('color_variant') && practica.color_variant) {
        entradas.color_variant.value = practica.color_variant;
      }
    };
    entradas.practice_id.addEventListener('change', heredar);
    heredar();
  }

  /* Alcance del cambio: solo cuando la serie ya lleva semanas rodando. */
  let alcanceRadios = [];
  let selectorFecha = null;
  let bloqueFecha = null;

  function bloqueAlcance() {
    if (!pedirAlcance) return null;

    const opciones = [
      {
        valor: ALCANCE.UNA,
        texto: 'Solo esta sesión',
        ayuda: 'Crea un cambio puntual para el día que elijas. El resto de semanas siguen igual.',
      },
      {
        valor: ALCANCE.SIGUIENTES,
        texto: 'Esta y las siguientes',
        ayuda: 'Cierra la serie el día anterior y crea otra desde esa fecha. Lo ya pasado se queda como estaba.',
      },
      {
        valor: ALCANCE.SERIE,
        texto: 'Toda la serie',
        ayuda: 'Cambia también las semanas que ya han pasado.',
      },
    ];

    alcanceRadios = opciones.map((op, indice) =>
      el('input', {
        type: 'radio',
        name: 'cls-alcance',
        id: `cls-alcance-${op.valor}`,
        value: op.valor,
        checked: indice === 1,
      }),
    );

    selectorFecha = el('select', { class: 'campo__control', id: 'cls-alcance-fecha' });
    for (const fecha of fechas) {
      selectorFecha.appendChild(opcion(fecha, `${capitalizar(WEEKDAY_NAMES[diaIso(fecha)])} ${fmtFecha(fecha)}`));
    }

    bloqueFecha = campo({
      id: 'cls-alcance-fecha',
      etiqueta: 'A partir de esta fecha',
      control: selectorFecha,
      ayuda: 'Solo aparecen los días en los que toca esta clase.',
    });

    const refrescar = () => {
      const marcado = alcanceRadios.find((radio) => radio.checked);
      const necesitaFecha = marcado && marcado.value !== ALCANCE.SERIE;
      if (necesitaFecha) bloqueFecha.removeAttribute('hidden');
      else bloqueFecha.setAttribute('hidden', '');
    };
    for (const radio of alcanceRadios) radio.addEventListener('change', refrescar);

    const conjunto = el(
      'fieldset',
      { class: 'conjunto horarios-alcance', id: 'cls-alcance' },
      el('legend', { text: '¿A qué sesiones afecta el cambio?' }),
      el('p', {
        class: 'campo__ayuda',
        text: 'Esta clase ya ha dado sesiones. Dinos qué quieres cambiar para no tocar lo que ya ha pasado.',
      }),
      opciones.map((op, indice) =>
        el(
          'div',
          { class: 'horarios-alcance__opcion' },
          el(
            'div',
            { class: 'campo campo--fila' },
            alcanceRadios[indice],
            el('label', { class: 'campo__etiqueta', for: `cls-alcance-${op.valor}` }, op.texto),
          ),
          el('p', { class: 'horarios-alcance__ayuda', text: op.ayuda }),
        ),
      ),
      bloqueFecha,
      el('p', { class: 'campo__error', id: 'cls-alcance-error', role: 'alert' }),
    );
    refrescar();
    return conjunto;
  }

  const formulario = el(
    'form',
    { class: 'formulario formulario--modal horarios-formulario', novalidate: true, autocomplete: 'off' },
    sugerencias,
    bloqueAlcance(),
    campo({ id: 'cls-practica', etiqueta: 'Práctica', control: entradas.practice_id }),
    campo({
      id: 'cls-profesora',
      etiqueta: 'Profesora',
      control: entradas.teacher_id,
      ayuda: `Si no eliges ninguna, la web mostrará «${DEFAULT_TEACHER_NAME}».`,
    }),
    campo({
      id: 'cls-titulo',
      etiqueta: 'Título propio (opcional)',
      control: entradas.title,
      ayuda: 'Si lo dejas vacío se usa el nombre de la práctica.',
    }),
    el(
      'div',
      { class: 'campo-grupo campo-grupo--dos' },
      campo({ id: 'cls-dia', etiqueta: 'Día de la semana', control: entradas.weekday }),
      campo({ id: 'cls-hora', etiqueta: 'Hora de inicio', control: entradas.start_time }),
    ),
    el(
      'div',
      { class: 'campo-grupo campo-grupo--dos' },
      campo({ id: 'cls-duracion', etiqueta: 'Duración (minutos)', control: entradas.duration_min }),
      campo({ id: 'cls-intensidad', etiqueta: 'Intensidad', control: entradas.intensity }),
    ),
    campo({
      id: 'cls-nivel',
      etiqueta: 'Nivel',
      control: entradas.level,
      ayuda: 'Por ejemplo: Todos los niveles, Iniciación, Práctica continuada.',
    }),
    el(
      'div',
      { class: 'campo-grupo campo-grupo--dos' },
      campo({
        id: 'cls-aforo',
        etiqueta: 'Aforo (opcional)',
        control: entradas.capacity,
        ayuda: 'Cuántas personas caben en la sala.',
      }),
      campo({
        id: 'cls-plazas',
        etiqueta: 'Plazas disponibles (opcional)',
        control: entradas.spots_available,
        ayuda: 'Si pones 0, la web mostrará la clase como completa.',
      }),
    ),
    campo({
      id: 'cls-lugar',
      etiqueta: 'Ubicación',
      control: entradas.location,
      ayuda: 'Sala principal, sala pequeña, jardín…',
    }),
    campo({
      id: 'cls-color',
      etiqueta: 'Color de la tarjeta',
      control: entradas.color_variant,
      ayuda: 'Solo cambia el aspecto en la web.',
    }),
    campo({
      id: 'cls-estado',
      etiqueta: 'Estado',
      control: entradas.status,
      ayuda: 'Solo las clases activas aparecen en el horario publicado.',
    }),
    el(
      'div',
      { class: 'campo campo--fila' },
      entradas.visible,
      el('label', { class: 'campo__etiqueta', for: 'cls-visible' }, 'Mostrar esta clase en la web'),
    ),
    el(
      'div',
      { class: 'campo-grupo campo-grupo--dos' },
      campo({
        id: 'cls-inicio',
        etiqueta: 'Fecha de inicio',
        control: entradas.start_date,
        ayuda: 'Desde cuándo se repite cada semana.',
      }),
      campo({
        id: 'cls-fin',
        etiqueta: 'Fecha de fin (opcional)',
        control: entradas.end_date,
        ayuda: 'Déjala vacía si la clase no tiene fecha de final.',
      }),
    ),
    campo({
      id: 'cls-notas',
      etiqueta: 'Notas internas',
      control: entradas.notes,
      ayuda: 'Recordatorios para el equipo. No se publican en la web.',
    }),
    el('p', {
      class: 'nota',
      text: `Al guardar, el cambio queda en el panel. ${RECORDATORIO}`,
    }),
  );

  /** Datos del formulario con el formato de la tabla `recurring_classes`. */
  function valores() {
    return {
      practice_id: textoONull(entradas.practice_id.value),
      teacher_id: textoONull(entradas.teacher_id.value),
      title: textoONull(entradas.title.value),
      weekday: enteroONull(entradas.weekday.value),
      start_time: textoONull(entradas.start_time.value),
      duration_min: enteroONull(entradas.duration_min.value),
      intensity: enteroONull(entradas.intensity.value),
      level: textoONull(entradas.level.value),
      capacity: enteroONull(entradas.capacity.value),
      spots_available: enteroONull(entradas.spots_available.value),
      location: textoONull(entradas.location.value),
      color_variant: textoONull(entradas.color_variant.value),
      status: entradas.status.value || CLASS_STATUS.ACTIVE,
      visible: entradas.visible.checked,
      start_date: textoONull(entradas.start_date.value),
      end_date: textoONull(entradas.end_date.value),
      notes: textoONull(entradas.notes.value),
    };
  }

  /** Errores que `validateClass` no puede ver porque el dato ni siquiera es un número. */
  function erroresLocales(datos) {
    const errores = {};
    if (Number.isNaN(datos.duration_min)) errores.duration_min = 'La duración debe ser un número de minutos.';
    if (Number.isNaN(datos.capacity)) errores.capacity = 'El aforo debe ser un número entero.';
    if (Number.isNaN(datos.spots_available)) {
      errores.spots_available = 'Las plazas disponibles deben ser un número entero.';
    }
    if (Number.isNaN(datos.intensity)) errores.intensity = 'Elige la intensidad de la clase.';
    if (Number.isNaN(datos.weekday)) errores.weekday = 'Elige el día de la semana.';
    return errores;
  }

  /** Alcance elegido: `{ modo, fecha }`. Sin pregunta, toda la serie. */
  function alcance() {
    if (!pedirAlcance) return { modo: ALCANCE.SERIE, fecha: null };
    const marcado = alcanceRadios.find((radio) => radio.checked);
    return {
      modo: marcado ? marcado.value : ALCANCE.SERIE,
      fecha: selectorFecha ? selectorFecha.value || null : null,
    };
  }

  function limpiarErrores() {
    for (const nodo of formulario.querySelectorAll('.campo__error')) nodo.textContent = '';
    for (const nodo of formulario.querySelectorAll('[aria-invalid]')) nodo.removeAttribute('aria-invalid');
  }

  /** Pinta cada error debajo de su campo y devuelve el primer control afectado. */
  function pintarErrores(errores) {
    limpiarErrores();
    let primero = null;
    for (const [clave, mensaje] of Object.entries(errores)) {
      const id = CAMPO_POR_ERROR[clave] || 'cls-practica';
      const aviso = formulario.querySelector(`#${id}-error`);
      if (aviso) aviso.textContent = mensaje;

      const control =
        clave === 'alcance' ? alcanceRadios[0] || null : formulario.querySelector(`#${id}`);
      if (control) {
        if (clave !== 'alcance') {
          control.setAttribute('aria-invalid', 'true');
          control.setAttribute('aria-describedby', `${id}-error`);
        }
        if (!primero) primero = control;
      }
    }
    return primero;
  }

  return { nodo: formulario, valores, erroresLocales, pintarErrores, limpiarErrores, alcance, entradas };
}

/* ══════════ Vista ══════════ */

/**
 * Monta la vista de horarios.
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
    clases: [],
    practicas: [],
    profesoras: [],
    error: null,
    filtros: { texto: '', practica: 'todas', profesora: 'todas', estado: 'todos', dia: 'todos' },
  };

  const dom = { resumen: null, zona: null };

  contenedor.classList.add('vista-horarios');
  contenedor.setAttribute('aria-busy', 'true');
  vaciar(contenedor).appendChild(skeleton(5));

  const puedeEditar = () => permitido(ctx, estado.usuario, 'editar', ROLES_EDICION);

  /* ---- Datos ---- */

  async function cargar() {
    estado.error = null;
    if (!estado.repo) estado.repo = await getRepository();
    if (!estado.usuario && typeof estado.repo.currentUser === 'function') {
      estado.usuario = await estado.repo.currentUser().catch(() => null);
    }
    const [clases, practicas, profesoras] = await Promise.all([
      estado.repo.listClasses(),
      estado.repo.listPractices(),
      estado.repo.listTeachers(),
    ]);
    estado.clases = Array.isArray(clases) ? clases : [];
    estado.practicas = ordenarPracticas(Array.isArray(practicas) ? practicas : []);
    estado.profesoras = ordenarPorNombre(Array.isArray(profesoras) ? profesoras : []);
  }

  async function recargar() {
    try {
      const clases = await estado.repo.listClasses();
      estado.clases = Array.isArray(clases) ? clases : [];
    } catch (error) {
      toast(error?.message || 'No se ha podido actualizar el horario.', 'error');
    }
    if (estado.vivo) pintarResultados();
  }

  function ordenarPracticas(lista) {
    return [...lista].sort((a, b) => {
      const oa = Number.isFinite(Number(a.sort_order)) ? Number(a.sort_order) : 999;
      const ob = Number.isFinite(Number(b.sort_order)) ? Number(b.sort_order) : 999;
      if (oa !== ob) return oa - ob;
      return String(a.name || '').localeCompare(String(b.name || ''), 'es');
    });
  }

  function ordenarPorNombre(lista) {
    return [...lista].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
  }

  const practicaDe = (cls) => estado.practicas.find((p) => p.id === cls.practice_id) || null;
  const profesoraDe = (cls) => estado.profesoras.find((t) => t.id === cls.teacher_id) || null;

  /** Nombre visible de una clase: su título propio o el de la práctica. */
  function nombreDe(cls) {
    return textoONull(cls.title) || practicaDe(cls)?.name || 'Clase de yoga';
  }

  /** Descripción corta para historial y confirmaciones. */
  function describir(cls) {
    const dia = WEEKDAY_NAMES[Number(cls.weekday)] || 'día sin definir';
    return `«${nombreDe(cls)}», ${dia} a las ${horaCorta(cls.start_time) || '—'}`;
  }

  /** Niveles ya escritos, para sugerirlos en el formulario. */
  function nivelesConocidos() {
    const valores = new Set();
    for (const cls of estado.clases) if (textoONull(cls.level)) valores.add(cls.level.trim());
    for (const practica of estado.practicas) if (textoONull(practica.level)) valores.add(practica.level.trim());
    return [...valores].sort((a, b) => a.localeCompare(b, 'es'));
  }

  /* ---- Historial ---- */

  async function registrar(action, entityId, summary, entity = ENTITIES.class) {
    try {
      await estado.repo.logAudit({
        action,
        entity,
        entity_id: entityId,
        summary,
        actor_id: estado.usuario?.id ?? null,
        actor_email: estado.usuario?.email ?? null,
      });
    } catch (error) {
      // El historial no puede impedir el trabajo: se avisa solo por consola.
      console.warn('[ananda] No se ha podido registrar la acción en el historial.', error);
    }
  }

  /* ---- Guardar ---- */

  function abrirFormulario(clase) {
    const esNueva = !clase?.id;
    const hoy = hoyISO();
    const fechas = esNueva ? [] : fechasDeLaSerie(clase, { desde: hoy });
    const pedirAlcance = !esNueva && tieneSesionesPasadas(clase, hoy) && fechas.length > 0;

    const formulario = construirFormulario({
      clase,
      practicas: estado.practicas,
      profesoras: estado.profesoras,
      niveles: nivelesConocidos(),
      fechas,
      pedirAlcance,
    });

    async function guardar() {
      const datos = formulario.valores();
      const validacion = validateClass(datos);
      const errores = { ...validacion.errors, ...formulario.erroresLocales(datos) };

      if (Object.keys(errores).length > 0) {
        const primero = formulario.pintarErrores(errores);
        if (primero) primero.focus();
        toast('Revisa los campos marcados en rojo.', 'error');
        return;
      }
      formulario.limpiarErrores();

      try {
        if (esNueva) {
          const creada = await estado.repo.createClass(soloColumnas(datos));
          await registrar('create', creada?.id ?? null, `Clase creada: ${describir(creada || datos)}`);
          toast(`Clase creada. ${RECORDATORIO}`, 'ok');
        } else {
          const guardado = await guardarEdicion(clase, datos, formulario);
          if (!guardado) return;
        }
        cerrarModal();
        await recargar();
      } catch (error) {
        toast(error?.message || 'No se ha podido guardar la clase.', 'error');
      }
    }

    formulario.nodo.addEventListener('submit', (ev) => {
      ev.preventDefault();
      guardar();
    });

    abrirModal({
      titulo: esNueva ? 'Nueva clase' : `Editar ${nombreDe(clase)}`,
      contenido: formulario.nodo,
      acciones: [
        { texto: 'Cancelar', variante: 'secundario' },
        {
          texto: esNueva ? 'Crear clase' : 'Guardar cambios',
          variante: 'primario',
          cerrar: false,
          onClick: guardar,
        },
      ],
    });
  }

  /**
   * Aplica una edición según el alcance elegido.
   * @returns {Promise<boolean>} `true` si se ha guardado algo
   */
  async function guardarEdicion(clase, datos, formulario) {
    const { modo, fecha } = formulario.alcance();
    const original = valoresDeClase(clase);

    if (modo === ALCANCE.SERIE) {
      await estado.repo.updateClass(clase.id, soloColumnas(datos));
      await registrar('update', clase.id, `Clase modificada (toda la serie): ${describir(datos)}`);
      toast(`Cambios guardados en toda la serie. ${RECORDATORIO}`, 'ok');
      return true;
    }

    const cambios = diferencias(original, datos);

    if (modo === ALCANCE.UNA) {
      const noAplicables = Object.keys(cambios).filter((campo) => !(campo in CAMPOS_DE_EXCEPCION));
      if (Object.keys(cambios).length === 0) {
        formulario.pintarErrores({ alcance: 'No has cambiado nada todavía.' });
        return false;
      }
      if (noAplicables.length > 0) {
        formulario.pintarErrores({
          alcance:
            `Un cambio de un solo día no puede cambiar ${enumerar(noAplicables.map((c) => NOMBRE_DE_CAMPO[c]))}. ` +
            'Elige «Esta y las siguientes» o «Toda la serie».',
        });
        return false;
      }
      if (!esFechaISO(fecha)) {
        formulario.pintarErrores({ alcance: 'Elige el día al que afecta el cambio.' });
        return false;
      }

      const excepcion = {
        recurring_class_id: clase.id,
        exception_date: fecha,
        type: 'start_time' in cambios ? EXCEPTION_TYPE.MOVED : EXCEPTION_TYPE.MODIFIED,
      };
      let sustituciones = 0;
      for (const [campo, columna] of Object.entries(CAMPOS_DE_EXCEPCION)) {
        if (!(campo in cambios)) continue;
        excepcion[columna] = cambios[campo];
        if (cambios[campo] !== null && cambios[campo] !== '') sustituciones += 1;
      }
      // Una excepción solo puede sustituir valores, nunca vaciarlos.
      if (sustituciones === 0) {
        formulario.pintarErrores({
          alcance:
            'Un cambio de un solo día puede poner otro dato, pero no dejarlo vacío. ' +
            'Elige «Esta y las siguientes» o «Toda la serie».',
        });
        return false;
      }

      const creada = await estado.repo.createException(excepcion);
      await registrar(
        'update',
        creada?.id ?? null,
        `Cambio puntual del ${fecha} en ${describir(clase)}`,
        ENTITIES.exception,
      );
      toast(`Cambio guardado solo para el ${fmtFecha(fecha)}. ${RECORDATORIO}`, 'ok');
      return true;
    }

    /* «Esta y las siguientes»: la fecha de inicio la decide la división. */
    delete cambios.start_date;
    if (Object.keys(cambios).length === 0) {
      formulario.pintarErrores({ alcance: 'No has cambiado nada todavía.' });
      return false;
    }
    if (!esFechaISO(fecha)) {
      formulario.pintarErrores({ alcance: 'Elige desde qué día se aplican los cambios.' });
      return false;
    }

    const plan = splitSeriesForFuture(clase, fecha, cambios);

    if (plan.mode === 'noop') {
      formulario.pintarErrores({ alcance: plan.warning || 'No se ha podido dividir la serie.' });
      return false;
    }

    if (plan.mode === 'update-series') {
      await estado.repo.updateClass(plan.update.id, soloColumnas(plan.update.patch));
      await registrar('update', clase.id, `Clase modificada desde el ${fecha}: ${describir(datos)}`);
      toast(`Cambios guardados. ${RECORDATORIO}`, 'ok');
      return true;
    }

    // División real: se cierra la serie vieja y nace la nueva. Si la segunda
    // operación falla, se devuelve la primera a su sitio para no dejar el
    // horario a medias.
    await estado.repo.updateClass(plan.close.id, { end_date: plan.close.patch.end_date });
    let creada = null;
    try {
      creada = await estado.repo.createClass(soloColumnas(plan.create));
    } catch (error) {
      try {
        await estado.repo.updateClass(clase.id, { end_date: clase.end_date ?? null });
      } catch {
        /* si tampoco se puede deshacer, el mensaje de error ya avisa */
      }
      throw error;
    }

    await registrar('update', clase.id, `Serie cerrada el ${plan.close.patch.end_date}: ${describir(clase)}`);
    await registrar('create', creada?.id ?? null, `Serie nueva desde el ${fecha}: ${describir(datos)}`);
    toast(`Cambios aplicados desde el ${fmtFecha(fecha)} en adelante. ${RECORDATORIO}`, 'ok');
    return true;
  }

  /* ---- Acciones sueltas ---- */

  async function duplicar(clase) {
    try {
      const copia = await estado.repo.duplicateClass(clase.id);
      await registrar('create', copia?.id ?? null, `Clase duplicada desde ${describir(clase)}`);
      toast('Copia creada y pausada: revísala y actívala cuando quieras.', 'ok');
      await recargar();
    } catch (error) {
      toast(error?.message || 'No se ha podido duplicar la clase.', 'error');
    }
  }

  async function cambiarEstado(clase, nuevoEstado, mensaje) {
    try {
      await estado.repo.setClassStatus(clase.id, nuevoEstado);
      await registrar(
        nuevoEstado === CLASS_STATUS.ACTIVE ? 'restore' : 'update',
        clase.id,
        `Estado «${CLASS_STATUS_LABELS[nuevoEstado]}» en ${describir(clase)}`,
      );
      toast(mensaje, 'ok');
      await recargar();
    } catch (error) {
      toast(error?.message || 'No se ha podido cambiar el estado de la clase.', 'error');
    }
  }

  async function eliminar(clase) {
    const ok = await confirmar({
      titulo: '¿Eliminar la clase?',
      mensaje:
        `${capitalizar(describir(clase))} desaparecerá del horario y ya no volverá a repetirse.\n` +
        'También se borran los cambios puntuales que tuviera esa clase. No se puede deshacer.\n' +
        'Si solo quieres dejar de mostrarla una temporada, es mejor pausarla.',
      textoOk: 'Sí, eliminar',
      textoCancelar: 'No, dejarla',
      peligro: true,
    });
    if (!ok) return;

    try {
      await estado.repo.deleteClass(clase.id);
      await registrar('delete', clase.id, `Clase eliminada: ${describir(clase)}`);
      toast(`Clase eliminada. ${RECORDATORIO}`, 'ok');
      await recargar();
    } catch (error) {
      toast(error?.message || 'No se ha podido eliminar la clase.', 'error');
    }
  }

  /* ---- Filtros ---- */

  function hayFiltros() {
    const f = estado.filtros;
    return (
      f.texto.trim() !== '' ||
      f.practica !== 'todas' ||
      f.profesora !== 'todas' ||
      f.estado !== 'todos' ||
      f.dia !== 'todos'
    );
  }

  function limpiarFiltros() {
    estado.filtros = { texto: '', practica: 'todas', profesora: 'todas', estado: 'todos', dia: 'todos' };
    pintar();
  }

  function clasesVisibles() {
    const f = estado.filtros;
    const busqueda = quitarTildes(f.texto).trim();

    return estado.clases
      .filter((cls) => {
        if (f.practica !== 'todas' && cls.practice_id !== f.practica) return false;
        if (f.profesora !== 'todas') {
          const actual = cls.teacher_id || 'sin-asignar';
          if (actual !== f.profesora) return false;
        }
        if (f.estado !== 'todos' && (cls.status || CLASS_STATUS.ACTIVE) !== f.estado) return false;
        if (f.dia !== 'todos' && Number(cls.weekday) !== Number(f.dia)) return false;
        if (!busqueda) return true;

        const paja = quitarTildes(
          [nombreDe(cls), practicaDe(cls)?.name, profesoraDe(cls)?.name, cls.location, cls.level]
            .filter(Boolean)
            .join(' '),
        );
        return paja.includes(busqueda);
      })
      .sort((a, b) => {
        const dia = Number(a.weekday) - Number(b.weekday);
        if (dia !== 0) return dia;
        const hora = horaCorta(a.start_time).localeCompare(horaCorta(b.start_time));
        if (hora !== 0) return hora;
        return nombreDe(a).localeCompare(nombreDe(b), 'es');
      });
  }

  function barraFiltros() {
    const f = estado.filtros;

    const busqueda = el('input', {
      class: 'campo__control',
      id: 'horarios-busqueda',
      type: 'search',
      placeholder: 'Yin, Marta, sala pequeña…',
      value: f.texto,
      onInput: (ev) => {
        estado.filtros.texto = ev.target.value;
        pintarResultados();
      },
    });

    const selectorPractica = el(
      'select',
      {
        class: 'campo__control',
        id: 'horarios-practica',
        onChange: (ev) => {
          estado.filtros.practica = ev.target.value;
          pintarResultados();
        },
      },
      opcion('todas', 'Todas las prácticas', f.practica === 'todas'),
      estado.practicas.map((p) => opcion(p.id, p.name, p.id === f.practica)),
    );

    const selectorProfesora = el(
      'select',
      {
        class: 'campo__control',
        id: 'horarios-profesora',
        onChange: (ev) => {
          estado.filtros.profesora = ev.target.value;
          pintarResultados();
        },
      },
      opcion('todas', 'Todas las profesoras', f.profesora === 'todas'),
      opcion('sin-asignar', 'Sin asignar', f.profesora === 'sin-asignar'),
      estado.profesoras.map((t) => opcion(t.id, t.name, t.id === f.profesora)),
    );

    const selectorEstado = el(
      'select',
      {
        class: 'campo__control',
        id: 'horarios-estado',
        onChange: (ev) => {
          estado.filtros.estado = ev.target.value;
          pintarResultados();
        },
      },
      opcion('todos', 'Todos los estados', f.estado === 'todos'),
      [CLASS_STATUS.ACTIVE, CLASS_STATUS.INACTIVE, CLASS_STATUS.ARCHIVED].map((valor) =>
        opcion(valor, CLASS_STATUS_LABELS[valor], valor === f.estado),
      ),
    );

    const selectorDia = el(
      'select',
      {
        class: 'campo__control',
        id: 'horarios-dia',
        onChange: (ev) => {
          estado.filtros.dia = ev.target.value;
          pintarResultados();
        },
      },
      opcion('todos', 'Todos los días', f.dia === 'todos'),
      WEEKDAYS.map((dia) => opcion(dia.value, capitalizar(dia.name), String(dia.value) === String(f.dia))),
    );

    return el(
      'section',
      { class: 'horarios-filtros filtros--barra', 'aria-label': 'Filtros del horario' },
      el(
        'div',
        { class: 'horarios-filtros__campos' },
        campo({ id: 'horarios-busqueda', etiqueta: 'Buscar por nombre', control: busqueda }),
        campo({ id: 'horarios-practica', etiqueta: 'Práctica', control: selectorPractica }),
        campo({ id: 'horarios-profesora', etiqueta: 'Profesora', control: selectorProfesora }),
        campo({ id: 'horarios-estado', etiqueta: 'Estado', control: selectorEstado }),
        campo({ id: 'horarios-dia', etiqueta: 'Día', control: selectorDia }),
      ),
      el(
        'div',
        { class: 'acciones' },
        el(
          'button',
          {
            type: 'button',
            class: 'boton boton--fantasma boton--pequeno',
            disabled: !hayFiltros(),
            onClick: () => limpiarFiltros(),
          },
          'Quitar filtros',
        ),
      ),
    );
  }

  /* ---- Pintado del horario ---- */

  function tarjetaClase(cls, hoy) {
    const editable = puedeEditar();
    const estadoClase = cls.status || CLASS_STATUS.ACTIVE;
    const nombre = nombreDe(cls);
    const practica = practicaDe(cls);
    const profesora = profesoraDe(cls);
    const inicio = horaCorta(cls.start_time);
    const fin = horaFin(cls.start_time, cls.duration_min);
    const color = cls.color_variant || practica?.color_variant || null;

    const chips = el(
      'div',
      { class: 'chips' },
      el('span', {
        class: `chip chip--${estadoClase}`,
        text: CLASS_STATUS_LABELS[estadoClase] || estadoClase,
      }),
      cls.visible === false ? el('span', { class: 'chip chip--aviso', text: 'Oculta en la web' }) : null,
      esFechaISO(cls.start_date) && cls.start_date > hoy
        ? el('span', { class: 'chip chip--neutro', text: `Empieza el ${fmtFecha(cls.start_date)}` })
        : null,
      esFechaISO(cls.end_date) && cls.end_date < hoy
        ? el('span', { class: 'chip chip--archived', text: `Terminó el ${fmtFecha(cls.end_date)}` })
        : null,
      Number(cls.spots_available) === 0
        ? el('span', { class: 'chip chip--full', text: 'Sin plazas' })
        : null,
    );

    const datos = el(
      'ul',
      { class: 'horarios-clase__datos' },
      practica && textoONull(cls.title) ? el('li', { text: `Práctica: ${practica.name}` }) : null,
      el('li', { text: `Profesora: ${profesora?.name || DEFAULT_TEACHER_NAME}` }),
      cls.level ? el('li', { text: `Nivel: ${cls.level}` }) : null,
      el('li', { text: `Intensidad: ${INTENSITY_LABELS[Number(cls.intensity)] || '—'}` }),
      cls.location ? el('li', { text: `Ubicación: ${cls.location}` }) : null,
      cls.capacity !== null && cls.capacity !== undefined ? el('li', { text: `Aforo: ${cls.capacity}` }) : null,
      cls.spots_available !== null && cls.spots_available !== undefined
        ? el('li', { text: `Plazas disponibles: ${cls.spots_available}` })
        : null,
      esFechaISO(cls.end_date) && cls.end_date >= hoy
        ? el('li', { text: `Hasta el ${fmtFecha(cls.end_date)}` })
        : null,
    );

    const boton = (texto, variante, onClick, etiquetaLarga) =>
      el(
        'button',
        {
          type: 'button',
          class: `boton boton--${variante} boton--pequeno`,
          'aria-label': `${etiquetaLarga || texto}: ${nombre}, ${WEEKDAY_NAMES[Number(cls.weekday)] || ''} ${inicio}`,
          disabled: !editable,
          title: editable ? null : SIN_PERMISO,
          onClick: editable ? onClick : null,
        },
        texto,
      );

    const acciones = el(
      'div',
      { class: 'horarios-clase__acciones' },
      boton('Editar', 'secundario', () => abrirFormulario(cls)),
      boton('Duplicar', 'secundario', () => duplicar(cls), 'Duplicar la clase'),
      estadoClase === CLASS_STATUS.ACTIVE
        ? boton(
            'Pausar',
            'secundario',
            () =>
              cambiarEstado(
                cls,
                CLASS_STATUS.INACTIVE,
                `Clase pausada: deja de salir en el horario. ${RECORDATORIO}`,
              ),
            'Pausar la clase',
          )
        : boton(
            'Activar',
            'primario',
            () =>
              cambiarEstado(
                cls,
                CLASS_STATUS.ACTIVE,
                `Clase activada: vuelve al horario. ${RECORDATORIO}`,
              ),
            'Activar la clase',
          ),
      estadoClase !== CLASS_STATUS.ARCHIVED
        ? boton(
            'Archivar',
            'peligro',
            () =>
              cambiarEstado(
                cls,
                CLASS_STATUS.ARCHIVED,
                'Clase archivada: se guarda por si la recuperas, pero no se publica.',
              ),
            'Archivar la clase',
          )
        : null,
      boton('Eliminar', 'peligro', () => eliminar(cls), 'Eliminar la clase'),
    );

    return el(
      'li',
      {
        class: [
          'horarios-clase',
          `horarios-clase--${estadoClase}`,
          color ? `horarios-clase--color-${color}` : null,
        ],
      },
      el('p', { class: 'horarios-clase__hora', text: `${inicio}${fin ? `–${fin}` : ''} · ${cls.duration_min} min` }),
      el('h4', { class: 'horarios-clase__titulo', text: nombre }),
      chips,
      datos,
      textoONull(cls.notes) ? el('p', { class: 'horarios-clase__notas', text: cls.notes }) : null,
      acciones,
    );
  }

  function columnaDia(dia, clasesDelDia, hoy) {
    const idTitulo = `horarios-dia-${dia}`;
    const lista = el('ul', { class: 'horarios-dia__lista' });
    for (const cls of clasesDelDia) lista.appendChild(tarjetaClase(cls, hoy));

    return el(
      'section',
      {
        class: ['horarios-dia', clasesDelDia.length === 0 ? 'horarios-dia--vacio' : null],
        'aria-labelledby': idTitulo,
      },
      el('h3', {
        class: 'horarios-dia__titulo',
        id: idTitulo,
        text: `${capitalizar(WEEKDAY_NAMES[dia])}${clasesDelDia.length ? ` · ${clasesDelDia.length}` : ''}`,
      }),
      clasesDelDia.length
        ? lista
        : el('p', { class: 'horarios-dia__vacio', text: 'Sin clases este día.' }),
    );
  }

  function pintarResultados() {
    if (!dom.zona) return;
    vaciar(dom.zona);

    const visibles = clasesVisibles();
    const activas = visibles.filter((cls) => (cls.status || CLASS_STATUS.ACTIVE) === CLASS_STATUS.ACTIVE).length;

    if (dom.resumen) {
      dom.resumen.textContent =
        visibles.length === 0
          ? 'No se ve ninguna clase con estos filtros.'
          : `${visibles.length} ${visibles.length === 1 ? 'clase' : 'clases'} a la vista · ${activas} ${activas === 1 ? 'activa' : 'activas'}.`;
    }

    if (visibles.length === 0) {
      const sinNada = estado.clases.length === 0;
      dom.zona.appendChild(
        estadoVacio({
          titulo: sinNada ? 'Todavía no hay clases en el horario' : 'Ninguna clase con esos filtros',
          mensaje: sinNada
            ? 'Crea la primera clase semanal y aparecerá aquí, en su día y su hora.'
            : 'Prueba a quitar algún filtro o a buscar otra cosa.',
          accion: sinNada
            ? puedeEditar()
              ? { texto: 'Crear la primera clase', onClick: () => abrirFormulario(null) }
              : null
            : { texto: 'Quitar filtros', onClick: () => limpiarFiltros() },
        }),
      );
      return;
    }

    const hoy = hoyISO();
    const dias =
      estado.filtros.dia === 'todos' ? WEEKDAYS.map((d) => d.value) : [Number(estado.filtros.dia)];

    const semana = el('div', {
      class: ['horarios-semana', dias.length === 7 ? 'horarios-semana--completa' : null],
    });
    for (const dia of dias) {
      semana.appendChild(columnaDia(dia, visibles.filter((cls) => Number(cls.weekday) === dia), hoy));
    }
    dom.zona.appendChild(semana);
  }

  function pintar() {
    vaciar(contenedor);
    contenedor.removeAttribute('aria-busy');

    if (estado.error) {
      contenedor.appendChild(
        estadoVacio({
          titulo: 'No se ha podido cargar el horario',
          mensaje: estado.error,
          accion: {
            texto: 'Reintentar',
            onClick: async () => {
              contenedor.setAttribute('aria-busy', 'true');
              vaciar(contenedor).appendChild(skeleton(5));
              try {
                await cargar();
              } catch (error) {
                estado.error = error?.message || 'No se ha podido cargar el horario.';
              }
              if (estado.vivo) pintar();
            },
          },
        }),
      );
      return;
    }

    const editable = puedeEditar();

    const cabecera = el(
      'header',
      { class: 'horarios-cabecera' },
      el(
        'div',
        { class: 'horarios-cabecera__textos' },
        el('h1', { class: 'titulo-vista', text: 'Horarios' }),
        el('p', {
          class: 'entradilla',
          text: 'Las clases que se repiten cada semana. Aquí se cambian el día, la hora, la profesora y todo lo demás.',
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
        'Nueva clase',
      ),
    );

    dom.resumen = el('p', { class: 'meta', role: 'status', 'aria-live': 'polite' });
    dom.zona = el('div', { class: 'horarios-zona' });

    contenedor.appendChild(cabecera);
    contenedor.appendChild(
      el('p', { class: 'aviso', text: `Los cambios se guardan en el panel. ${RECORDATORIO}` }),
    );
    if (!editable) contenedor.appendChild(el('p', { class: 'nota nota--alerta', text: SIN_PERMISO }));
    contenedor.appendChild(barraFiltros());
    contenedor.appendChild(dom.resumen);
    contenedor.appendChild(dom.zona);

    pintarResultados();
  }

  try {
    await cargar();
  } catch (error) {
    estado.error = error?.message || 'No se ha podido cargar el horario.';
  }
  if (!estado.vivo) return () => {};
  pintar();

  return function desmontar() {
    estado.vivo = false;
    cerrarModal();
    contenedor.classList.remove('vista-horarios');
  };
}

export default montar;
