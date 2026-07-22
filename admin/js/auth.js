/**
 * Ananda Yoga · Panel · Sesión y permisos
 * ----------------------------------------
 * Única puerta de entrada al panel. Envuelve dos situaciones muy distintas con
 * la misma superficie:
 *
 *   · repo.modo === 'supabase' → autenticación real (Supabase Auth) y rol leído
 *     de la tabla `profiles` (contrato §1). Quien manda de verdad es la RLS del
 *     servidor: aquí solo se decide qué se enseña.
 *   · repo.modo === 'local'    → sesión simulada de demostración con rol `owner`.
 *     NO hay autenticación: sirve para probar el panel sin credenciales y así se
 *     dice en la interfaz.
 *
 * `puede(accion)` implementa la matriz del contrato §5. Ocultar un botón no es
 * seguridad: es cortesía. La seguridad está en las políticas de la base de datos.
 *
 * Módulo ES nativo, sin dependencias externas. Safari iOS 15+.
 */

import { getRepository, getSupabaseClient } from '../../js/data/repository.js';
import { ROLES, ROLE_LABELS, ROLE_VALUES } from '../../js/shared/constants.js';

/* ══════════ Mensajes ══════════ */

export const MENSAJES = Object.freeze({
  credenciales: 'Correo o contraseña incorrectos.',
  sinConexion: 'No hay conexión con el servidor.',
  caducada: 'Sesión caducada. Vuelve a iniciar sesión.',
  sinCorreo: 'Escribe tu correo electrónico.',
  sinContrasena: 'Escribe tu contraseña.',
  correoInvalido: 'Ese correo electrónico no parece correcto.',
  demasiadosIntentos: 'Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.',
  sinConfirmar: 'Esta cuenta todavía no ha confirmado su correo. Revisa tu bandeja de entrada.',
  generico: 'No se ha podido completar la operación. Inténtalo de nuevo.',
  demoSinContrasenas:
    'En modo demostración no hay contraseñas: la recuperación necesita la conexión con Supabase.',
});

/** Aviso permanente del modo demostración. */
export const AVISO_DEMOSTRACION =
  'Modo demostración: no hay autenticación real y los cambios se guardan solo en este dispositivo. ' +
  'Para trabajar de verdad hace falta configurar Supabase.';

const CORREO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Marca de que la usuaria cerró la sesión simulada en esta pestaña. */
const CLAVE_DEMO_CERRADA = 'ananda.admin.demo.cerrada';

/* ══════════ Matriz de permisos (contrato §5) ══════════ */

const PERMISOS = Object.freeze({
  [ROLES.VIEWER]: Object.freeze(['ver']),
  [ROLES.EDITOR]: Object.freeze(['ver', 'editar', 'publicar']),
  [ROLES.OWNER]: Object.freeze([
    'ver',
    'editar',
    'publicar',
    'restaurar',
    'gestionar_catalogo',
    'gestionar_usuarios',
  ]),
});

/** Sinónimos que pueden usar las vistas sin tener que conocer la lista exacta. */
const ALIAS = Object.freeze({
  leer: 'ver',
  consultar: 'ver',
  view: 'ver',
  crear: 'editar',
  modificar: 'editar',
  guardar: 'editar',
  borrar: 'editar',
  eliminar: 'editar',
  duplicar: 'editar',
  cancelar: 'editar',
  archivar: 'editar',
  copiar_semana: 'editar',
  cerrar_centro: 'editar',
  edit: 'editar',
  publish: 'publicar',
  publicar_horario: 'publicar',
  rollback: 'restaurar',
  revertir: 'restaurar',
  restaurar_version: 'restaurar',
  practicas: 'gestionar_catalogo',
  profesoras: 'gestionar_catalogo',
  catalogo: 'gestionar_catalogo',
  usuarios: 'gestionar_usuarios',
  gestionar_perfiles: 'gestionar_usuarios',
});

/** «Gestionar Usuarios» → `gestionar_usuarios`. */
function normalizarAccion(accion) {
  const texto = String(accion ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // quita tildes y diacríticos
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, '_');
  return ALIAS[texto] || texto;
}

/* ══════════ Estado del módulo ══════════ */

const estado = {
  repo: null,
  cliente: null,
  /** @type {object|null} */
  sesion: null,
  /** @type {'supabase'|'local'} */
  modo: 'local',
  arranque: null,
  suscripcion: null,
  oyentes: new Set(),
};

