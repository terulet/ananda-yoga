/**
 * Ananda Yoga · Panel · Arranque
 * -------------------------------
 * Punto de entrada de /admin/. Hace cuatro cosas y nada más:
 *
 *   1. Resuelve el repositorio y la sesión (auth.js).
 *   2. Pinta la pantalla de acceso cuando no hay sesión.
 *   3. Registra las rutas y arranca el router (router.js).
 *   4. Mantiene la cabecera al día: usuaria, rol, aviso de modo y cierre de sesión.
 *
 * La pantalla de acceso vive aquí, no en `views/`: es lo único que se ve sin
 * sesión y no debe depender de ningún módulo que necesite datos.
 *
 * El HTML del panel puede nombrar sus piezas de varias formas; se buscan por una
 * lista de selectores y, si falta el contenedor de vistas, se crea. Así el panel
 * arranca aunque el marcado cambie.
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { abrirModal, cerrarModal, confirmar, el, estadoVacio, toast, vaciar } from './ui.js';
import {
  AVISO_DEMOSTRACION,
  alCambiarSesion,
  cerrarSesion,
  esModoDemostracion,
  iniciarAuth,
  iniciarSesion,
  puede,
  recuperarContrasena,
  rolActual,
  sesionActual,
} from './auth.js';
import {
  RUTA_ACCESO,
  RUTA_INICIO,
  actualizarContexto,
  iniciar as iniciarRouter,
  navegar,
  registrar,
  rutaActual,
} from './router.js';

/* ══════════ Vistas del panel ══════════ */

/**
 * Cada sección puede vivir en varios nombres de archivo según quién la haya
 * escrito: se prueban en orden y vale la primera que cargue.
 */
const SECCIONES = Object.freeze([
  {
    ruta: '#/resumen',
    titulo: 'Resumen',
    modulos: ['./views/dashboard.js', './views/overview.js', './views/summary.js', './views/resumen.js'],
  },
  {
    ruta: '#/horarios',
    titulo: 'Horarios',
    modulos: ['./views/classes.js', './views/schedule.js', './views/timetable.js', './views/horarios.js'],
  },
  {
    ruta: '#/calendario',
    titulo: 'Calendario',
    modulos: ['./views/calendar.js', './views/calendario.js'],
  },
  { ruta: '#/eventos', titulo: 'Eventos', modulos: ['./views/events.js'] },
  { ruta: '#/publicaciones', titulo: 'Publicaciones', modulos: ['./views/publications.js'] },
]);

/** Importa el primer módulo de la lista que exista. */
function cargadorDe(rutasModulo) {
  return async () => {
    let ultimoError = null;
    for (const ruta of rutasModulo) {
      try {
        return await import(/* @vite-ignore */ ruta);
      } catch (error) {
        ultimoError = error;
      }
    }
    throw ultimoError || new Error('No se ha encontrado el módulo de esta sección.');
  };
}

/* ══════════ Piezas del HTML ══════════ */

const SELECTORES = Object.freeze({
  vista: ['#vista', '#contenido', '#panelContenido', '[data-vista]', 'main'],
  navegacion: ['#navegacion', '#menu', '[data-navegacion]', 'nav'],
  avisoModo: ['#avisoModo', '#aviso-modo', '[data-aviso-modo]'],
  cerrarSesion: ['#cerrarSesion', '#cerrar-sesion', '[data-accion="cerrar-sesion"]'],
  usuario: ['#usuario', '#sesion', '[data-usuario]'],
  usuarioNombre: ['#usuarioNombre', '#usuario-nombre', '[data-usuario-nombre]'],
  usuarioRol: ['#usuarioRol', '#usuario-rol', '[data-usuario-rol]'],
});

const dom = {};

function buscar(lista) {
  for (const selector of lista) {
    const nodo = document.querySelector(selector);
    if (nodo) return nodo;
  }
  return null;
}

