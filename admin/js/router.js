/**
 * Ananda Yoga · Panel · Router por hash
 * --------------------------------------
 * Navegación con `#/ruta`: funciona en GitHub Pages sin reescrituras de servidor
 * y sobrevive a una recarga con F5 en cualquier sección.
 *
 * Cada vista es un módulo cargado bajo demanda que exporta
 *
 *     export async function montar(contenedor, ctx) → Function|void
 *
 * donde el valor devuelto, si es una función, se llama al salir de la ruta.
 * El contexto es `{ repo, sesion, usuario, rol, puede, navegar, ruta }`.
 *
 * Guardia: sin sesión no se monta ninguna vista; todo lleva a `#/acceso`.
 * Al cambiar de ruta se marca el enlace activo, se actualiza el `<title>` y se
 * mueve el foco al encabezado de la vista (accesibilidad).
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { el, estadoVacio, skeleton, toast, vaciar } from './ui.js';

/* ══════════ Constantes ══════════ */

export const RUTA_ACCESO = '#/acceso';
export const RUTA_INICIO = '#/resumen';

const TITULO_BASE = 'Panel · Ananda Yoga';

/* ══════════ Estado del router ══════════ */

/** @type {Map<string, {ruta:string, cargador:Function, titulo:string, permiso:string|null, publica:boolean}>} */
const rutas = new Map();

const estado = {
  /** @type {object|null} */
  contexto: null,
  /** @type {HTMLElement|null} */
  contenedor: null,
  /** @type {Function|null} */
  desmontar: null,
  /** @type {string|null} */
  actual: null,
  serie: 0,
  escuchando: false,
  primera: true,
};

/* ══════════ Rutas ══════════ */

/**
 * Normaliza un hash: `resumen`, `/resumen`, `#/resumen/`, `#/resumen?x=1`
 * acaban todos en `#/resumen`.
 * @param {string} hash
 * @returns {string}
 */
export function normalizarRuta(hash) {
  let texto = String(hash ?? '').trim();
  if (!texto || texto === '#') return '';
  if (!texto.startsWith('#')) texto = texto.startsWith('/') ? `#${texto}` : `#/${texto}`;
  texto = texto.replace(/[?&].*$/, '');
  while (texto.length > 2 && texto.endsWith('/')) texto = texto.slice(0, -1);
  return texto === '#' || texto === '#/' ? '' : texto;
}

/**
 * Registra una ruta.
 *
 *   registrar('#/eventos', () => import('./views/events.js'), { titulo: 'Eventos' })
 *
 * @param {string} ruta
 * @param {() => Promise<object>|object} cargador módulo (o función `montar`)
 * @param {{titulo?:string, permiso?:string, publica?:boolean}} [opciones]
 * @returns {string} la ruta normalizada
 */
export function registrar(ruta, cargador, opciones = {}) {
  const clave = normalizarRuta(ruta);
  if (!clave) throw new Error('No se puede registrar una ruta vacía.');
  if (typeof cargador !== 'function') throw new Error(`La ruta «${clave}» necesita una función que cargue la vista.`);

  rutas.set(clave, {
    ruta: clave,
    cargador,
    titulo: opciones.titulo || '',
    permiso: opciones.permiso || null,
    publica: Boolean(opciones.publica),
  });
  return clave;
}

/** Rutas registradas, en el orden en que se registraron. */
export function rutasRegistradas() {
  return [...rutas.values()].map(({ ruta, titulo, permiso, publica }) => ({ ruta, titulo, permiso, publica }));
}

/** Ruta que se está mostrando ahora mismo. */
export function rutaActual() {
  return estado.actual;
}

/* ══════════ Navegación ══════════ */

/**
 * Va a una ruta. Si ya se está en ella, la vuelve a montar.
 * @param {string} hash
 * @param {{reemplazar?: boolean}} [opciones] `reemplazar` no añade entrada al historial
 * @returns {string} la ruta de destino
 */
