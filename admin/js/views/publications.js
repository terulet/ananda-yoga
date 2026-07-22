/**
 * Ananda Yoga · Panel · Vista de Publicaciones
 * ---------------------------------------------
 * Es el puente entre el borrador (tablas de trabajo) y lo que ve el público
 * (contrato §2). Aquí se responde a cuatro preguntas:
 *
 *   1. ¿Qué he cambiado desde la última publicación?  → diffAgainstSnapshot
 *   2. ¿Cómo quedará la web si publico?               → vista previa de 2 semanas
 *   3. ¿Publico?                                      → repo.publish()
 *   4. ¿Puedo volver atrás?                           → historial + repo.rollback()
 *
 * Además exporta el horario publicado a JSON y a CSV (Excel en español: separador
 * «;» y UTF-8 con BOM).
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { getRepository } from '../../../js/data/repository.js';
import {
  addDays,
  buildSnapshot,
  diffAgainstSnapshot,
  formatDateShort,
  sessionEndTime,
} from '../../../js/shared/schedule-core.js';
import {
  DEFAULT_SNAPSHOT_RANGE_DAYS,
  EVENT_STATUS_LABELS,
  INTENSITY_LABELS,
  ROLES,
  SESSION_STATUS,
  SESSION_STATUS_LABELS,
  TIMEZONE,
} from '../../../js/shared/constants.js';
import { abrirModal, cerrarModal, el, estadoVacio, fmtDiaLargo, skeleton, toast, vaciar } from '../ui.js';

/* ══════════ Constantes de la vista ══════════ */

/** Días de horizonte de la vista previa: dos semanas completas. */
const DIAS_VISTA_PREVIA = 13;

/** Cuántos cambios se enseñan antes de plegar el resto. */
const CAMBIOS_VISIBLES = 20;

const ROLES_PUBLICAR = Object.freeze([ROLES.OWNER, ROLES.EDITOR]);
const ROLES_RESTAURAR = Object.freeze([ROLES.OWNER]);

const PALABRA_RESTAURAR = 'RESTAURAR';

const SIN_PERMISO_PUBLICAR =
  'Tu cuenta es de solo lectura: puedes revisar los cambios y descargar el horario, pero no publicarlos. ' +
  'Pídeselo a quien lleve el panel.';
const SIN_PERMISO_RESTAURAR = 'Solo la propietaria puede restaurar una versión anterior.';

const ETIQUETA_TIPO = Object.freeze({ session: 'Clase', closure: 'Cierre', event: 'Evento' });

/* ══════════ Permisos ══════════ */

function rolActual(ctx, usuario) {
  return ctx?.rol || ctx?.usuario?.role || ctx?.user?.role || usuario?.role || ROLES.VIEWER;
}