/* ══════════ Utilidades ══════════ */

function leerBandera(clave) {
  try {
    return window.sessionStorage.getItem(clave) === 'si';
  } catch {
    return false; // Safari en navegación privada puede negar el almacenamiento
  }
}

function escribirBandera(clave, valor) {
  try {
    if (valor) window.sessionStorage.setItem(clave, 'si');
    else window.sessionStorage.removeItem(clave);
  } catch {
    /* sin almacenamiento: la sesión simulada se comporta como si nada */
  }
}

/** Da forma única a la sesión, venga de donde venga. */
function construirSesion(usuario, modo) {
  const rol = ROLE_VALUES.includes(usuario?.role) ? usuario.role : ROLES.VIEWER;
  return Object.freeze({
    usuario: Object.freeze({
      id: usuario?.id ?? null,
      email: usuario?.email ?? null,
      full_name: usuario?.full_name ?? null,
      role: rol,
    }),
    rol,
    etiquetaRol: ROLE_LABELS[rol] || rol,
    nombre: usuario?.full_name || usuario?.email || 'Sesión iniciada',
    modo,
    demo: modo === 'local',
  });
}

/** Traduce los errores de Supabase Auth a castellano llano. */
function traducirErrorAuth(error, respaldo = MENSAJES.generico) {
  if (!error) return marcar(new Error(respaldo));
  if (error.traducido) return error;

  const texto = `${error.message ?? ''} ${error.error_description ?? ''} ${error.code ?? ''}`.toLowerCase();
  const codigo = Number(error.status ?? error.statusCode ?? 0);

  let mensaje;
  if (texto.includes('invalid login credentials') || texto.includes('invalid_grant') || texto.includes('invalid credentials')) {
    mensaje = MENSAJES.credenciales;
  } else if (texto.includes('email not confirmed') || texto.includes('email_not_confirmed')) {
    mensaje = MENSAJES.sinConfirmar;
  } else if (codigo === 429 || texto.includes('rate limit') || texto.includes('too many requests')) {
    mensaje = MENSAJES.demasiadosIntentos;
  } else if (texto.includes('jwt expired') || texto.includes('session_not_found') || texto.includes('refresh token')) {
    mensaje = MENSAJES.caducada;
  } else if (
    error.name === 'TypeError' ||
    texto.includes('failed to fetch') ||
    texto.includes('networkerror') ||
    texto.includes('network error') ||
    texto.includes('load failed') ||
    codigo === 0 ||
    codigo >= 500
  ) {
    mensaje = MENSAJES.sinConexion;
  } else if (codigo === 400 && texto.includes('password')) {
    mensaje = MENSAJES.credenciales;
  } else {
    mensaje = error.message || respaldo;
  }

  const traducido = new Error(mensaje);
  traducido.cause = error;
  return marcar(traducido);
}

function marcar(error) {
  error.traducido = true;
  return error;
}

/** Dirección a la que vuelve el enlace de recuperación: el propio panel. */
function urlDeVuelta() {
  try {
    return `${window.location.origin}${window.location.pathname}#/acceso`;
  } catch {
    return undefined;
  }
}

function avisarOyentes(motivo) {
  for (const oyente of [...estado.oyentes]) {
    try {
      oyente(estado.sesion, motivo);
    } catch (error) {
      console.warn('[ananda] Un oyente de sesión ha fallado.', error);
    }
  }
}

/* ══════════ Arranque ══════════ */

/**
 * Prepara el repositorio, recupera la sesión existente y se queda escuchando
 * los cambios. Es idempotente: llamarla varias veces devuelve la misma promesa.
 *
 * @returns {Promise<{repo: object, sesion: object|null, modo: 'supabase'|'local'}>}
 */
export function iniciarAuth() {
  if (!estado.arranque) {
    estado.arranque = arrancar().catch((error) => {
      estado.arranque = null; // permite reintentar
      throw error;
    });
  }
  return estado.arranque;
}

async function arrancar() {
  estado.repo = await getRepository();
  estado.modo = estado.repo.modo === 'supabase' ? 'supabase' : 'local';

  if (estado.modo === 'supabase') {
    estado.cliente = await getSupabaseClient();
    await refrescarSesionSupabase();
    escucharSupabase();
  } else {
    estado.sesion = leerBandera(CLAVE_DEMO_CERRADA) ? null : await construirSesionDemo();
  }

  return { repo: estado.repo, sesion: estado.sesion, modo: estado.modo };
}