export function navegar(hash, opciones = {}) {
  const destino = normalizarRuta(hash) || RUTA_INICIO;
  const enLaBarra = normalizarRuta(window.location.hash);

  if (enLaBarra === destino) {
    render(destino);
    return destino;
  }

  if (opciones.reemplazar && window.history && typeof window.history.replaceState === 'function') {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${destino}`);
    render(destino);
  } else {
    window.location.hash = destino; // dispara `hashchange` → render()
  }
  return destino;
}

/**
 * Arranca el router y pinta la ruta que pida la barra de direcciones.
 * @param {object} ctx `{ contenedor, repo, sesion, usuario, rol, puede }`
 * @returns {Promise<void>}
 */
export async function iniciar(ctx = {}) {
  const { contenedor, ...resto } = ctx;
  estado.contexto = { ...resto };
  if (contenedor) estado.contenedor = contenedor;
  if (!estado.contenedor) throw new Error('El router necesita un contenedor donde pintar las vistas.');

  if (!estado.escuchando) {
    window.addEventListener('hashchange', alCambiarElHash);
    estado.escuchando = true;
  }
  return render(normalizarRuta(window.location.hash));
}

/**
 * Actualiza el contexto que reciben las vistas (por ejemplo al cambiar la sesión).
 * @param {object} parcial
 * @param {{repintar?: boolean}} [opciones]
 */
export function actualizarContexto(parcial = {}, opciones = {}) {
  estado.contexto = { ...(estado.contexto || {}), ...parcial };
  if (opciones.repintar && estado.actual) render(estado.actual);
}

/** Vuelve a montar la ruta actual. */
export function refrescar() {
  return render(estado.actual || normalizarRuta(window.location.hash));
}

function alCambiarElHash() {
  render(normalizarRuta(window.location.hash));
}

/* ══════════ Resolución y guardia ══════════ */

/**
 * Decide qué ruta toca de verdad: guardia de sesión, ruta por defecto y
 * secciones desconocidas.
 * @returns {{destino: string, aviso: string|null}}
 */
function resolver(hashPedido) {
  const pedido = normalizarRuta(hashPedido);
  const haySesion = Boolean(estado.contexto?.sesion);

  // GUARDIA: sin sesión solo se montan las rutas marcadas como públicas
  // (en la práctica, la pantalla de acceso). Todo lo demás lleva a #/acceso.
  if (!haySesion) {
    const publica = pedido && rutas.get(pedido)?.publica ? pedido : RUTA_ACCESO;
    return { destino: publica, aviso: null };
  }

  if (!pedido) return { destino: RUTA_INICIO, aviso: null };
  if (pedido === RUTA_ACCESO) return { destino: RUTA_INICIO, aviso: null };

  const entrada = rutas.get(pedido);
  if (!entrada) return { destino: RUTA_INICIO, aviso: 'Esa sección no existe. Te llevo al resumen.' };

  if (entrada.permiso && typeof estado.contexto?.puede === 'function' && !estado.contexto.puede(entrada.permiso)) {
    return { destino: RUTA_INICIO, aviso: 'Tu cuenta no tiene permiso para abrir esa sección.' };
  }
  return { destino: pedido, aviso: null };
}

/* ══════════ Pintado ══════════ */

async function render(hashPedido) {
  if (!estado.contexto || !estado.contenedor) return;

  const { destino, aviso } = resolver(hashPedido);

  // La barra de direcciones debe reflejar lo que se está viendo.
  if (normalizarRuta(window.location.hash) !== destino) {
    if (window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${destino}`);
    } else {
      window.location.hash = destino;
    }
  }
  if (aviso) toast(aviso, 'info');

  const entrada = rutas.get(destino);
  const contenedor = estado.contenedor;
  const token = ++estado.serie;

  desmontarVista();
  marcarNavegacion(destino);
  ponerTitulo(entrada?.titulo);
  estado.actual = destino;

  if (!entrada) {
    contenedor.removeAttribute('aria-busy');
    vaciar(contenedor).appendChild(
      estadoVacio({
        titulo: 'Sección no disponible',
        mensaje: 'Esta parte del panel todavía no está montada.',
      }),
    );
    return;
  }

  contenedor.setAttribute('aria-busy', 'true');
  vaciar(contenedor).appendChild(skeleton(5));

  let modulo;
  try {
    modulo = await entrada.cargador();
  } catch (error) {
    if (token !== estado.serie) return;
    mostrarFallo(contenedor, destino, error, 'No se ha podido cargar esta sección.');
    return;
  }
  if (token !== estado.serie) return;

  const montar = elegirMontaje(modulo);
  if (typeof montar !== 'function') {
    mostrarFallo(
      contenedor,
      destino,
      new Error('El módulo de la vista no exporta «montar».'),
      'Esta sección no se ha podido abrir.',
    );
    return;
  }

  try {
    contenedor.removeAttribute('aria-busy');
    vaciar(contenedor);
    const resultado = await montar(contenedor, contextoDeVista(destino));
    if (token !== estado.serie) {
      // Se ha navegado mientras se montaba: se limpia lo recién montado.
      if (typeof resultado === 'function') {
        try {
          resultado();
        } catch {
          /* la limpieza no debe propagar errores */
        }
      }
      return;
    }
    estado.desmontar = typeof resultado === 'function' ? resultado : null;
  } catch (error) {
    if (token !== estado.serie) return;
    mostrarFallo(contenedor, destino, error, 'Esta sección ha fallado al abrirse.');
    return;
  }

  enfocarEncabezado(contenedor);
}