/**
 * Resuelve un permiso. Manda `ctx.puede(accion)` si el panel lo expone y responde
 * un booleano; si no conoce la acción, se decide por rol (contrato §5).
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
let formateadorSello = null;

function formatoEnZona(opciones) {
  try {
    return new Intl.DateTimeFormat('es-ES', { timeZone: TIMEZONE, ...opciones });
  } catch {
    return new Intl.DateTimeFormat('es-ES', opciones);
  }
}

/** Fecha de hoy en el calendario del centro, como ISO `YYYY-MM-DD`. */
function hoyISO() {
  if (!formateadorFecha) {
    formateadorFecha = formatoEnZona({ year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  const partes = {};
  for (const parte of formateadorFecha.formatToParts(new Date())) {
    if (parte.type !== 'literal') partes[parte.type] = parte.value;
  }
  return `${partes.year}-${partes.month}-${partes.day}`;
}

/** Marca temporal legible: «22/07/2026 a las 01:00». */
function fmtSello(iso) {
  if (!iso) return 'fecha desconocida';
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return 'fecha desconocida';
  if (!formateadorSello) {
    formateadorSello = formatoEnZona({
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  }
  const partes = {};
  for (const parte of formateadorSello.formatToParts(fecha)) {
    if (parte.type !== 'literal') partes[parte.type] = parte.value;
  }
  const hora = partes.hour === '24' ? '00' : partes.hour;
  return `${partes.day}/${partes.month}/${partes.year} a las ${hora}:${partes.minute}`;
}

/* ══════════ Texto ══════════ */

function plural(cantidad, singular, pluralTexto) {
  return `${cantidad} ${cantidad === 1 ? singular : pluralTexto}`;
}

function euros(centimos) {
  const numero = Number(centimos);
  if (!Number.isFinite(numero)) return String(centimos);
  return `${(numero / 100).toFixed(2).replace('.', ',')} €`;
}

/** Traduce el valor de un campo del diff a algo que se entienda de un vistazo. */
function valorLegible(campo, valor) {
  if (valor === null || valor === undefined || valor === '') return 'sin indicar';
  switch (campo) {
    case 'status':
      return SESSION_STATUS_LABELS[valor] || EVENT_STATUS_LABELS[valor] || String(valor);
    case 'durationMin':
      return `${valor} min`;
    case 'intensity':
      return INTENSITY_LABELS[valor] || String(valor);
    case 'priceCents':
      return euros(valor);
    case 'startsAt':
      return fmtSello(valor);
    default:
      return String(valor);
  }
}

/** Nombre de quien publicó, con los datos que haya. */
function autorDe(fila, usuario) {
  if (fila?.published_by_email) return fila.published_by_email;
  if (fila?.published_by && usuario && fila.published_by === usuario.id) {
    return usuario.full_name || usuario.email || 'tu cuenta';
  }
  if (fila?.published_by) return 'otra persona del equipo';
  return 'sin identificar';
}

/* ══════════ Descargas ══════════ */

function descargar(nombre, partes, tipo) {
  const blob = new Blob(partes, { type: tipo });
  const url = URL.createObjectURL(blob);
  const enlace = el('a', { href: url, download: nombre, style: { display: 'none' } });
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Celda de CSV: comillas cuando hace falta y protección contra fórmulas de Excel
 * (un texto que empieza por = + - @ podría ejecutarse al abrir el archivo).
 */
function celdaCSV(valor) {
  let texto = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@]/.test(texto)) texto = `'${texto}`;
  if (/[";\n\r]/.test(texto)) texto = `"${texto.replace(/"/g, '""')}"`;
  return texto;
}

const CABECERAS_CSV = Object.freeze([
  'Fecha',
  'Día',
  'Hora inicio',
  'Hora fin',
  'Duración (min)',
  'Clase',
  'Práctica',
  'Profesora',
  'Nivel',
  'Intensidad',
  'Aforo',
  'Plazas libres',
  'Sala',
  'Estado',
  'Motivo',
]);

function snapshotACSV(snapshot) {
  const filas = [CABECERAS_CSV.join(';')];
  for (const sesion of snapshot?.sessions || []) {
    filas.push(
      [
        sesion.date,
        formatDateShort(sesion.date).split(' ')[0],
        sesion.startTime,
        sessionEndTime(sesion.startTime, sesion.durationMin) || '',
        sesion.durationMin,
        sesion.title,
        sesion.practiceSlug,
        sesion.teacher,
        sesion.level,
        sesion.intensity !== null && sesion.intensity !== undefined ? INTENSITY_LABELS[sesion.intensity] || sesion.intensity : '',
        sesion.capacity,
        sesion.spotsAvailable,
        sesion.location,
        SESSION_STATUS_LABELS[sesion.status] || sesion.status,
        sesion.reason,
      ]
        .map(celdaCSV)
        .join(';'),
    );
  }
  return filas.join('\r\n');
}

/* ══════════ Estilos mínimos de la vista ══════════ */

const ID_ESTILOS = 'estilos-vista-publicaciones';

const CSS = `
.vista-publicaciones { display: grid; gap: 1.1rem; }
.pub-bloque { display: grid; gap: .6rem; padding: 1rem; border-radius: 14px;
  border: 1px solid rgba(2,89,174,.18); background: rgba(192,239,247,.12); }
.pub-bloque--atencion { border-color: rgba(1,152,206,.55); background: rgba(52,197,228,.14); }
.pub-titulo { margin: 0; font-size: 1.35rem; line-height: 1.2; }
.pub-titular { margin: 0; font-size: 1.08rem; font-weight: 600; }
.pub-meta { margin: 0; font-size: .85rem; opacity: .8; }
.pub-nota { margin: 0; font-size: .82rem; opacity: .78; }
.pub-nota--aviso { color: #8a5a00; }
.pub-acciones { display: flex; flex-wrap: wrap; gap: .5rem; }
.pub-grupo { display: grid; gap: .35rem; }
.pub-grupo__titulo { margin: .4rem 0 0; font-size: .95rem; }
.pub-lista { margin: 0; padding: 0; list-style: none; display: grid; gap: .35rem; }
.pub-item { display: grid; gap: .15rem; font-size: .9rem; padding: .4rem .5rem; border-radius: 10px;
  background: rgba(255,255,255,.45); }
.pub-item__linea { display: flex; flex-wrap: wrap; gap: .4rem; align-items: baseline; }
.pub-detalles { margin: 0; padding-left: 1.1rem; font-size: .82rem; opacity: .85; }
.pub-chip { font-size: .72rem; padding: .12rem .5rem; border-radius: 999px; border: 1px solid currentColor; white-space: nowrap; }
.pub-chip--session { color: var(--azul, #0259AE); }
.pub-chip--closure { color: #8a5a00; }
.pub-chip--event { color: #6b3fa0; }
.pub-chip--actual { color: var(--azul, #0259AE); background: rgba(16,174,210,.16); }
.pub-chip--estado { color: #a4241c; }
.pub-previa { border: 1px solid rgba(2,89,174,.18); border-radius: 14px; padding: .6rem 1rem; }
.pub-previa > summary { cursor: pointer; font-weight: 600; padding: .3rem 0; }
.pub-previa__cuerpo { display: grid; gap: .7rem; margin-top: .6rem; max-height: 60vh; overflow-y: auto;
  -webkit-overflow-scrolling: touch; }
.pub-dia { display: grid; gap: .25rem; }
.pub-dia__titulo { margin: 0; font-size: .9rem; }
.pub-dia__titulo::first-letter { text-transform: uppercase; }
.pub-sesion { font-size: .88rem; padding: .25rem .4rem; border-left: 3px solid rgba(16,174,210,.6); }
.pub-sesion--cancelada { opacity: .7; border-left-color: #a4241c; text-decoration-color: #a4241c; }
.pub-historial { margin: 0; padding: 0; list-style: none; display: grid; gap: .5rem; }
.pub-version { display: grid; gap: .3rem; padding: .6rem .75rem; border-radius: 12px;
  border: 1px solid rgba(2,89,174,.16); }
.pub-version__cabecera { display: flex; flex-wrap: wrap; gap: .5rem; align-items: baseline; }
.pub-version__numero { font-weight: 600; }
.pub-campo { display: grid; gap: .25rem; }
.pub-campo__etiqueta { font-size: .85rem; font-weight: 600; }
.pub-campo__control { font: inherit; width: 100%; padding: .5rem .6rem; border-radius: 10px;
  border: 1px solid rgba(2,89,174,.35); background: rgba(255,255,255,.7); color: #063B64; }
.pub-modal { display: grid; gap: .7rem; max-height: min(64vh, 560px); overflow-y: auto;
  -webkit-overflow-scrolling: touch; }
.pub-resumen { margin: 0; padding-left: 1.1rem; font-size: .9rem; display: grid; gap: .2rem; }
`;

function inyectarEstilos() {
  if (document.getElementById(ID_ESTILOS)) return;
  document.head.appendChild(el('style', { id: ID_ESTILOS, html: CSS }));
}

/* ══════════ Vista ══════════ */

/**
 * Monta la vista de publicaciones.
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
    datos: null,
    publicado: null,
    publicaciones: [],
    previsto: null,
    diff: null,
    rango: null,
    error: null,
    ocupado: false,
    verTodo: { added: false, changed: false, removed: false },
  };

  contenedor.classList.add('vista-publicaciones');
  contenedor.setAttribute('aria-busy', 'true');
  vaciar(contenedor).appendChild(skeleton(6));

  const puedePublicar = () => permitido(ctx, estado.usuario, 'publicar', ROLES_PUBLICAR);
  const puedeRestaurar = () => permitido(ctx, estado.usuario, 'restaurar', ROLES_RESTAURAR);

  /* ---- Datos ---- */

  async function cargar() {
    estado.error = null;
    if (!estado.repo) estado.repo = await getRepository();
    if (!estado.usuario && typeof estado.repo.currentUser === 'function') {
      estado.usuario = await estado.repo.currentUser().catch(() => null);
    }

    const repo = estado.repo;
    const [practices, teachers, classes, exceptions, closures, events, publicado, publicaciones] =
      await Promise.all([
        repo.listPractices(),
        repo.listTeachers(),
        repo.listClasses(),
        repo.listExceptions(),
        repo.listClosures(),
        repo.listEvents(),
        repo.currentSnapshot(),
        repo.listPublications(),
      ]);

    estado.datos = { practices, teachers, classes, exceptions, closures, events };
    estado.publicado = publicado || null;
    estado.publicaciones = Array.isArray(publicaciones) ? publicaciones : [];
    calcular();
  }

  /**
   * Construye la instantánea que se publicaría y la compara con la publicada.
   *
   * La comparación se hace sobre el MISMO rango de fechas que la versión
   * publicada: si se comparasen rangos distintos, todas las sesiones del tramo
   * nuevo aparecerían como «añadidas» y el resumen dejaría de ser útil.
   */
  function calcular() {
    const desde = hoyISO();
    const hasta = addDays(desde, DEFAULT_SNAPSHOT_RANGE_DAYS);
    estado.rango = { from: desde, to: hasta };

    const version = (estado.publicaciones[0]?.version ?? 0) + 1;
    const comun = { ...estado.datos, version };

    estado.previsto = buildSnapshot({ ...comun, from: desde, to: hasta });

    const rangoPublicado =
      estado.publicado?.range?.from && estado.publicado?.range?.to ? estado.publicado.range : null;

    if (!rangoPublicado) {
      estado.diff = null;
      return;
    }
    const comparable =
      rangoPublicado.from === desde && rangoPublicado.to === hasta
        ? estado.previsto
        : buildSnapshot({ ...comun, from: rangoPublicado.from, to: rangoPublicado.to });

    estado.diff = diffAgainstSnapshot(comparable, estado.publicado);
  }

  async function recargar() {
    contenedor.setAttribute('aria-busy', 'true');
    try {
      await cargar();
    } catch (error) {
      estado.error = error?.message || 'No se han podido cargar los datos de publicación.';
    }
    if (estado.vivo) pintar();
  }

  /* ---- Publicar ---- */

  function abrirPublicar() {
    const total = estado.diff ? estado.diff.added.length + estado.diff.changed.length + estado.diff.removed.length : 0;
    const nota = el('textarea', {
      class: 'pub-campo__control',
      id: 'pub-nota',
      rows: '2',
      maxlength: '280',
      placeholder: 'Por ejemplo: horario de septiembre',
    });

    const resumen = el(
      'ul',
      { class: 'pub-resumen' },
      estado.diff
        ? [
            el('li', { text: `${plural(estado.diff.added.length, 'cosa nueva', 'cosas nuevas')}` }),
            el('li', { text: `${plural(estado.diff.changed.length, 'cambio', 'cambios')} en lo que ya había` }),
            el('li', { text: `${plural(estado.diff.removed.length, 'cosa que desaparece', 'cosas que desaparecen')}` }),
          ]
        : el('li', {
            text: `Se publicarán ${plural(estado.previsto?.sessions?.length || 0, 'sesión', 'sesiones')} y ${plural(
              estado.previsto?.events?.length || 0,
              'evento',
              'eventos',
            )}.`,
          }),
    );

    const contenido = el(
      'div',
      { class: 'pub-modal' },
      el('p', {
        text:
          'A partir de este momento, quien entre en la web verá este horario. ' +
          'El anterior deja de mostrarse, aunque queda guardado en el historial por si hay que volver atrás.',
      }),
      el('p', { class: 'pub-meta', text: `Horario del ${formatDateShort(estado.rango.from)} al ${formatDateShort(estado.rango.to)}.` }),
      total > 0 || !estado.diff ? resumen : el('p', { text: 'No hay cambios pendientes: se volvería a publicar lo mismo.' }),
      el(
        'div',
        { class: 'pub-campo' },
        el('label', { class: 'pub-campo__etiqueta', for: 'pub-nota' }, 'Nota para el historial (opcional)'),
        nota,
        el('p', { class: 'pub-nota', text: 'Sirve para acordarte de qué cambiaste. No se muestra en la web.' }),
      ),
      estado.repo.modo === 'local'
        ? el('p', {
            class: 'pub-nota pub-nota--aviso',
            text: 'Modo demostración: esta publicación se guarda solo en este navegador y no llega a la web real.',
          })
        : null,
    );

    abrirModal({
      titulo: '¿Publicar los cambios?',
      contenido,
      acciones: [
        { texto: 'No, todavía no', variante: 'secundario' },
        {
          texto: 'Sí, publicar ahora',
          variante: 'primario',
          cerrar: false,
          onClick: () => publicar(nota.value),
        },
      ],
    });
  }

  async function publicar(nota) {
    if (estado.ocupado) return;
    estado.ocupado = true;
    try {
      const fila = await estado.repo.publish({
        note: String(nota || '').trim() || null,
        from: estado.rango.from,
        to: estado.rango.to,
      });
      cerrarModal();
      toast(`Publicado. La web ya muestra la versión ${fila?.version ?? 'nueva'}.`, 'ok');
      await recargar();
    } catch (error) {
      toast(error?.message || 'No se ha podido publicar.', 'error');
    } finally {
      estado.ocupado = false;
    }
  }

  /* ---- Restaurar ---- */

  function abrirRestaurar(fila) {
    const entrada = el('input', {
      class: 'pub-campo__control',
      id: 'pub-restaurar',
      type: 'text',
      autocapitalize: 'characters',
      autocomplete: 'off',
      placeholder: PALABRA_RESTAURAR,
    });

    const botonRestaurar = el(
      'button',
      {
        type: 'button',
        class: 'boton boton--peligro',
        disabled: true,
        onClick: () => restaurar(fila),
      },
      `Restaurar la versión ${fila.version}`,
    );

    entrada.addEventListener('input', () => {
      const coincide = entrada.value.trim().toUpperCase() === PALABRA_RESTAURAR;
      botonRestaurar.disabled = !coincide;
    });

    const contenido = el(
      'div',
      { class: 'pub-modal' },
      el('p', {
        text: `La web pública volverá a mostrar el horario tal y como estaba en la versión ${fila.version}, publicada el ${fmtSello(fila.published_at)}.`,
      }),
      el('p', {
        text:
          'Lo que hayas cambiado después NO se borra: sigue guardado en el panel. ' +
          'Simplemente deja de verse en la web hasta que vuelvas a publicar.',
      }),
      el('p', { class: 'pub-nota', text: 'Restaurar crea una versión nueva con el contenido de la antigua, así que el historial nunca se pierde.' }),
      el(
        'div',
        { class: 'pub-campo' },
        el('label', { class: 'pub-campo__etiqueta', for: 'pub-restaurar' }, `Para confirmar, escribe ${PALABRA_RESTAURAR}`),
        entrada,
      ),
      el('div', { class: 'pub-acciones' }, botonRestaurar),
    );

    abrirModal({
      titulo: `¿Volver a la versión ${fila.version}?`,
      contenido,
      acciones: [{ texto: 'Cancelar', variante: 'secundario' }],
    });
  }

  async function restaurar(fila) {
    if (estado.ocupado) return;
    estado.ocupado = true;
    try {
      await estado.repo.rollback(fila.id);
      cerrarModal();
      toast(`Restaurada la versión ${fila.version}. La web ya muestra ese horario.`, 'ok');
      await recargar();
    } catch (error) {
      toast(error?.message || 'No se ha podido restaurar la versión.', 'error');
    } finally {
      estado.ocupado = false;
    }
  }

  /* ---- Exportación ---- */

  function exportarJSON() {
    const snapshot = estado.publicado;
    if (!snapshot) return;
    descargar(
      `horario-publicado-v${snapshot.version ?? 'actual'}.json`,
      [JSON.stringify(snapshot, null, 2)],
      'application/json;charset=utf-8',
    );
    toast('Archivo JSON descargado.', 'ok');
  }

  function exportarCSV() {
    const snapshot = estado.publicado;
    if (!snapshot) return;
    // BOM al principio: sin él, Excel en español abre el CSV con las tildes rotas.
    descargar(
      `horario-publicado-v${snapshot.version ?? 'actual'}.csv`,
      ['\uFEFF', snapshotACSV(snapshot)],
      'text/csv;charset=utf-8',
    );
    toast('Archivo CSV descargado.', 'ok');
  }

  /* ---- Pintado ---- */

  function bloqueEstado() {
    const hayCambios = Boolean(estado.diff?.hasChanges);
    const nunca = !estado.publicado;
    const total = estado.diff
      ? estado.diff.added.length + estado.diff.changed.length + estado.diff.removed.length
      : 0;
    const ultima = estado.publicaciones[0] || null;

    let titular;
    if (nunca) titular = 'Todavía no has publicado nunca el horario';
    else if (hayCambios) titular = `Tienes ${plural(total, 'cambio sin publicar', 'cambios sin publicar')}`;
    else titular = 'Todo está publicado';

    const publicarHabilitado = puedePublicar();

    const bloque = el(
      'section',
      { class: ['pub-bloque', hayCambios || nunca ? 'pub-bloque--atencion' : null] },
      el('h1', { class: 'pub-titulo titulo-vista', text: 'Publicaciones' }),
      el('p', { class: 'pub-titular', text: titular }),
      nunca
        ? el('p', {
            class: 'pub-meta',
            text: `Al publicar, la web mostrará ${plural(estado.previsto?.sessions?.length || 0, 'sesión', 'sesiones')} y ${plural(
              estado.previsto?.events?.length || 0,
              'evento',
              'eventos',
            )} del ${formatDateShort(estado.rango.from)} al ${formatDateShort(estado.rango.to)}.`,
          })
        : el('p', {
            class: 'pub-meta',
            text: `Última publicación: versión ${ultima?.version ?? estado.publicado.version} · ${fmtSello(
              ultima?.published_at || estado.publicado.publishedAt,
            )} · por ${autorDe(ultima, estado.usuario)}.`,
          }),
      !hayCambios && !nunca
        ? el('p', { class: 'pub-nota', text: 'Lo que ves en el panel es exactamente lo que ve el público.' })
        : null,
      el(
        'div',
        { class: 'pub-acciones' },
        el(
          'button',
          {
            type: 'button',
            class: 'boton boton--primario',
            disabled: !publicarHabilitado,
            title: publicarHabilitado ? null : SIN_PERMISO_PUBLICAR,
            onClick: publicarHabilitado ? abrirPublicar : null,
          },
          'Publicar cambios',
        ),
      ),
      !publicarHabilitado ? el('p', { class: 'pub-nota', text: SIN_PERMISO_PUBLICAR }) : null,
      estado.repo?.modo === 'local'
        ? el('p', {
            class: 'pub-nota pub-nota--aviso',
            text:
              'Modo demostración: los datos son de ejemplo y no están validados. Al publicar no se actualiza la web real, ' +
              'solo este navegador.',
          })
        : null,
    );
    return bloque;
  }

  function lineaCambio(item, tipoCambio) {
    const detalles =
      tipoCambio === 'changed' && Array.isArray(item.fields)
        ? el(
            'ul',
            { class: 'pub-detalles' },
            item.fields.map((campo) =>
              el('li', {
                text: `${campo.label}: ${valorLegible(campo.field, campo.before)} → ${valorLegible(campo.field, campo.after)}`,
              }),
            ),
          )
        : null;

    return el(
      'li',
      { class: 'pub-item' },
      el(
        'span',
        { class: 'pub-item__linea' },
        el('span', { class: `pub-chip pub-chip--${item.kind}`, text: ETIQUETA_TIPO[item.kind] || 'Cambio' }),
        el('span', { text: item.label }),
      ),
      detalles,
    );
  }

  function grupoCambios(clave, titulo, items) {
    if (!items.length) return null;
    const verTodo = estado.verTodo[clave];
    const mostrados = verTodo ? items : items.slice(0, CAMBIOS_VISIBLES);
    const restantes = items.length - mostrados.length;

    return el(
      'div',
      { class: 'pub-grupo' },
      el('h4', { class: 'pub-grupo__titulo', text: `${titulo} (${items.length})` }),
      el('ul', { class: 'pub-lista' }, mostrados.map((item) => lineaCambio(item, clave))),
      restantes > 0
        ? el(
            'button',
            {
              type: 'button',
              class: 'boton boton--secundario',
              onClick: () => {
                estado.verTodo[clave] = true;
                pintar();
              },
            },
            `Ver ${plural(restantes, 'cambio más', 'cambios más')}`,
          )
        : null,
    );
  }

  function bloqueCambios() {
    if (!estado.publicado) {
      return el(
        'section',
        { class: 'pub-bloque' },
        el('h3', { class: 'pub-titular', text: 'Primera publicación' }),
        el('p', {
          text:
            'Como todavía no hay ninguna versión publicada, no hay nada con lo que comparar. ' +
            'Revisa la vista previa de abajo y, si te cuadra, publica.',
        }),
      );
    }
    if (!estado.diff?.hasChanges) {
      return el(
        'section',
        { class: 'pub-bloque' },
        el('h3', { class: 'pub-titular', text: 'Sin cambios pendientes' }),
        el('p', {
          class: 'pub-nota',
          text: 'Cuando cambies una clase, añadas un cierre o publiques un evento, aparecerá aquí antes de llegar a la web.',
        }),
      );
    }

    return el(
      'section',
      { class: 'pub-bloque' },
      el('h3', { class: 'pub-titular', text: 'Qué cambiará en la web' }),
      grupoCambios('added', 'Aparecerá', estado.diff.added),
      grupoCambios('changed', 'Cambiará', estado.diff.changed),
      grupoCambios('removed', 'Desaparecerá', estado.diff.removed),
    );
  }

  function bloqueVistaPrevia() {
    const limite = addDays(estado.rango.from, DIAS_VISTA_PREVIA);
    const sesiones = (estado.previsto?.sessions || []).filter((s) => s.date <= limite);
    const eventos = (estado.previsto?.events || []).filter(
      (ev) => String(ev.startsAt || '').slice(0, 10) <= limite,
    );
    const cierres = (estado.previsto?.closures || []).filter((c) => c.from <= limite);

    const porDia = new Map();
    for (const sesion of sesiones) {
      if (!porDia.has(sesion.date)) porDia.set(sesion.date, []);
      porDia.get(sesion.date).push(sesion);
    }

    const dias = [...porDia.entries()].map(([fecha, lista]) =>
      el(
        'div',
        { class: 'pub-dia' },
        el('h4', { class: 'pub-dia__titulo', text: fmtDiaLargo(fecha) }),
        el(
          'ul',
          { class: 'pub-lista' },
          lista.map((sesion) => {
            const fin = sessionEndTime(sesion.startTime, sesion.durationMin);
            const cancelada = sesion.status === SESSION_STATUS.CANCELLED;
            const partes = [
              `${sesion.startTime}${fin ? `–${fin}` : ''}`,
              sesion.title,
              sesion.teacher,
              sesion.location,
            ].filter(Boolean);
            return el(
              'li',
              { class: ['pub-sesion', cancelada ? 'pub-sesion--cancelada' : null] },
              el(
                'span',
                { class: 'pub-item__linea' },
                el('span', { text: partes.join(' · ') }),
                sesion.status !== SESSION_STATUS.SCHEDULED
                  ? el('span', {
                      class: 'pub-chip pub-chip--estado',
                      text: [SESSION_STATUS_LABELS[sesion.status] || sesion.status, sesion.reason]
                        .filter(Boolean)
                        .join(': '),
                    })
                  : null,
              ),
            );
          }),
        ),
      ),
    );

    const cuerpo = el(
      'div',
      { class: 'pub-previa__cuerpo' },
      el('p', {
        class: 'pub-meta',
        text: `Del ${formatDateShort(estado.rango.from)} al ${formatDateShort(limite)}, tal y como se verá en la web si publicas.`,
      }),
      cierres.length
        ? el(
            'p',
            { class: 'pub-nota pub-nota--aviso' },
            `Centro cerrado: ${cierres.map((c) => `${formatDateShort(c.from)} → ${formatDateShort(c.to)} (${c.reason})`).join(' · ')}`,
          )
        : null,
      dias.length
        ? dias
        : el('p', { text: 'No hay ninguna clase en las próximas dos semanas. Repásalo antes de publicar.' }),
      eventos.length
        ? el(
            'div',
            { class: 'pub-dia' },
            el('h4', { class: 'pub-dia__titulo', text: 'Eventos anunciados en estas dos semanas' }),
            el(
              'ul',
              { class: 'pub-lista' },
              eventos.map((ev) =>
                el('li', {
                  class: 'pub-sesion',
                  text: `${fmtSello(ev.startsAt)} · ${ev.title}${ev.location ? ` · ${ev.location}` : ''}`,
                }),
              ),
            ),
          )
        : null,
    );

    return el(
      'details',
      { class: 'pub-previa', open: true },
      el('summary', null, 'Vista previa: las próximas dos semanas en la web'),
      cuerpo,
    );
  }

  function bloqueExportar() {
    const hay = Boolean(estado.publicado);
    const boton = (texto, onClick) =>
      el(
        'button',
        {
          type: 'button',
          class: 'boton boton--secundario',
          disabled: !hay,
          title: hay ? null : 'Todavía no hay ninguna versión publicada que descargar.',
          onClick: hay ? onClick : null,
        },
        texto,
      );

    return el(
      'section',
      { class: 'pub-bloque' },
      el('h3', { class: 'pub-titular', text: 'Descargar el horario publicado' }),
      el('div', { class: 'pub-acciones' }, boton('Descargar JSON', exportarJSON), boton('Descargar CSV', exportarCSV)),
      el('p', {
        class: 'pub-nota',
        text:
          'El JSON es la copia exacta de lo publicado: sirve como respaldo y es el archivo que se guarda en ' +
          'data/horario-publicado.json para que la web funcione aunque falle la conexión. ' +
          'El CSV se abre directamente en Excel (separado por «;»).',
      }),
    );
  }

  function bloqueHistorial() {
    if (estado.publicaciones.length === 0) {
      return el(
        'section',
        { class: 'pub-bloque' },
        el('h3', { class: 'pub-titular', text: 'Historial' }),
        el('p', { class: 'pub-nota', text: 'Aquí aparecerán todas las publicaciones, con su fecha y quién las hizo.' }),
      );
    }

    const restaurarHabilitado = puedeRestaurar();

    return el(
      'section',
      { class: 'pub-bloque' },
      el('h3', { class: 'pub-titular', text: 'Historial de publicaciones' }),
      el(
        'ul',
        { class: 'pub-historial' },
        estado.publicaciones.map((fila) =>
          el(
            'li',
            { class: 'pub-version' },
            el(
              'div',
              { class: 'pub-version__cabecera' },
              el('span', { class: 'pub-version__numero', text: `Versión ${fila.version}` }),
              fila.is_current ? el('span', { class: 'pub-chip pub-chip--actual', text: 'En la web ahora' }) : null,
            ),
            el('p', { class: 'pub-meta', text: `${fmtSello(fila.published_at)} · por ${autorDe(fila, estado.usuario)}` }),
            fila.note ? el('p', { class: 'pub-nota', text: `Nota: ${fila.note}` }) : null,
            !fila.is_current
              ? el(
                  'div',
                  { class: 'pub-acciones' },
                  el(
                    'button',
                    {
                      type: 'button',
                      class: 'boton boton--secundario',
                      disabled: !restaurarHabilitado,
                      title: restaurarHabilitado ? null : SIN_PERMISO_RESTAURAR,
                      onClick: restaurarHabilitado ? () => abrirRestaurar(fila) : null,
                    },
                    'Restaurar esta versión',
                  ),
                )
              : null,
          ),
        ),
      ),
      !restaurarHabilitado ? el('p', { class: 'pub-nota', text: SIN_PERMISO_RESTAURAR }) : null,
    );
  }

  function pintar() {
    vaciar(contenedor);
    contenedor.removeAttribute('aria-busy');

    if (estado.error) {
      contenedor.appendChild(
        estadoVacio({
          titulo: 'No se ha podido preparar la publicación',
          mensaje: estado.error,
          accion: { texto: 'Reintentar', onClick: () => recargar() },
        }),
      );
      return;
    }

    contenedor.appendChild(bloqueEstado());
    contenedor.appendChild(bloqueCambios());
    contenedor.appendChild(bloqueVistaPrevia());
    contenedor.appendChild(bloqueExportar());
    contenedor.appendChild(bloqueHistorial());
  }

  try {
    await cargar();
  } catch (error) {
    estado.error = error?.message || 'No se han podido cargar los datos de publicación.';
  }
  if (!estado.vivo) return () => {};
  pintar();

  return function desmontar() {
    estado.vivo = false;
    contenedor.classList.remove('vista-publicaciones');
  };
}

export default montar;