function localizarPiezas() {
  dom.vista = buscar(SELECTORES.vista);
  if (!dom.vista) {
    dom.vista = el('main', { id: 'vista', class: 'vista' });
    document.body.appendChild(dom.vista);
  }
  dom.navegacion = buscar(SELECTORES.navegacion);
  dom.avisoModo = buscar(SELECTORES.avisoModo);
  dom.cerrarSesion = buscar(SELECTORES.cerrarSesion);
  dom.usuario = buscar(SELECTORES.usuario);
  dom.usuarioNombre = buscar(SELECTORES.usuarioNombre);
  dom.usuarioRol = buscar(SELECTORES.usuarioRol);
}

function mostrar(nodo, visible) {
  if (!nodo) return;
  if (visible) nodo.removeAttribute('hidden');
  else nodo.setAttribute('hidden', '');
}

/* ══════════ Estilos propios (acceso y respaldos) ══════════ */

const ID_ESTILOS = 'estilos-acceso';

const CSS = `
[hidden] { display: none !important; }
.acceso { display: grid; gap: 1.25rem; max-width: 26rem; margin: 0 auto; padding: 1.25rem 0 2.5rem; }
.acceso__marca { display: grid; gap: .35rem; text-align: center; }
.acceso__titulo { margin: 0; font-size: 1.5rem; line-height: 1.2; color: var(--tinta, #063B64); }
.acceso__intro { margin: 0; font-size: .92rem; opacity: .8; }
.acceso__formulario { display: grid; gap: 1rem; }
.acceso-campo { display: grid; gap: .3rem; }
.acceso-campo__etiqueta { font-size: .9rem; font-weight: 600; }
/* 16px reales: por debajo, iOS hace zoom al enfocar el campo. */
.acceso-campo__control { font: inherit; font-size: 16px; line-height: 1.4; width: 100%; min-height: 44px;
  padding: .6rem .75rem; border-radius: 12px; border: 1px solid rgba(2,89,174,.35);
  background: #fff; color: var(--tinta, #063B64); }
.acceso-campo__control:focus-visible { outline: 2px solid var(--turquesa, #10AED2); outline-offset: 1px; }
.acceso-campo__control[aria-invalid="true"] { border-color: #a4241c; }
.acceso__enviar { min-height: 44px; width: 100%; font-size: 1rem; }
.acceso__error { margin: 0; min-height: 1.2em; font-size: .9rem; color: #a4241c; }
.acceso__error:empty { min-height: 0; }
.acceso__olvido { justify-self: center; min-height: 44px; padding: .5rem .75rem; font: inherit; font-size: .92rem;
  background: none; border: 0; color: var(--azul, #0259AE); text-decoration: underline; cursor: pointer; border-radius: 10px; }
.acceso__olvido:focus-visible { outline: 2px solid var(--turquesa, #10AED2); outline-offset: 2px; }
.acceso__nota { margin: 0; font-size: .85rem; opacity: .8; padding: .75rem .9rem; border-radius: 12px;
  background: rgba(192,239,247,.35); border: 1px solid rgba(2,89,174,.18); }
.acceso__cargando[aria-busy="true"] { opacity: .7; }
.recuperar { display: grid; gap: .6rem; }
.recuperar__texto { margin: 0; font-size: .92rem; }
`;

function inyectarEstilos() {
  if (document.getElementById(ID_ESTILOS)) return;
  document.head.appendChild(el('style', { id: ID_ESTILOS, html: CSS }));
}

/* ══════════ Pantalla de acceso ══════════ */

function campoAcceso({ id, etiqueta, control, ayuda }) {
  return el(
    'div',
    { class: 'acceso-campo' },
    el('label', { class: 'acceso-campo__etiqueta', for: id }, etiqueta),
    control,
    ayuda ? el('p', { class: 'acceso__nota', id: `${id}-ayuda`, text: ayuda }) : null,
  );
}

/**
 * Monta el formulario de acceso. Es la única pantalla visible sin sesión.
 * @param {HTMLElement} contenedor
 * @returns {Function} desmontaje
 */