function elegirMontaje(modulo) {
  if (typeof modulo === 'function') return modulo;
  if (!modulo || typeof modulo !== 'object') return null;
  if (typeof modulo.montar === 'function') return modulo.montar;
  if (typeof modulo.render === 'function') return modulo.render;
  if (typeof modulo.default === 'function') return modulo.default;
  if (modulo.default && typeof modulo.default.montar === 'function') return modulo.default.montar;
  return null;
}

function contextoDeVista(ruta) {
  const base = estado.contexto || {};
  return { ...base, ruta, navegar };
}

function desmontarVista() {
  if (typeof estado.desmontar !== 'function') {
    estado.desmontar = null;
    return;
  }
  try {
    estado.desmontar();
  } catch (error) {
    console.warn('[ananda] Una vista ha fallado al desmontarse.', error);
  }
  estado.desmontar = null;
}

function mostrarFallo(contenedor, destino, error, encabezado) {
  console.error('[ananda] Fallo al abrir la ruta', destino, error);
  contenedor.removeAttribute('aria-busy');
  vaciar(contenedor).appendChild(
    estadoVacio({
      titulo: encabezado,
      mensaje:
        'Comprueba tu conexión y vuelve a intentarlo. Si sigue fallando, recarga la página. ' +
        `Detalle técnico: ${error?.message || 'sin detalle'}.`,
      accion: { texto: 'Reintentar', onClick: () => render(destino) },
    }),
  );
  toast(encabezado, 'error');
  enfocarEncabezado(contenedor);
}

/* ══════════ Accesibilidad y adornos ══════════ */

/** Marca el enlace de navegación que corresponde a la ruta activa. */
function marcarNavegacion(destino) {
  const enlaces = document.querySelectorAll('a[href^="#/"], a[href^="/#/"]');
  for (const enlace of enlaces) {
    const suya = normalizarRuta(enlace.getAttribute('href') || '');
    const activo = suya === destino;
    enlace.classList.toggle('activo', activo);
    enlace.classList.toggle('nav__enlace--activo', activo);
    if (activo) enlace.setAttribute('aria-current', 'page');
    else enlace.removeAttribute('aria-current');
  }
}

function ponerTitulo(titulo) {
  document.title = titulo ? `${titulo} · ${TITULO_BASE}` : TITULO_BASE;
}

/**
 * Lleva el foco al encabezado de la vista recién montada, para que un lector de
 * pantalla anuncie dónde está. En la primera carga no se toca el foco.
 */
function enfocarEncabezado(contenedor) {
  if (estado.primera) {
    estado.primera = false;
    return;
  }
  // Si la vista ya ha puesto el foco donde quiere (un campo, por ejemplo), se respeta.
  const enfocado = document.activeElement;
  if (enfocado && enfocado !== contenedor && contenedor.contains(enfocado)) return;

  const objetivo =
    contenedor.querySelector('[data-encabezado], h1, h2, .estado-vacio__titulo') || contenedor;
  if (!objetivo.hasAttribute('tabindex')) objetivo.setAttribute('tabindex', '-1');
  try {
    objetivo.focus({ preventScroll: true });
  } catch {
    objetivo.focus();
  }
  try {
    window.scrollTo({ top: 0, behavior: 'auto' });
  } catch {
    window.scrollTo(0, 0);
  }
}

/* ══════════ Utilidad para el menú ══════════ */

/**
 * Crea un enlace de navegación coherente con el router (útil si el menú se
 * construye desde JavaScript en vez de venir en el HTML).
 * @param {string} ruta
 * @param {string} texto
 * @param {string} [clase]
 * @returns {HTMLAnchorElement}
 */
export function enlace(ruta, texto, clase = 'nav__enlace') {
  const destino = normalizarRuta(ruta);
  return el('a', { href: destino, class: clase, text: texto });
}

export default { registrar, navegar, iniciar, rutaActual, actualizarContexto, refrescar };
