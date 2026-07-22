/**
 * Ananda Yoga · Panel · Componentes de interfaz
 * ----------------------------------------------
 * Piezas comunes que usan todas las vistas: avisos flotantes, modal, confirmación,
 * esqueletos de carga, estado vacío, formateo de fechas y un creador de DOM mínimo.
 *
 * Sin dependencias externas. Compatible con Safari iOS 15 (no se usa <dialog>,
 * que solo llegó en 15.4: el modal se monta a mano con trampa de foco).
 */

import { WEEKDAY_NAMES, MONTH_NAMES } from '../../js/shared/constants.js';

/* ══════════ Creación de DOM ══════════ */

/**
 * Crea un elemento.
 *
 *   el('p', { class: 'nota' }, 'Texto')
 *   el('button', { class: 'boton', onClick: fn, type: 'button' }, 'Guardar')
 *
 * Propiedades reconocidas: `class`/`className` (cadena o array), `text`, `html`
 * (solo para marcado propio, nunca para datos del usuario), `style` y `dataset`
 * como objetos, `onClick`/`onInput`/… como escuchadores. El resto se aplican como
 * atributos; `true` pone el atributo vacío y `null`/`false` lo omite.
 *
 * Los hijos pueden ser nodos, cadenas, arrays o valores vacíos (se ignoran).
 *
 * @param {string} tag
 * @param {object|string|Node|null} [props]
 * @param {...(Node|string|number|Array|null|undefined|false)} hijos
 * @returns {HTMLElement}
 */
export function el(tag, props, ...hijos) {
  const nodo = document.createElement(tag);
  const esPropiedades =
    props && typeof props === 'object' && !(props instanceof Node) && !Array.isArray(props);

  if (esPropiedades) aplicarPropiedades(nodo, props);
  else if (props !== undefined && props !== null && props !== false) hijos.unshift(props);

  añadirHijos(nodo, hijos);
  return nodo;
}

function aplicarPropiedades(nodo, props) {
  for (const [clave, valor] of Object.entries(props)) {
    if (valor === null || valor === undefined || valor === false) continue;

    if (clave === 'class' || clave === 'className') {
      nodo.className = Array.isArray(valor) ? valor.filter(Boolean).join(' ') : String(valor);
    } else if (clave === 'text' || clave === 'texto') {
      nodo.textContent = String(valor);
    } else if (clave === 'html') {
      nodo.innerHTML = String(valor);
    } else if (clave === 'style' && typeof valor === 'object') {
      Object.assign(nodo.style, valor);
    } else if (clave === 'dataset' && typeof valor === 'object') {
      Object.assign(nodo.dataset, valor);
    } else if (clave.startsWith('on') && typeof valor === 'function') {
      nodo.addEventListener(clave.slice(2).toLowerCase(), valor);
    } else if (clave === 'value' && 'value' in nodo) {
      nodo.value = String(valor);
    } else if (valor === true) {
      nodo.setAttribute(clave, '');
    } else {
      nodo.setAttribute(clave, String(valor));
    }
  }
}

function añadirHijos(nodo, hijos) {
  for (const hijo of hijos) {
    if (hijo === null || hijo === undefined || hijo === false || hijo === '') continue;
    if (Array.isArray(hijo)) añadirHijos(nodo, hijo);
    else if (hijo instanceof Node) nodo.appendChild(hijo);
    else nodo.appendChild(document.createTextNode(String(hijo)));
  }
}

/** Deja un contenedor sin hijos. */
export function vaciar(nodo) {
  if (!nodo) return nodo;
  while (nodo.firstChild) nodo.removeChild(nodo.firstChild);
  return nodo;
}

/* ══════════ Avisos flotantes ══════════ */

const DURACION_TOAST = { ok: 3800, info: 4200, error: 6500 };
const MAX_TOASTS = 4;

function contenedorToasts() {
  let zona = document.getElementById('toasts');
  if (!zona) {
    zona = el('div', { id: 'toasts', class: 'toasts', 'aria-live': 'polite', 'aria-atomic': 'false' });
    document.body.appendChild(zona);
  }
  return zona;
}

/**
 * Muestra un aviso flotante.
 * @param {string} mensaje
 * @param {'ok'|'error'|'info'} [tipo='info']
 * @returns {HTMLElement}
 */