function montarAcceso(contenedor) {
  inyectarEstilos();
  const demo = esModoDemostracion();

  const correo = el('input', {
    id: 'acceso-correo',
    class: 'acceso-campo__control',
    type: 'email',
    name: 'email',
    autocomplete: 'username',
    inputmode: 'email',
    autocapitalize: 'none',
    autocorrect: 'off',
    spellcheck: 'false',
    required: true,
    placeholder: 'nombre@correo.com',
  });

  const contrasena = el('input', {
    id: 'acceso-contrasena',
    class: 'acceso-campo__control',
    type: 'password',
    name: 'password',
    autocomplete: 'current-password',
    required: !demo,
  });

  const aviso = el('p', { class: 'acceso__error', id: 'acceso-error', role: 'alert', 'aria-live': 'assertive' });

  const boton = el('button', { type: 'submit', class: 'boton boton--primario acceso__enviar' }, 'Entrar');

  const olvido = el(
    'button',
    {
      type: 'button',
      class: 'acceso__olvido',
      onClick: () => pedirRecuperacion(correo.value),
    },
    'He olvidado mi contraseña',
  );

  let enviando = false;

  function ponerError(mensaje) {
    aviso.textContent = mensaje || '';
    const invalido = Boolean(mensaje);
    for (const control of [correo, contrasena]) {
      if (invalido) control.setAttribute('aria-describedby', 'acceso-error');
      else control.removeAttribute('aria-describedby');
    }
  }

  function ocupado(valor) {
    enviando = valor;
    boton.disabled = valor;
    boton.setAttribute('aria-busy', valor ? 'true' : 'false');
    boton.textContent = valor ? 'Entrando…' : 'Entrar';
    correo.disabled = valor;
    contrasena.disabled = valor;
  }

  async function enviar(evento) {
    if (evento) evento.preventDefault();
    if (enviando) return;
    ponerError('');

    if (!correo.value.trim()) {
      ponerError('Escribe tu correo electrónico.');
      correo.focus();
      return;
    }
    if (!demo && !contrasena.value) {
      ponerError('Escribe tu contraseña.');
      contrasena.focus();
      return;
    }

    ocupado(true);
    try {
      await iniciarSesion(correo.value, contrasena.value);
      contrasena.value = '';
      toast('Sesión iniciada.', 'ok');
      // No se navega aquí: el oyente de sesión lleva al resumen y así no se
      // monta la vista dos veces.
    } catch (error) {
      ocupado(false);
      ponerError(error?.message || 'No se ha podido iniciar sesión.');
      contrasena.focus();
      return;
    }
    ocupado(false);
  }

  const formulario = el(
    'form',
    { class: 'acceso__formulario', novalidate: true, onSubmit: enviar },
    campoAcceso({ id: 'acceso-correo', etiqueta: 'Correo electrónico', control: correo }),
    campoAcceso({ id: 'acceso-contrasena', etiqueta: 'Contraseña', control: contrasena }),
    aviso,
    boton,
    olvido,
  );

  const bloque = el(
    'section',
    { class: 'acceso', 'aria-labelledby': 'acceso-titulo' },
    el(
      'div',
      { class: 'acceso__marca' },
      el('h1', { class: 'acceso__titulo', id: 'acceso-titulo', text: 'Panel de Ananda Yoga' }),
      el('p', {
        class: 'acceso__intro',
        text: 'Entra con tu correo para gestionar el horario, los eventos y las publicaciones.',
      }),
    ),
    formulario,
    demo
      ? el('p', {
          class: 'acceso__nota',
          text:
            'Modo demostración: no hay autenticación real. Escribe cualquier correo y entra para probar el panel. ' +
            'Los cambios se guardan solo en este dispositivo y para trabajar de verdad hace falta configurar Supabase.',
        })
      : null,
  );

  vaciar(contenedor).appendChild(bloque);
  correo.focus();

  return function desmontar() {
    contrasena.value = '';
  };
}

