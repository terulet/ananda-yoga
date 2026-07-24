/**
 * Ananda Yoga · Panel · Vista de Resumen (portada)
 * -------------------------------------------------
 * Es la primera pantalla del panel y está pensada para una persona que no es
 * técnica. Responde de un vistazo a cinco preguntas:
 *
 *   1. ¿Cuál es la próxima clase?            → expandSchedule + nextSession
 *   2. ¿Cuántas clases hay esta semana?      → weekRange + sessionsOfWeek
 *   3. ¿Me queda algo por publicar?          → buildSnapshot + diffAgainstSnapshot
 *   4. ¿Hay clases canceladas o cierres?     → sesiones canceladas y `closures`
 *   5. ¿Cuándo publiqué por última vez?      → repo.listPublications()
 *
 * Cada tarjeta pide sus propios datos y muestra su propio error: si una consulta
 * falla, el resto de la pantalla sigue funcionando.
 *
 * Ni una palabra de jerga: aquí no se habla de instantáneas, diferencias ni
 * consultas, sino de «lo que ve la web» y «cambios sin publicar».
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { getRepository } from '../../../js/data/repository.js';
import {
  addDays,
  buildSnapshot,
  diffAgainstSnapshot,
  expandSchedule,
  nextSession,
  sessionsOfWeek,
  weekRange,
} from '../../../js/shared/schedule-core.js';
import {
  DEFAULT_CLOSURE_REASON,
  DEFAULT_SNAPSHOT_RANGE_DAYS,
  MONTH_NAMES,
  SESSION_STATUS,
  SESSION_STATUS_LABELS,
  TIMEZONE,
} from '../../../js/shared/constants.js';
import { el, estadoVacio, fmtDiaLargo, fmtFecha, fmtHora, skeleton, vaciar } from '../ui.js';

/* ══════════ Constantes de la vista ══════════ */

/** Cuántas líneas se listan como mucho en las tarjetas de listado. */
const MAX_EN_LISTA = 4;

/** Accesos rápidos: lo que la propietaria hace casi cada semana. */
const ACCESOS = Object.freeze([
  { texto: 'Añadir clase', ruta: '#/horarios', variante: 'primario', pista: 'Crear una clase nueva en el horario semanal' },
  { texto: 'Editar horario', ruta: '#/horarios', variante: 'secundario', pista: 'Cambiar horas, profesoras o plazas' },
  { texto: 'Copiar semana', ruta: '#/calendario', variante: 'secundario', pista: 'Repetir el horario de una semana en otra' },
  { texto: 'Marcar festivo', ruta: '#/calendario', variante: 'secundario', pista: 'Cerrar el centro un día o unos días' },
  { texto: 'Publicar cambios', ruta: '#/publicaciones', variante: 'secundario', pista: 'Llevar a la web lo que has cambiado' },
]);

/* ══════════ Fechas en la zona del centro ══════════ */

let formateadorFecha = null;
let formateadorHora = null;
let formateadorSello = null;

function formatoEnZona(opciones) {
  try {
    return new Intl.DateTimeFormat('es-ES', { timeZone: TIMEZONE, ...opciones });
  } catch {
    // Navegador sin base de zonas horarias: se usa la hora del propio equipo.
    return new Intl.DateTimeFormat('es-ES', opciones);
  }
}

function partesDe(formateador, fecha) {
  const partes = {};
  for (const parte of formateador.formatToParts(fecha)) {
    if (parte.type !== 'literal') partes[parte.type] = parte.value;
  }
  return partes;
}

/** Hoy en el calendario del centro, como ISO `YYYY-MM-DD`. */
function hoyISO() {
  if (!formateadorFecha) {
    formateadorFecha = formatoEnZona({ year: 'numeric', month: '2-digit', day: '2-digit' });
  }
  const p = partesDe(formateadorFecha, new Date());
  return `${p.year}-${p.month}-${p.day}`;
}