export function toast(mensaje, tipo = 'info') {
  const clase = ['ok', 'error', 'info'].includes(tipo) ? tipo : 'info';
  const zona = contenedorToasts();

  const aviso = el(
    'div',
    { class: `toast toast--${clase}`, role: clase === 'error' ? 'alert' : 'status' },
    el('span', { class: 'toast__texto', text: String(mensaje ?? '') }),
    el(
      'button',
      {
        type: 'button',
        class: 'toast__cerrar',
        'aria-label': 'Cerrar aviso',
        onClick: () => quitar(),
      },
      '×',
    ),
  );

  let temporizador = null;
  function quitar() {
    if (temporizador) clearTimeout(temporizador);
    aviso.remove();
  }

  zona.appendChild(aviso);
  while (zona.children.length > MAX_TOASTS) zona.firstElementChild.remove();

  temporizador = setTimeout(quitar, DURACION_TOAST[clase]);
  return aviso;
}

/* ══════════ Modal ══════════ */

let modalAbierto = null;

const FOCALIZABLES =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Abre un modal. Solo puede haber uno: abrir otro cierra el anterior.
 *
 * @param {object} opciones
 * @param {string} opciones.titulo
 * @param {HTMLElement|string} [opciones.contenido] Las cadenas se insertan como texto.
 * @param {Array<{texto:string, variante?:'primario'|'secundario'|'peligro', onClick?:Function, cerrar?:boolean, autoFoco?:boolean}>} [opciones.acciones]
 * @param {Function} [opciones.alCerrar] Se llama siempre que el modal se cierra.
 * @returns {HTMLElement} el elemento del modal
 */
export function abrirModal({ titulo, contenido, acciones = [], alCerrar } = {}) {
  cerrarModal();

  const focoPrevio = document.activeElement;
  const idTitulo = `modal-titulo-${Math.random().toString(36).slice(2, 8)}`;

  const cuerpo = el('div', { class: 'modal__cuerpo' });
  if (contenido instanceof Node) {
    cuerpo.appendChild(contenido);
  } else if (typeof contenido === 'string' && contenido.trim()) {
    for (const parrafo of contenido.split('\n')) {
      if (parrafo.trim()) cuerpo.appendChild(el('p', { text: parrafo }));
    }
  }

  const pie = el('div', { class: 'modal__acciones' });
  for (const accion of acciones) {
    const variante = accion.variante || 'secundario';
    const boton = el(
      'button',
      {
        type: 'button',
        class: `boton boton--${variante}`,
        onClick: () => {
          const resultado = accion.onClick ? accion.onClick() : undefined;
          if (accion.cerrar !== false) cerrarModal();
          return resultado;
        },
      },
      accion.texto,
    );
    if (accion.autoFoco) boton.dataset.autofoco = 'si';
    pie.appendChild(boton);
  }

  const ventana = el(
    'div',
    { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': idTitulo, tabindex: '-1' },
    el(
      'div',
      { class: 'modal__cabecera' },
      el('h2', { class: 'modal__titulo', id: idTitulo, text: titulo || 'Aviso' }),
      el(
        'button',
        { type: 'button', class: 'modal__cerrar', 'aria-label': 'Cerrar', onClick: () => cerrarModal() },
        '×',
      ),
    ),
    cuerpo,
    acciones.length ? pie : null,
  );

  const fondo = el('div', { class: 'modal-fondo', onClick: (ev) => { if (ev.target === fondo) cerrarModal(); } }, ventana);

  function alPulsarTecla(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      cerrarModal();
      return;
    }
    if (ev.key !== 'Tab') return;
    // Trampa de foco: el tabulador no debe salir del modal.
    const focos = [...ventana.querySelectorAll(FOCALIZABLES)].filter((n) => n.offsetParent !== null);
    if (!focos.length) {
      ev.preventDefault();
      ventana.focus();
      return;
    }
    const primero = focos[0];
    const ultimo = focos[focos.length - 1];
    if (ev.shiftKey && document.activeElement === primero) {
      ev.preventDefault();
      ultimo.focus();
    } else if (!ev.shiftKey && document.activeElement === ultimo) {
      ev.preventDefault();
      primero.focus();
    }
  }

  document.addEventListener('keydown', alPulsarTecla, true);
  document.body.appendChild(fondo);
  document.body.classList.add('sin-scroll');

  const inicial =
    ventana.querySelector('[data-autofoco="si"]') ||
    ventana.querySelector('input, select, textarea') ||
    ventana.querySelector(FOCALIZABLES) ||
    ventana;
  inicial.focus();

  modalAbierto = { fondo, alPulsarTecla, focoPrevio, alCerrar };
  return ventana;
}

/** Cierra el modal abierto, si lo hay, y devuelve el foco a donde estaba. */
export function cerrarModal() {
  if (!modalAbierto) return;
  const { fondo, alPulsarTecla, focoPrevio, alCerrar } = modalAbierto;
  modalAbierto = null;

  document.removeEventListener('keydown', alPulsarTecla, true);
  fondo.remove();
  document.body.classList.remove('sin-scroll');

  if (focoPrevio && typeof focoPrevio.focus === 'function' && document.contains(focoPrevio)) {
    focoPrevio.focus();
  }
  if (typeof alCerrar === 'function') alCerrar();
}