/** Modal de «He olvidado mi contraseña». */
function pedirRecuperacion(correoInicial) {
  inyectarEstilos();

  const entrada = el('input', {
    id: 'recuperar-correo',
    class: 'acceso-campo__control',
    type: 'email',
    autocomplete: 'username',
    inputmode: 'email',
    autocapitalize: 'none',
    spellcheck: 'false',
    value: String(correoInicial || '').trim(),
  });
  const aviso = el('p', { class: 'acceso__error', role: 'alert' });

  const contenido = el(
    'div',
    { class: 'recuperar' },
    el('p', {
      class: 'recuperar__texto',
      text: 'Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva.',
    }),
    el('label', { class: 'acceso-campo__etiqueta', for: 'recuperar-correo' }, 'Correo electrónico'),
    entrada,
    aviso,
  );

  let enviando = false;

  async function enviar() {
    if (enviando) return;
    aviso.textContent = '';
    enviando = true;
    try {
      await recuperarContrasena(entrada.value);
      cerrarModal();
      toast(
        'Si ese correo tiene cuenta, te llegará un enlace para crear una contraseña nueva. Mira también la carpeta de spam.',
        'ok',
      );
    } catch (error) {
      aviso.textContent = error?.message || 'No se ha podido enviar el enlace.';
      entrada.focus();
    } finally {
      enviando = false;
    }
  }

  abrirModal({
    titulo: 'He olvidado mi contraseña',
    contenido,
    acciones: [
      { texto: 'Cancelar', variante: 'secundario' },
      { texto: 'Enviar enlace', variante: 'primario', cerrar: false, onClick: enviar },
    ],
  });
}

/* ══════════ Cabecera ══════════ */

function pintarCabecera(sesion) {
  const hay = Boolean(sesion);

  document.body.classList.toggle('con-sesion', hay);
  document.body.classList.toggle('sin-sesion', !hay);

  mostrar(dom.navegacion, hay);
  mostrar(dom.usuario, hay);
  mostrar(dom.cerrarSesion, hay);

  if (dom.usuarioNombre) dom.usuarioNombre.textContent = hay ? sesion.nombre : '';
  if (dom.usuarioRol) dom.usuarioRol.textContent = hay ? sesion.etiquetaRol : '';

  // Si el HTML solo tiene un hueco para la usuaria, se escribe todo junto.
  if (dom.usuario && !dom.usuarioNombre && !dom.usuarioRol) {
    dom.usuario.textContent = hay ? `${sesion.nombre} · ${sesion.etiquetaRol}` : '';
  }
}

function pintarAvisoModo(repo) {
  if (!dom.avisoModo) return;
  if (repo?.modo === 'supabase') {
    mostrar(dom.avisoModo, false);
    return;
  }
  // Un solo mensaje corto: el repositorio y la semilla traen textos largos que,
  // encadenados, ocupaban media pantalla y repetían la misma idea dos veces.
  dom.avisoModo.textContent =
    'Modo demostración: los cambios se guardan solo en este navegador y los datos ' +
    'son de ejemplo, sin validar por la propietaria.';
  if (!dom.avisoModo.getAttribute('role')) dom.avisoModo.setAttribute('role', 'status');
  mostrar(dom.avisoModo, true);
}

function conectarCierreDeSesion() {
  if (!dom.cerrarSesion || dom.cerrarSesion.dataset.conectado === 'si') return;
  dom.cerrarSesion.dataset.conectado = 'si';
  dom.cerrarSesion.addEventListener('click', async (evento) => {
    evento.preventDefault();
    const ok = await confirmar({
      titulo: '¿Cerrar sesión?',
      mensaje: 'Saldrás del panel. Los cambios ya guardados no se pierden.',
      textoOk: 'Sí, cerrar sesión',
      textoCancelar: 'No, seguir aquí',
    });
    if (!ok) return;
    try {
      await cerrarSesion();
      toast('Has cerrado la sesión.', 'ok');
    } catch (error) {
      toast(error?.message || 'No se ha podido cerrar la sesión.', 'error');
    }
  });
}