async function construirSesionDemo(correo) {
  let usuario = null;
  try {
    usuario = await estado.repo.currentUser();
  } catch {
    /* el repositorio local no debería fallar aquí, pero no se cae por ello */
  }
  if (!usuario) {
    usuario = {
      id: null,
      email: 'demostracion@ananda.local',
      full_name: 'Modo demostración',
      role: ROLES.OWNER,
    };
  }
  if (correo) usuario = { ...usuario, email: correo };
  return construirSesion(usuario, 'local');
}

/** Relee la sesión de Supabase y el perfil (rol) asociado. */
async function refrescarSesionSupabase() {
  if (!estado.cliente) {
    estado.sesion = null;
    return null;
  }

  let sesionSupabase = null;
  try {
    const { data, error } = await estado.cliente.auth.getSession();
    if (error) throw error;
    sesionSupabase = data?.session ?? null;
  } catch (error) {
    console.warn('[ananda] No se ha podido leer la sesión.', error);
    estado.sesion = null;
    return null;
  }

  if (!sesionSupabase) {
    estado.sesion = null;
    return null;
  }

  // El rol puede haber cambiado en el servidor: nunca se sirve el cacheado.
  if (typeof estado.repo?.clearUserCache === 'function') estado.repo.clearUserCache();

  let usuario = null;
  try {
    usuario = await estado.repo.currentUser();
  } catch (error) {
    console.warn('[ananda] No se ha podido leer el perfil.', error);
  }
  if (!usuario) {
    // Hay sesión pero no perfil legible: se asume el rol más restrictivo.
    usuario = {
      id: sesionSupabase.user?.id ?? null,
      email: sesionSupabase.user?.email ?? null,
      full_name: null,
      role: ROLES.VIEWER,
    };
  }

  estado.sesion = construirSesion(usuario, 'supabase');
  return estado.sesion;
}

function escucharSupabase() {
  if (estado.suscripcion || !estado.cliente) return;
  const { data } = estado.cliente.auth.onAuthStateChange((evento) => {
    if (evento === 'INITIAL_SESSION') return;
    // El SDK desaconseja llamarlo desde dentro del propio callback: se aplaza.
    setTimeout(async () => {
      const habia = Boolean(estado.sesion);
      await refrescarSesionSupabase();
      const hay = Boolean(estado.sesion);
      if (habia === hay && evento === 'TOKEN_REFRESHED') return;
      let motivo = 'cambiada';
      if (!hay) motivo = evento === 'SIGNED_OUT' && !habia ? 'cerrada' : habia ? 'caducada' : 'cerrada';
      else if (!habia) motivo = 'iniciada';
      avisarOyentes(motivo);
    }, 0);
  });
  estado.suscripcion = data?.subscription ?? null;
}

/* ══════════ API pública ══════════ */

/**
 * Inicia sesión.
 * En modo demostración cualquier correo vale y no se comprueba contraseña.
 *
 * @param {string} email
 * @param {string} contrasena
 * @returns {Promise<object>} la sesión iniciada
 */
export async function iniciarSesion(email, contrasena) {
  await iniciarAuth();

  const correo = String(email ?? '').trim();
  if (!correo) throw marcar(new Error(MENSAJES.sinCorreo));
  if (!CORREO_RE.test(correo)) throw marcar(new Error(MENSAJES.correoInvalido));

  if (estado.modo === 'local') {
    escribirBandera(CLAVE_DEMO_CERRADA, false);
    estado.sesion = await construirSesionDemo(correo);
    avisarOyentes('iniciada');
    return estado.sesion;
  }

  if (!String(contrasena ?? '')) throw marcar(new Error(MENSAJES.sinContrasena));

  let resultado;
  try {
    resultado = await estado.cliente.auth.signInWithPassword({
      email: correo,
      password: String(contrasena),
    });
  } catch (error) {
    throw traducirErrorAuth(error, MENSAJES.sinConexion);
  }
  if (resultado?.error) throw traducirErrorAuth(resultado.error, MENSAJES.credenciales);

  await refrescarSesionSupabase();
  if (!estado.sesion) throw marcar(new Error(MENSAJES.generico));

  avisarOyentes('iniciada');
  return estado.sesion;
}