/**
 * Pide confirmación. Cerrar con Escape, con la × o con el fondo equivale a «no».
 *
 * @param {{titulo?:string, mensaje?:string, textoOk?:string, textoCancelar?:string, peligro?:boolean}} opciones
 * @returns {Promise<boolean>}
 */
export function confirmar({ titulo, mensaje, textoOk, textoCancelar, peligro = false } = {}) {
  return new Promise((resolver) => {
    let respondido = false;
    const responder = (valor) => {
      if (respondido) return;
      respondido = true;
      resolver(valor);
    };

    abrirModal({
      titulo: titulo || '¿Confirmas?',
      contenido: mensaje || '',
      alCerrar: () => responder(false),
      acciones: [
        { texto: textoCancelar || 'Cancelar', variante: 'secundario', onClick: () => responder(false) },
        {
          texto: textoOk || 'Aceptar',
          variante: peligro ? 'peligro' : 'primario',
          autoFoco: true,
          onClick: () => responder(true),
        },
      ],
    });
  });
}

/* ══════════ Cargas y vacíos ══════════ */

/**
 * Bloque de carga. Es decorativo: se oculta a los lectores de pantalla y el
 * contenedor real debe llevar `aria-busy="true"` mientras se muestra.
 * @param {number} [filas=3]
 * @returns {HTMLElement}
 */
export function skeleton(filas = 3) {
  const total = Number.isFinite(filas) && filas > 0 ? Math.min(Math.round(filas), 20) : 3;
  const bloque = el('div', { class: 'skeleton', 'aria-hidden': 'true' });
  for (let i = 0; i < total; i++) bloque.appendChild(el('div', { class: 'skeleton__linea' }));
  return bloque;
}

/**
 * Estado vacío con título, explicación y acción opcional.
 * @param {{titulo?:string, mensaje?:string, accion?:{texto:string, onClick:Function}|HTMLElement}} opciones
 * @returns {HTMLElement}
 */
export function estadoVacio({ titulo, mensaje, accion } = {}) {
  const bloque = el(
    'div',
    { class: 'estado-vacio' },
    el('h3', { class: 'estado-vacio__titulo', text: titulo || 'Todavía no hay nada aquí' }),
    mensaje ? el('p', { class: 'estado-vacio__texto', text: mensaje }) : null,
  );

  if (accion instanceof Node) {
    bloque.appendChild(accion);
  } else if (accion && accion.texto) {
    bloque.appendChild(
      el(
        'button',
        { type: 'button', class: 'boton boton--primario', onClick: accion.onClick || (() => {}) },
        accion.texto,
      ),
    );
  }
  return bloque;
}

/* ══════════ Formato ══════════ */

/** Divide una fecha ISO en partes numéricas sin pasar por zonas horarias. */
function partesFecha(iso) {
  const texto = String(iso ?? '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (!m) return null;
  const año = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  return { año, mes, dia };
}

/** Día ISO (1 = lunes … 7 = domingo) calculado en UTC para evitar desfases. */
function diaIso({ año, mes, dia }) {
  const d = new Date(Date.UTC(año, mes - 1, dia)).getUTCDay();
  return d === 0 ? 7 : d;
}

/**
 * Fecha corta: `2026-07-23` → «23/07/2026».
 * @param {string} iso
 * @returns {string}
 */
export function fmtFecha(iso) {
  const p = partesFecha(iso);
  if (!p) return '';
  return `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')}/${p.año}`;
}

/**
 * Hora sin segundos: `18:30:00` → «18:30».
 * @param {string} hhmm
 * @returns {string}
 */
export function fmtHora(hhmm) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm ?? '').trim());
  if (!m) return '';
  const horas = Number(m[1]);
  if (horas > 23) return '';
  return `${String(horas).padStart(2, '0')}:${m[2]}`;
}

/**
 * Fecha larga: `2026-07-23` → «jueves, 23 de julio de 2026».
 * @param {string} iso
 * @returns {string}
 */
export function fmtDiaLargo(iso) {
  const p = partesFecha(iso);
  if (!p) return '';
  return `${WEEKDAY_NAMES[diaIso(p)]}, ${p.dia} de ${MONTH_NAMES[p.mes - 1]} de ${p.año}`;
}

/** Fecha y hora juntas, para listados: «23/07/2026 · 18:30». */
export function fmtFechaHora(iso, hhmm) {
  const fecha = fmtFecha(iso);
  const hora = fmtHora(hhmm);
  return [fecha, hora].filter(Boolean).join(' · ');
}