/** Hora actual del centro, como `HH:MM`. */
function horaActual() {
  if (!formateadorHora) {
    formateadorHora = formatoEnZona({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  }
  const p = partesDe(formateadorHora, new Date());
  const hora = p.hour === '24' ? '00' : p.hour;
  return `${hora}:${p.minute}`;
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
  const p = partesDe(formateadorSello, fecha);
  const hora = p.hour === '24' ? '00' : p.hour;
  return `${p.day}/${p.month}/${p.year} a las ${hora}:${p.minute}`;
}

/* ══════════ Texto ══════════ */

function plural(cantidad, singular, formaPlural) {
  return `${cantidad} ${cantidad === 1 ? singular : formaPlural}`;
}

function capitalizar(texto) {
  const t = String(texto || '');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function saludo() {
  const hora = Number(horaActual().slice(0, 2));
  if (!Number.isFinite(hora) || hora < 6 || hora >= 21) return 'Buenas noches';
  if (hora < 13) return 'Buenos días';
  return 'Buenas tardes';
}

/** Primer nombre de la usuaria, si el panel lo conoce. */
function nombreCorto(ctx) {
  const completo =
    ctx?.sesion?.nombre ||
    ctx?.usuario?.full_name ||
    ctx?.user?.full_name ||
    ctx?.usuario?.email ||
    '';
  const primero = String(completo).trim().split(/\s+/)[0];
  return primero && !primero.includes('@') ? primero : '';
}

/** «Hoy», «Mañana» o «Jueves, 23 de julio de 2026». */
function cuandoLegible(fechaISO, hoy) {
  if (fechaISO === hoy) return 'Hoy';
  if (fechaISO === addDays(hoy, 1)) return 'Mañana';
  return capitalizar(fmtDiaLargo(fechaISO));
}

/** «del 20 al 26 de julio» · «del 29 de junio al 5 de julio». */
function rangoLegible(desde, hasta) {
  const mesA = Number(desde.slice(5, 7));
  const mesB = Number(hasta.slice(5, 7));
  const diaA = Number(desde.slice(8, 10));
  const diaB = Number(hasta.slice(8, 10));
  if (!MONTH_NAMES[mesA - 1] || !MONTH_NAMES[mesB - 1]) return `del ${fmtFecha(desde)} al ${fmtFecha(hasta)}`;
  if (mesA === mesB) return `del ${diaA} al ${diaB} de ${MONTH_NAMES[mesA - 1]}`;
  return `del ${diaA} de ${MONTH_NAMES[mesA - 1]} al ${diaB} de ${MONTH_NAMES[mesB - 1]}`;
}

/** Plazas de una sesión, dicho en cristiano. */
function plazasLegibles(sesion) {
  const libres = sesion.spotsAvailable;
  const aforo = sesion.capacity;
  if (libres === null || libres === undefined) {
    if (aforo === null || aforo === undefined) return 'Plazas: sin indicar';
    return `Aforo: ${plural(aforo, 'plaza', 'plazas')}`;
  }
  if (libres > 0) {
    const total = aforo === null || aforo === undefined ? '' : ` de ${aforo}`;
    return `Quedan ${plural(libres, 'plaza libre', 'plazas libres')}${total}`;
  }
  if (libres === 0) return 'Completa: no quedan plazas';
  return 'Completa, con lista de espera';
}

/** Cierre normalizado a `{ desde, hasta, motivo }`, o null si la fila no sirve. */
function normalizarCierre(fila) {
  if (!fila || typeof fila !== 'object') return null;
  const desde = String(fila.start_date ?? fila.startDate ?? fila.from ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) return null;
  let hasta = String(fila.end_date ?? fila.endDate ?? fila.to ?? desde).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hasta) || hasta < desde) hasta = desde;
  const motivo = String(fila.reason ?? '').trim() || DEFAULT_CLOSURE_REASON;
  return { desde, hasta, motivo };
}

/** Quién hizo la última publicación, con los datos que haya. */
function autorDe(fila, usuario) {
  if (fila?.published_by_email) {
    if (usuario?.email && fila.published_by_email === usuario.email) return 'tú';
    return fila.published_by_email;
  }
  if (fila?.published_by && usuario && fila.published_by === usuario.id) return 'tú';
  if (fila?.published_by) return 'otra persona del equipo';
  return 'sin identificar';
}

/* ══════════ Estilos de la vista ══════════ */

const ID_ESTILOS = 'estilos-vista-resumen';

/*
 * Solo se usan variables de admin.css (nada de colores a fuego): así el tema
 * oscuro funciona sin retoques. Móvil primero: una columna, tarjetas apiladas.
 */
const CSS = `
.vista-resumen { display: grid; gap: 1rem; }
.res-cabecera { display: grid; gap: .2rem; }
.res-cabecera__titulo { font-family: var(--serif, serif); font-size: clamp(1.5rem, 4vw, 2rem);
  font-weight: 600; line-height: 1.15; color: var(--texto); }
.res-cabecera__intro { font-size: .95rem; color: var(--texto-suave); max-width: 54ch; }
.res-rejilla { display: grid; gap: .85rem; grid-template-columns: 1fr; }
.res-tarjeta { display: grid; gap: .55rem; align-content: start; padding: 1rem;
  border: 1px solid var(--borde); border-radius: var(--radio, 14px);
  background: var(--superficie); box-shadow: var(--sombra); }
.res-tarjeta--atencion { border-color: var(--agua); background: var(--superficie-suave); box-shadow: none; }
.res-tarjeta__titulo { font-size: 1rem; font-weight: 700; line-height: 1.25; color: var(--texto); }
.res-tarjeta__cuerpo { display: grid; gap: .5rem; }
.res-cifra { font-family: var(--serif, serif); font-size: 2.4rem; line-height: 1; color: var(--azul); }
.res-frase { font-size: 1.05rem; font-weight: 700; line-height: 1.3; color: var(--texto); }
.res-texto { font-size: .92rem; color: var(--texto-suave); }
.res-nota { font-size: .82rem; color: var(--texto-tenue); }
.res-datos { display: flex; flex-wrap: wrap; gap: .25rem .9rem; font-size: .88rem; color: var(--texto-suave); }
.res-lista { display: grid; gap: .45rem; }
.res-item { display: grid; gap: .1rem; padding: .5rem .7rem;
  border-radius: var(--radio-chico, 10px); background: var(--superficie-2); }
.res-item__titulo { font-size: .95rem; font-weight: 700; line-height: 1.3; }
.res-item__meta { font-size: .84rem; color: var(--texto-suave); }
.res-error { font-size: .9rem; color: var(--peligro); }
.res-acciones { display: flex; flex-wrap: wrap; gap: .45rem; }
.res-accesos { display: grid; gap: .55rem; grid-template-columns: 1fr; }
.res-acceso { min-height: 56px; width: 100%; font-size: 1rem; border-radius: var(--radio, 14px); }
@media (min-width: 30rem) {
  .res-accesos { grid-template-columns: repeat(auto-fit, minmax(12.5rem, 1fr)); }
}
@media (min-width: 46rem) {
  .res-rejilla { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .res-tarjeta--ancha { grid-column: 1 / -1; }
}
`;

function inyectarEstilos() {
  if (document.getElementById(ID_ESTILOS)) return;
  document.head.appendChild(el('style', { id: ID_ESTILOS, html: CSS }));
}

/* ══════════ Piezas ══════════ */

let contadorTarjetas = 0;

/**
 * Crea una tarjeta con título y un cuerpo que se rellena cuando llegan los datos.
 * @param {{titulo:string, ancha?:boolean, aviso?:boolean}} opciones
 * @returns {{nodo:HTMLElement, cuerpo:HTMLElement, destacar:Function}}
 */
function crearTarjeta({ titulo, ancha = false, aviso = false }) {
  const id = `res-tarjeta-${++contadorTarjetas}`;
  const cuerpo = el('div', {
    class: 'res-tarjeta__cuerpo',
    'aria-busy': 'true',
    'aria-live': aviso ? 'polite' : null,
  });
  const nodo = el(
    'section',
    { class: ['res-tarjeta', ancha ? 'res-tarjeta--ancha' : null], 'aria-labelledby': `${id}-titulo` },
    el('h3', { class: 'res-tarjeta__titulo', id: `${id}-titulo`, text: titulo }),
    cuerpo,
  );
  const destacar = (si) => nodo.classList.toggle('res-tarjeta--atencion', Boolean(si));
  return { nodo, cuerpo, destacar };
}

/** Sustituye el contenido de un cuerpo de tarjeta y quita el estado de carga. */
function poner(cuerpo, ...hijos) {
  vaciar(cuerpo);
  cuerpo.removeAttribute('aria-busy');
  for (const hijo of hijos.flat()) {
    if (hijo === null || hijo === undefined || hijo === false || hijo === '') continue;
    cuerpo.appendChild(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
  return cuerpo;
}

function cargando(cuerpo, filas = 2) {
  vaciar(cuerpo);
  cuerpo.setAttribute('aria-busy', 'true');
  cuerpo.appendChild(skeleton(filas));
  return cuerpo;
}

/** Enlace con aspecto de botón que lleva a otra sección del panel. */
function enlaceBoton(ruta, texto, variante = 'secundario', clase = null) {
  return el('a', { href: ruta, class: ['boton', `boton--${variante}`, clase] }, texto);
}

function botonReintentar(alPulsar) {
  return el(
    'button',
    { type: 'button', class: 'boton boton--secundario boton--pequeno', onClick: alPulsar },
    'Volver a intentarlo',
  );
}

function lineaVacia(texto, accion) {
  return [
    el('p', { class: 'res-texto', text: texto }),
    accion ? el('div', { class: 'res-acciones' }, enlaceBoton(accion.ruta, accion.texto)) : null,
  ];
}

/* ══════════ Vista ══════════ */

/**
 * Monta la portada del panel.
 * @param {HTMLElement} contenedor
 * @param {object} ctx contexto del panel: `{ repo, sesion, usuario, rol, puede, navegar }`
 * @returns {Promise<Function>} función de desmontaje
 */
export async function montar(contenedor, ctx = {}) {
  inyectarEstilos();

  const estado = {
    vivo: true,
    repo: ctx.repo || ctx.repositorio || null,
    usuario: ctx.usuario || ctx.user || ctx.sesion?.usuario || null,
    hoy: hoyISO(),
    hora: horaActual(),
  };

  contenedor.classList.add('vista-resumen');

  /* ---- Lecturas compartidas (una por consulta, aunque la pidan varias tarjetas) ---- */

  const LECTURAS = {
    practices: (repo) => repo.listPractices(),
    teachers: (repo) => repo.listTeachers(),
    classes: (repo) => repo.listClasses(),
    exceptions: (repo) => repo.listExceptions(),
    closures: (repo) => repo.listClosures(),
    events: (repo) => repo.listEvents(),
    publicado: (repo) => repo.currentSnapshot(),
    publicaciones: (repo) => repo.listPublications(),
  };

  const cache = new Map();
  let sesionesPromesa = null;

  function lectura(clave) {
    if (!cache.has(clave)) {
      const promesa = Promise.resolve().then(() => LECTURAS[clave](estado.repo));
      // Cada tarjeta captura sus errores; este `catch` evita que una lectura que
      // todavía nadie escucha dispare el aviso global de promesa sin controlar.
      promesa.catch(() => {});
      cache.set(clave, promesa);
    }
    return cache.get(clave);
  }

  function pedir(claves) {
    return Promise.all(claves.map(lectura));
  }

  function olvidar(claves) {
    for (const clave of claves) cache.delete(clave);
    sesionesPromesa = null;
  }

  /** Sesiones expandidas de los próximos tres meses (contrato §3). */
  function sesiones() {
    if (!sesionesPromesa) {
      sesionesPromesa = pedir(['practices', 'teachers', 'classes', 'exceptions', 'closures']).then(
        ([practices, teachers, classes, exceptions, closures]) =>
          expandSchedule({
            classes,
            exceptions,
            closures,
            practices,
            teachers,
            from: estado.hoy,
            to: addDays(estado.hoy, DEFAULT_SNAPSHOT_RANGE_DAYS),
          }),
      );
      sesionesPromesa.catch(() => {});
    }
    return sesionesPromesa;
  }

  const CLAVES_HORARIO = ['practices', 'teachers', 'classes', 'exceptions', 'closures'];

  /**
   * Envuelve el dibujado de una tarjeta: esqueleto, datos y, si algo falla, un
   * error propio con botón de reintento. Nunca propaga el fallo.
   */
  function tarjetaAsincrona({ titulo, ancha, aviso, filas = 2, claves, dibujar, mensajeError }) {
    const tarjeta = crearTarjeta({ titulo, ancha, aviso });

    async function refrescar() {
      if (!estado.vivo) return;
      cargando(tarjeta.cuerpo, filas);
      try {
        await dibujar(tarjeta);
      } catch (error) {
        if (!estado.vivo) return;
        console.warn('[ananda] Resumen: una tarjeta no ha podido cargarse.', error);
        tarjeta.destacar(false);
        poner(
          tarjeta.cuerpo,
          el('p', { class: 'res-error', role: 'alert', text: mensajeError }),
          el('p', { class: 'res-nota', text: 'El resto de la pantalla sigue funcionando.' }),
          el(
            'div',
            { class: 'res-acciones' },
            botonReintentar(() => {
              olvidar(claves);
              refrescar();
            }),
          ),
        );
      }
    }

    tarjeta.refrescar = refrescar;
    return tarjeta;
  }

  /* ---- Tarjeta: cambios sin publicar ---- */

  const tarjetaCambios = tarjetaAsincrona({
    titulo: '¿Queda algo por publicar?',
    ancha: true,
    aviso: true,
    filas: 3,
    claves: [...CLAVES_HORARIO, 'events', 'publicado'],
    mensajeError: 'No hemos podido comprobar si tienes cambios sin publicar.',
    dibujar: async (tarjeta) => {
      const [practices, teachers, classes, exceptions, closures, events, publicado] = await pedir([
        ...CLAVES_HORARIO,
        'events',
        'publicado',
      ]);
      if (!estado.vivo) return;

      const rango =
        publicado?.range?.from && publicado?.range?.to ? publicado.range : null;

      if (!rango) {
        tarjeta.destacar(true);
        poner(
          tarjeta.cuerpo,
          el('p', { class: 'res-frase', text: 'Todavía no has publicado el horario' }),
          el('p', {
            class: 'res-texto',
            text: 'Lo que preparas aquí no se ve en la web hasta que lo publicas. Cuando lo tengas a tu gusto, publícalo.',
          }),
          el('div', { class: 'res-acciones' }, enlaceBoton('#/publicaciones', 'Publicar por primera vez', 'primario')),
        );
        return;
      }

      // Se compara con el mismo tramo de fechas que ya está publicado: si se
      // comparasen tramos distintos, todo lo nuevo saldría como cambio.
      const previsto = buildSnapshot({
        practices,
        teachers,
        classes,
        exceptions,
        closures,
        events,
        from: rango.from,
        to: rango.to,
      });
      const diferencias = diffAgainstSnapshot(previsto, publicado);
      const nuevas = diferencias.added.length;
      const cambiadas = diferencias.changed.length;
      const quitadas = diferencias.removed.length;
      const total = nuevas + cambiadas + quitadas;

      if (total === 0) {
        tarjeta.destacar(false);
        poner(
          tarjeta.cuerpo,
          el('p', { class: 'res-frase', text: 'Todo está publicado' }),
          el('p', {
            class: 'res-texto',
            text: 'Lo que ves en el panel es exactamente lo que ve quien entra en la web.',
          }),
        );
        return;
      }

      const desglose = [
        nuevas ? plural(nuevas, 'novedad', 'novedades') : null,
        cambiadas ? plural(cambiadas, 'modificación', 'modificaciones') : null,
        quitadas ? plural(quitadas, 'cosa que ya no se hará', 'cosas que ya no se harán') : null,
      ].filter(Boolean);

      const ejemplos = [
        ...diferencias.added.map((item) => ({ prefijo: 'Nuevo', item })),
        ...diferencias.changed.map((item) => ({ prefijo: 'Cambiado', item })),
        ...diferencias.removed.map((item) => ({ prefijo: 'Ya no se hará', item })),
      ];

      const lista = el(
        'ul',
        { class: 'res-lista' },
        ejemplos.slice(0, MAX_EN_LISTA).map(({ prefijo, item }) =>
          el(
            'li',
            { class: 'res-item' },
            el('span', { class: 'res-item__titulo', text: item.label }),
            el('span', { class: 'res-item__meta', text: prefijo }),
          ),
        ),
      );

      tarjeta.destacar(true);
      poner(
        tarjeta.cuerpo,
        el('p', {
          class: 'res-frase',
          text: `Tienes ${plural(total, 'cambio sin publicar', 'cambios sin publicar')}`,
        }),
        el('p', { class: 'res-texto', text: `${capitalizar(desglose.join(' · '))}.` }),
        lista,
        ejemplos.length > MAX_EN_LISTA
          ? el('p', { class: 'res-nota', text: `Y ${ejemplos.length - MAX_EN_LISTA} más.` })
          : null,
        el('p', {
          class: 'res-texto',
          text: 'Hasta que publiques, la web sigue mostrando el horario anterior.',
        }),
        el('div', { class: 'res-acciones' }, enlaceBoton('#/publicaciones', 'Revisar y publicar', 'primario')),
      );
    },
  });

  /* ---- Tarjeta: próxima clase ---- */

  const tarjetaProxima = tarjetaAsincrona({
    titulo: 'La próxima clase',
    filas: 3,
    claves: CLAVES_HORARIO,
    mensajeError: 'No hemos podido saber cuál es la próxima clase.',
    dibujar: async (tarjeta) => {
      const lista = await sesiones();
      if (!estado.vivo) return;

      const proxima = nextSession(lista, `${estado.hoy}T${estado.hora}`);
      if (!proxima) {
        poner(
          tarjeta.cuerpo,
          lineaVacia(
            'No hay ninguna clase programada en los próximos meses. Cuando añadas una, aparecerá aquí.',
            { ruta: '#/horarios', texto: 'Añadir una clase' },
          ),
        );
        return;
      }

      const avisoEstado =
        proxima.status && proxima.status !== SESSION_STATUS.SCHEDULED
          ? SESSION_STATUS_LABELS[proxima.status] || null
          : null;

      poner(
        tarjeta.cuerpo,
        el('p', {
          class: 'res-frase',
          text: `${cuandoLegible(proxima.date, estado.hoy)} a las ${fmtHora(proxima.startTime)}`,
        }),
        el('p', { class: 'res-texto', text: proxima.title }),
        el(
          'ul',
          { class: 'res-datos' },
          proxima.teacher ? el('li', { text: `Con ${proxima.teacher}` }) : null,
          proxima.location ? el('li', { text: proxima.location }) : null,
          proxima.durationMin ? el('li', { text: `${proxima.durationMin} min` }) : null,
          el('li', { text: plazasLegibles(proxima) }),
        ),
        avisoEstado ? el('p', { class: 'res-nota', text: avisoEstado }) : null,
      );
    },
  });

  /* ---- Tarjeta: clases de esta semana ---- */

  const tarjetaSemana = tarjetaAsincrona({
    titulo: 'Esta semana',
    filas: 2,
    claves: CLAVES_HORARIO,
    mensajeError: 'No hemos podido contar las clases de esta semana.',
    dibujar: async (tarjeta) => {
      const lista = await sesiones();
      if (!estado.vivo) return;

      const semana = weekRange(estado.hoy);
      const deLaSemana = sessionsOfWeek(lista, estado.hoy);
      const enPie = deLaSemana.filter((s) => s.status !== SESSION_STATUS.CANCELLED);
      const canceladas = deLaSemana.length - enPie.length;
      const porDelante = enPie.filter(
        (s) => s.date > estado.hoy || (s.date === estado.hoy && (s.startTime || '00:00') >= estado.hora),
      ).length;

      if (enPie.length === 0) {
        poner(
          tarjeta.cuerpo,
          lineaVacia(
            canceladas > 0
              ? 'Esta semana no queda ninguna clase en pie: están todas canceladas.'
              : 'Esta semana no hay ninguna clase en el horario.',
            { ruta: '#/horarios', texto: 'Ver el horario' },
          ),
        );
        return;
      }

      poner(
        tarjeta.cuerpo,
        el('p', { class: 'res-cifra', text: String(enPie.length) }),
        el('p', {
          class: 'res-frase',
          text: `${enPie.length === 1 ? 'clase' : 'clases'} ${semana ? rangoLegible(semana.from, semana.to) : 'esta semana'}`,
        }),
        el('p', {
          class: 'res-texto',
          text:
            porDelante === 0
              ? 'Ya han pasado todas las de esta semana.'
              : `Quedan ${plural(porDelante, 'clase', 'clases')} por delante.`,
        }),
        canceladas > 0
          ? el('p', { class: 'res-nota', text: `${plural(canceladas, 'clase cancelada', 'clases canceladas')}.` })
          : null,
      );
    },
  });

  /* ---- Tarjeta: accesos rápidos ---- */

  const tarjetaAccesos = crearTarjeta({ titulo: 'Qué quieres hacer', ancha: true });
  const soloLectura = typeof ctx.puede === 'function' ? !ctx.puede('editar') : false;
  poner(
    tarjetaAccesos.cuerpo,
    el(
      'div',
      { class: 'res-accesos' },
      ACCESOS.map((acceso) => {
        const enlace = enlaceBoton(acceso.ruta, acceso.texto, acceso.variante, 'res-acceso');
        enlace.setAttribute('title', acceso.pista);
        return enlace;
      }),
    ),
    soloLectura
      ? el('p', {
          class: 'res-nota',
          text: 'Tu cuenta es de solo lectura: puedes consultarlo todo, pero los cambios los hace otra persona del equipo.',
        })
      : null,
  );

  /* ---- Tarjeta: clases canceladas próximamente ---- */

  const tarjetaCanceladas = tarjetaAsincrona({
    titulo: 'Clases canceladas próximamente',
    filas: 3,
    claves: CLAVES_HORARIO,
    mensajeError: 'No hemos podido ver qué clases están canceladas.',
    dibujar: async (tarjeta) => {
      const lista = await sesiones();
      if (!estado.vivo) return;

      const canceladas = lista.filter(
        (s) => s.status === SESSION_STATUS.CANCELLED && s.date >= estado.hoy,
      );

      if (canceladas.length === 0) {
        poner(
          tarjeta.cuerpo,
          el('p', { class: 'res-texto', text: 'Ninguna: todas las clases siguen su ritmo habitual.' }),
        );
        return;
      }

      poner(
        tarjeta.cuerpo,
        el(
          'ul',
          { class: 'res-lista' },
          canceladas.slice(0, MAX_EN_LISTA).map((sesion) =>
            el(
              'li',
              { class: 'res-item' },
              el('span', {
                class: 'res-item__titulo',
                text: `${sesion.title} · ${fmtHora(sesion.startTime)}`,
              }),
              el('span', {
                class: 'res-item__meta',
                text: `${cuandoLegible(sesion.date, estado.hoy)} · ${sesion.reason || 'sin motivo apuntado'}`,
              }),
            ),
          ),
        ),
        canceladas.length > MAX_EN_LISTA
          ? el('p', {
              class: 'res-nota',
              text: `Y ${plural(canceladas.length - MAX_EN_LISTA, 'clase cancelada más', 'clases canceladas más')}.`,
            })
          : null,
      );
    },
  });

  /* ---- Tarjeta: festivos y cierres ---- */

  const tarjetaCierres = tarjetaAsincrona({
    titulo: 'Festivos y días cerrados',
    filas: 3,
    claves: ['closures'],
    mensajeError: 'No hemos podido cargar los festivos ni los cierres.',
    dibujar: async (tarjeta) => {
      const [filas] = await pedir(['closures']);
      if (!estado.vivo) return;

      const cierres = (Array.isArray(filas) ? filas : [])
        .map(normalizarCierre)
        .filter((cierre) => cierre && cierre.hasta >= estado.hoy)
        .sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : 0));

      if (cierres.length === 0) {
        poner(
          tarjeta.cuerpo,
          lineaVacia('No tienes ningún festivo ni cierre apuntado de aquí en adelante.', {
            ruta: '#/calendario',
            texto: 'Marcar un festivo',
          }),
        );
        return;
      }

      poner(
        tarjeta.cuerpo,
        el(
          'ul',
          { class: 'res-lista' },
          cierres.slice(0, MAX_EN_LISTA).map((cierre) =>
            el(
              'li',
              { class: 'res-item' },
              el('span', {
                class: 'res-item__titulo',
                text:
                  cierre.desde === cierre.hasta
                    ? capitalizar(fmtDiaLargo(cierre.desde))
                    : `Del ${fmtFecha(cierre.desde)} al ${fmtFecha(cierre.hasta)}`,
              }),
              el('span', { class: 'res-item__meta', text: cierre.motivo }),
            ),
          ),
        ),
        cierres.length > MAX_EN_LISTA
          ? el('p', { class: 'res-nota', text: `Y ${cierres.length - MAX_EN_LISTA} más.` })
          : null,
        el('p', {
          class: 'res-nota',
          text: 'Las clases de esos días salen canceladas en la web, con el motivo que hayas escrito.',
        }),
      );
    },
  });

  /* ---- Tarjeta: última publicación ---- */

  const tarjetaPublicacion = tarjetaAsincrona({
    titulo: 'Última vez que publicaste',
    filas: 2,
    claves: ['publicaciones'],
    mensajeError: 'No hemos podido consultar cuándo se publicó por última vez.',
    dibujar: async (tarjeta) => {
      const [filas] = await pedir(['publicaciones']);
      if (!estado.vivo) return;

      const lista = Array.isArray(filas) ? filas : [];
      if (lista.length === 0) {
        poner(
          tarjeta.cuerpo,
          lineaVacia('Todavía no se ha publicado nunca. La web sigue sin horario propio.', {
            ruta: '#/publicaciones',
            texto: 'Ir a publicaciones',
          }),
        );
        return;
      }

      const ordenadas = [...lista].sort((a, b) => Number(b?.version || 0) - Number(a?.version || 0));
      const ultima = ordenadas.find((fila) => fila?.is_current) || ordenadas[0];

      if (!estado.usuario && typeof estado.repo.currentUser === 'function') {
        estado.usuario = await estado.repo.currentUser().catch(() => null);
        if (!estado.vivo) return;
      }

      poner(
        tarjeta.cuerpo,
        el('p', { class: 'res-frase', text: fmtSello(ultima?.published_at) }),
        el('p', { class: 'res-texto', text: `Lo publicó: ${autorDe(ultima, estado.usuario)}.` }),
        ultima?.note ? el('p', { class: 'res-texto', text: `Nota: ${ultima.note}` }) : null,
        el('p', { class: 'res-nota', text: `Es la versión ${ultima?.version ?? '?'} del horario.` }),
        el('div', { class: 'res-acciones' }, enlaceBoton('#/publicaciones', 'Ver el historial')),
      );
    },
  });

  /* ---- Montaje ---- */

  const cabecera = el(
    'header',
    { class: 'res-cabecera' },
    el('h1', { class: 'res-cabecera__titulo titulo-vista', text: 'Resumen' }),
    el('p', {
      class: 'res-cabecera__intro',
      text: `${saludo()}${nombreCorto(ctx) ? `, ${nombreCorto(ctx)}` : ''}. Aquí ves de un vistazo lo que viene, lo que está cancelado y lo que te queda por publicar.`,
    }),
  );

  const tarjetas = [
    tarjetaCambios,
    tarjetaProxima,
    tarjetaSemana,
    tarjetaAccesos,
    tarjetaCanceladas,
    tarjetaCierres,
    tarjetaPublicacion,
  ];

  const rejilla = el('div', { class: 'res-rejilla' }, tarjetas.map((t) => t.nodo));

  vaciar(contenedor);
  contenedor.appendChild(cabecera);
  contenedor.appendChild(rejilla);

  // El repositorio se resuelve una sola vez; hasta entonces las tarjetas
  // enseñan su esqueleto.
  if (!estado.repo) {
    try {
      estado.repo = await getRepository();
    } catch (error) {
      if (!estado.vivo) return () => {};
      vaciar(contenedor).appendChild(
        estadoVacio({
          titulo: 'No hemos podido abrir tus datos',
          mensaje:
            'Comprueba tu conexión y vuelve a intentarlo. Si sigue fallando, recarga la página. ' +
            `Detalle técnico: ${error?.message || 'sin detalle'}.`,
          accion: { texto: 'Recargar', onClick: () => window.location.reload() },
        }),
      );
      return function desmontar() {
        estado.vivo = false;
        contenedor.classList.remove('vista-resumen');
      };
    }
  }
  if (!estado.vivo) return () => {};

  // Cada tarjeta se pinta por su cuenta: la que falle no arrastra a las demás.
  for (const tarjeta of tarjetas) {
    if (typeof tarjeta.refrescar === 'function') tarjeta.refrescar();
  }

  return function desmontar() {
    estado.vivo = false;
    contenedor.classList.remove('vista-resumen');
  };
}

export default montar;