/* ══════════ Errores globales ══════════ */

let ultimoAviso = { mensaje: '', momento: 0 };

function avisarDeError(mensaje) {
  const texto = String(mensaje || '').trim() || 'Ha ocurrido un error inesperado.';
  const ahora = Date.now();
  // Un mismo fallo repetido no debe llenar la pantalla de avisos.
  if (texto === ultimoAviso.mensaje && ahora - ultimoAviso.momento < 5000) return;
  ultimoAviso = { mensaje: texto, momento: ahora };
  toast(texto, 'error');
}

function vigilarErrores() {
  window.addEventListener('error', (evento) => {
    if (evento?.target instanceof HTMLElement) return; // recursos que no cargan: no molestan
    console.error('[ananda] Error no controlado.', evento?.error || evento?.message);
    avisarDeError(evento?.error?.message || evento?.message || 'Ha ocurrido un error inesperado.');
  });

  window.addEventListener('unhandledrejection', (evento) => {
    console.error('[ananda] Promesa rechazada sin controlar.', evento?.reason);
    const razon = evento?.reason;
    avisarDeError(typeof razon === 'string' ? razon : razon?.message || 'Una operación no se ha completado.');
  });
}

/* ══════════ Sesión ══════════ */

function contextoBase(repo) {
  const sesion = sesionActual();
  return {
    repo,
    sesion,
    usuario: sesion?.usuario || null,
    rol: rolActual(),
    puede,
  };
}

function alCambiarLaSesion(repo) {
  return (sesion, motivo) => {
    actualizarContexto(contextoBase(repo));
    pintarCabecera(sesion);

    if (!sesion) {
      if (motivo === 'caducada') toast('Sesión caducada. Vuelve a iniciar sesión.', 'error');
      navegar(RUTA_ACCESO);
      return;
    }
    const actual = rutaActual();
    if (!actual || actual === RUTA_ACCESO) navegar(RUTA_INICIO);
  };
}

/* ══════════ Arranque ══════════ */

async function arrancar() {
  inyectarEstilos();
  localizarPiezas();
  vigilarErrores();

  let repo = null;
  let sesion = null;
  try {
    const inicio = await iniciarAuth();
    repo = inicio.repo;
    sesion = inicio.sesion;
  } catch (error) {
    console.error('[ananda] No se ha podido arrancar el panel.', error);
    vaciar(dom.vista).appendChild(
      estadoVacio({
        titulo: 'El panel no ha podido arrancar',
        mensaje:
          'No se ha podido preparar la conexión con los datos. Comprueba tu conexión y recarga la página. ' +
          `Detalle técnico: ${error?.message || 'sin detalle'}.`,
        accion: { texto: 'Recargar', onClick: () => window.location.reload() },
      }),
    );
    return;
  }

  pintarAvisoModo(repo);
  pintarCabecera(sesion);
  conectarCierreDeSesion();

  registrar(RUTA_ACCESO, async () => ({ montar: montarAcceso }), { titulo: 'Acceso', publica: true });
  for (const seccion of SECCIONES) {
    registrar(seccion.ruta, cargadorDe(seccion.modulos), { titulo: seccion.titulo, permiso: 'ver' });
  }

  alCambiarSesion(alCambiarLaSesion(repo));

  await iniciarRouter({ contenedor: dom.vista, ...contextoBase(repo) });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    arrancar().catch((error) => {
      console.error('[ananda] Fallo al arrancar.', error);
      avisarDeError(error?.message || 'El panel no ha podido arrancar.');
    });
  });
} else {
  arrancar().catch((error) => {
    console.error('[ananda] Fallo al arrancar.', error);
    avisarDeError(error?.message || 'El panel no ha podido arrancar.');
  });
}

export { arrancar, montarAcceso, pedirRecuperacion };