/**
 * Cierra la sesión. Aunque el servidor falle, la sesión local se limpia siempre.
 * @returns {Promise<boolean>}
 */
export async function cerrarSesion() {
  await iniciarAuth();

  if (estado.modo === 'local') {
    escribirBandera(CLAVE_DEMO_CERRADA, true);
    estado.sesion = null;
    avisarOyentes('cerrada');
    return true;
  }

  try {
    const { error } = await estado.cliente.auth.signOut();
    if (error) throw error;
  } catch (error) {
    console.warn('[ananda] El servidor no ha confirmado el cierre de sesión.', error);
  }

  if (typeof estado.repo?.clearUserCache === 'function') estado.repo.clearUserCache();
  estado.sesion = null;
  avisarOyentes('cerrada');
  return true;
}

/**
 * Pide a Supabase un enlace para crear una contraseña nueva.
 * No revela si el correo tiene cuenta o no (evita descubrir usuarias).
 *
 * @param {string} email
 * @returns {Promise<boolean>}
 */
export async function recuperarContrasena(email) {
  await iniciarAuth();

  const correo = String(email ?? '').trim();
  if (!correo) throw marcar(new Error(MENSAJES.sinCorreo));
  if (!CORREO_RE.test(correo)) throw marcar(new Error(MENSAJES.correoInvalido));

  if (estado.modo === 'local') throw marcar(new Error(MENSAJES.demoSinContrasenas));

  let resultado;
  try {
    resultado = await estado.cliente.auth.resetPasswordForEmail(correo, { redirectTo: urlDeVuelta() });
  } catch (error) {
    throw traducirErrorAuth(error, MENSAJES.sinConexion);
  }

  const error = resultado?.error;
  if (error) {
    const texto = `${error.message ?? ''}`.toLowerCase();
    // Correo desconocido: se responde igual que si existiera.
    if (!texto.includes('user not found') && !texto.includes('not found')) {
      throw traducirErrorAuth(error);
    }
  }
  return true;
}

/**
 * Sesión en curso, o `null`. Síncrona: hay que haber esperado `iniciarAuth()`.
 * @returns {object|null}
 */
export function sesionActual() {
  return estado.sesion;
}

/**
 * Rol de la sesión en curso.
 * @returns {'owner'|'editor'|'viewer'|null}
 */
export function rolActual() {
  return estado.sesion?.rol ?? null;
}

/**
 * ¿Puede la usuaria hacer esto? Matriz del contrato §5.
 * Una acción desconocida se trata como edición: la lectura nunca escribe.
 *
 * @param {string} accion 'ver' | 'editar' | 'publicar' | 'restaurar' | 'gestionar_usuarios'…
 * @returns {boolean}
 */
export function puede(accion) {
  const rol = rolActual();
  if (!rol) return false;

  const permitidas = PERMISOS[rol] || PERMISOS[ROLES.VIEWER];
  const normalizada = normalizarAccion(accion);
  if (!normalizada) return false;
  if (permitidas.includes(normalizada)) return true;
  if (PERMISOS[ROLES.OWNER].includes(normalizada)) return false; // acción conocida, rol insuficiente

  // Acción no prevista: se exige al menos permiso de edición.
  return permitidas.includes('editar');
}

/**
 * Se suscribe a los cambios de sesión.
 * @param {(sesion: object|null, motivo: 'iniciada'|'cerrada'|'caducada'|'cambiada') => void} callback
 * @returns {Function} función para darse de baja
 */
export function alCambiarSesion(callback) {
  if (typeof callback !== 'function') return () => {};
  estado.oyentes.add(callback);
  return () => estado.oyentes.delete(callback);
}

/** ¿Estamos en modo demostración (sin autenticación real)? */
export function esModoDemostracion() {
  return estado.modo !== 'supabase';
}

/** Repositorio ya resuelto, o `null` si aún no se ha llamado a `iniciarAuth()`. */
export function repositorioActual() {
  return estado.repo;
}

export default {
  iniciarAuth,
  iniciarSesion,
  cerrarSesion,
  recuperarContrasena,
  sesionActual,
  rolActual,
  puede,
  alCambiarSesion,
  esModoDemostracion,
  repositorioActual,
};
