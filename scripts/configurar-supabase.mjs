#!/usr/bin/env node
/**
 * Asistente de configuración de Supabase.
 *
 *   npm run supabase
 *
 * Hace todo lo que se puede hacer sin tocar tu cuenta: junta las migraciones en
 * un solo archivo para pegar de una vez, escribe la configuración, y después
 * COMPRUEBA de verdad que ha quedado bien —incluido que un desconocido no pueda
 * escribir en la base de datos, que es lo único que separa esto de un desastre.
 *
 * Lo que NO hace, a propósito: crear tu cuenta de Supabase ni el usuario de la
 * propietaria. Eso lleva contraseñas y las pones tú.
 *
 * Sin dependencias: solo Node 18 o superior.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const rl = createInterface({ input: stdin, output: stdout });

/* ── presentación ────────────────────────────────────────────────────── */
const c = {
  t: s => `\x1b[36m${s}\x1b[0m`,   // turquesa
  v: s => `\x1b[32m${s}\x1b[0m`,   // verde
  r: s => `\x1b[31m${s}\x1b[0m`,   // rojo
  a: s => `\x1b[33m${s}\x1b[0m`,   // ámbar
  g: s => `\x1b[90m${s}\x1b[0m`,   // gris
  n: s => `\x1b[1m${s}\x1b[0m`     // negrita
};
const linea = () => console.log(c.g('  ' + '─'.repeat(66)));
const titulo = t => { console.log(''); console.log('  ' + c.n(t)); linea(); };
const ok    = t => console.log('  ' + c.v('✓') + '  ' + t);
const fallo = t => console.log('  ' + c.r('✗') + '  ' + t);
const info  = t => console.log('  ' + c.t('·') + '  ' + t);
const aviso = t => console.log('  ' + c.a('!') + '  ' + t);

/* ── utilidades ──────────────────────────────────────────────────────── */

/** Lee el rol que declara una clave de Supabase, sin librerías. */
function rolDeClave(clave) {
  try {
    const carga = clave.split('.')[1];
    const json = Buffer.from(carga.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    return JSON.parse(json).role || null;
  } catch { return null; }
}

async function pregunta(texto, { obligatorio = true, valida } = {}) {
  for (;;) {
    const r = (await rl.question('  ' + c.t('›') + ' ' + texto + ' ')).trim();
    if (!r && !obligatorio) return '';
    if (!r) { fallo('Hace falta un valor.'); continue; }
    if (valida) {
      const problema = valida(r);
      if (problema) { fallo(problema); continue; }
    }
    return r;
  }
}

/** Llama a la API REST del proyecto con la clave pública. */
async function api(url, clave, ruta, opciones = {}) {
  const r = await fetch(url.replace(/\/$/, '') + '/rest/v1' + ruta, {
    ...opciones,
    headers: { apikey: clave, Authorization: 'Bearer ' + clave, ...(opciones.headers || {}) }
  });
  let cuerpo = null;
  try { cuerpo = await r.json(); } catch { /* respuesta sin cuerpo */ }
  return { estado: r.status, cuerpo };
}

/* ── paso 1 · el SQL, todo en uno ────────────────────────────────────── */

function generaSqlUnico(correoPropietaria, nombrePropietaria) {
  const partes = [
    'supabase/migrations/0001_schema.sql',
    'supabase/migrations/0002_rls.sql',
    'supabase/migrations/0003_functions.sql',
    'supabase/seed.sql'
  ];
  let sql = `-- ══════════════════════════════════════════════════════════════════════
--  ANANDA YOGA · TODO EN UNO
--
--  Generado por  npm run supabase
--
--  Pégalo entero en el SQL Editor de Supabase y pulsa RUN.
--  Se puede ejecutar más de una vez sin romper nada.
-- ══════════════════════════════════════════════════════════════════════

`;
  for (const p of partes) {
    const ruta = join(RAIZ, p);
    if (!existsSync(ruta)) throw new Error('No encuentro ' + p);
    sql += `\n-- ─────────── ${p} ───────────\n\n` + readFileSync(ruta, 'utf8') + '\n';
  }

  if (correoPropietaria) {
    const correo = correoPropietaria.replace(/'/g, "''");
    const nombre = (nombrePropietaria || 'Propietaria').replace(/'/g, "''");
    sql += `

-- ─────────── rol de propietaria ───────────
-- Da permisos de propietaria a la cuenta ya creada en Authentication → Users.
-- Si todavía no la has creado, créala y vuelve a ejecutar solo este trozo.

insert into public.profiles (id, email, full_name, role)
select u.id, u.email, '${nombre}', 'owner'
  from auth.users u
 where lower(u.email) = lower('${correo}')
on conflict (id) do update
  set role = 'owner',
      full_name = excluded.full_name;

-- Comprobación: debe devolver una fila con role = owner
select email, full_name, role from public.profiles
 where lower(email) = lower('${correo}');
`;
  }
  return sql;
}

/* ── paso 2 · comprobaciones contra el proyecto de verdad ────────────── */

async function compruebaTodo(url, clave, correoPropietaria) {
  const resultados = [];
  const apunta = (bien, texto, detalle) => {
    resultados.push({ bien, texto, detalle });
    (bien ? ok : fallo)(texto + (detalle ? c.g('  — ' + detalle) : ''));
  };

  // 1 · ¿responde el proyecto?
  const vivo = await api(url, clave, '/practices?select=slug&limit=1');
  if (vivo.estado === 401 || vivo.estado === 403) {
    apunta(false, 'La clave no vale para este proyecto', 'revisa que URL y clave sean del mismo sitio');
    return resultados;
  }
  if (vivo.estado === 404 || (vivo.cuerpo && /does not exist|schema cache/i.test(JSON.stringify(vivo.cuerpo)))) {
    apunta(false, 'Las tablas todavía no existen', 'falta ejecutar el SQL');
    return resultados;
  }
  apunta(vivo.estado === 200, 'El proyecto responde y las tablas existen');

  // 2 · ¿están todas las tablas?
  const tablas = ['profiles', 'practices', 'teachers', 'recurring_classes',
    'schedule_exceptions', 'closures', 'events', 'publication_versions', 'audit_log'];
  const faltan = [];
  for (const t of tablas) {
    const r = await api(url, clave, `/${t}?select=*&limit=1`);
    // 200 = la lee; 401/403 = existe pero RLS la protege. Las dos son correctas.
    if (![200, 401, 403].includes(r.estado)) faltan.push(t);
  }
  apunta(faltan.length === 0, `Las ${tablas.length} tablas están creadas`,
    faltan.length ? 'faltan: ' + faltan.join(', ') : '');

  // 3 · lo importante: un desconocido NO puede escribir
  const intento = await api(url, clave, '/practices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ slug: 'prueba-de-seguridad-' + Date.now(), name: 'Prueba', intention: 'calmar' })
  });
  const rechazado = [401, 403, 404, 42501].includes(intento.estado) ||
                    (intento.cuerpo && /row-level security|permission denied/i.test(JSON.stringify(intento.cuerpo)));
  apunta(rechazado, 'Un desconocido NO puede escribir en la base de datos',
    rechazado ? 'rechazado, como debe ser' : c.r('¡ESCRIBIÓ! revisa que RLS esté activo'));

  // 4 · la web pública sí puede leer el horario publicado
  const publicado = await api(url, clave, '/publication_versions?select=version&is_current=eq.true&limit=1');
  const leePublicado = publicado.estado === 200;
  apunta(leePublicado, 'La web puede leer el horario publicado',
    leePublicado && Array.isArray(publicado.cuerpo) && !publicado.cuerpo.length
      ? 'todavía no se ha publicado nada desde el panel' : '');

  // 5 · ¿tiene la propietaria su rol?
  if (correoPropietaria) {
    const perfil = await api(url, clave,
      `/profiles?select=email,role&email=eq.${encodeURIComponent(correoPropietaria)}`);
    const tieneRol = perfil.estado === 200 && Array.isArray(perfil.cuerpo) &&
                     perfil.cuerpo.some(p => p.role === 'owner');
    if (perfil.estado === 401 || perfil.estado === 403) {
      info('El perfil de la propietaria no se puede comprobar desde fuera ' +
           c.g('(normal: RLS lo protege). Compruébalo al entrar en el panel.'));
    } else {
      apunta(tieneRol, 'La propietaria tiene rol de propietaria',
        tieneRol ? '' : 'ejecuta el trozo final del SQL después de crear su usuario');
    }
  }

  return resultados;
}

/* ── programa ────────────────────────────────────────────────────────── */

async function principal() {
  console.clear();
  console.log('');
  console.log('  ' + c.n('ANANDA YOGA · configurar Supabase'));
  console.log('  ' + c.g('Te guío paso a paso. Puedes salir cuando quieras con Ctrl+C.'));
  linea();
  console.log('');
  console.log('  Necesitas tener a mano el panel de Supabase abierto en el navegador.');
  console.log('  Si aún no tienes proyecto: ' + c.t('https://supabase.com') + ' → New project');
  console.log('  ' + c.g('(la cuenta y las contraseñas las creas tú; yo no toco eso)'));
  console.log('');

  await pregunta('Cuando tengas el proyecto creado, pulsa Enter…', { obligatorio: false });

  /* ── datos del proyecto ── */
  titulo('1 · Datos del proyecto');
  console.log('  Están en ' + c.n('Project Settings → API') + ' del panel de Supabase.');
  console.log('');

  const url = await pregunta('Project URL (https://xxxx.supabase.co):', {
    valida: v => /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(v.trim())
      ? null : 'No parece una URL de proyecto. Debe acabar en .supabase.co'
  });

  const clave = await pregunta('Clave  anon public  (empieza por eyJ…):', {
    valida: v => {
      if (!v.startsWith('eyJ')) return 'Eso no parece una clave de Supabase.';
      const rol = rolDeClave(v);
      if (rol === 'service_role') {
        return 'Esa es la clave SERVICE_ROLE: se salta toda la seguridad y no debe ' +
               'salir de tu ordenador jamás. Copia la que pone "anon public".';
      }
      if (rol && rol !== 'anon') return `Esa clave es de rol "${rol}". Hace falta la "anon public".`;
      return null;
    }
  });
  ok('Clave correcta ' + c.g('(rol anon, la pública — es la que debe ir en la web)'));

  /* ── datos de la propietaria ── */
  titulo('2 · La propietaria');
  console.log('  Su cuenta se crea en ' + c.n('Authentication → Users → Add user') + '.');
  console.log('  ' + c.g('Ponle una contraseña provisional larga; ella la cambiará al entrar.'));
  console.log('');
  const correo = await pregunta('Correo con el que entrará al panel:', {
    valida: v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? null : 'Ese correo no tiene buena pinta.'
  });
  const nombre = await pregunta('Su nombre (para que el panel la salude):', { obligatorio: false });

  /* ── generar el SQL ── */
  titulo('3 · El SQL, todo en un archivo');
  const sql = generaSqlUnico(correo, nombre);
  const destinoSql = join(RAIZ, 'supabase', 'TODO-EN-UNO.sql');
  writeFileSync(destinoSql, sql, 'utf8');
  ok('Generado ' + c.n('supabase/TODO-EN-UNO.sql') + c.g(`  (${Math.round(sql.length / 1024)} KB`) +
     c.g(', las 3 migraciones + datos de ejemplo + su rol)'));
  console.log('');
  console.log('  Ahora, en el panel de Supabase:');
  console.log('    1. Abre ' + c.n('SQL Editor') + ' → New query');
  console.log('    2. Pega el contenido de ese archivo entero');
  console.log('    3. Pulsa ' + c.n('RUN'));
  console.log('  ' + c.g('Se puede ejecutar varias veces sin estropear nada.'));
  console.log('');
  await pregunta('Cuando el SQL haya terminado, pulsa Enter…', { obligatorio: false });

  /* ── escribir la configuración ── */
  titulo('4 · Configuración de la web');
  const destinoCfg = join(RAIZ, 'js', 'config', 'supabase-config.js');
  const cfg = `/**
 * Conexión con Supabase.
 *
 * Escrito por  npm run supabase  el ${new Date().toISOString().slice(0, 10)}.
 *
 * La clave "anon" es pública por diseño: identifica el proyecto, no autoriza nada.
 * Quien decide qué se puede hacer es RLS, que se evalúa en el servidor.
 * La clave "service_role" NUNCA debe aparecer aquí (ni en ningún archivo del navegador).
 */
export const SUPABASE_CONFIG = {
  url: '${url.replace(/\/$/, '')}',
  anonKey: '${clave}'
};

export default SUPABASE_CONFIG;
`;
  writeFileSync(destinoCfg, cfg, 'utf8');
  ok('Escrito ' + c.n('js/config/supabase-config.js'));

  /* ── comprobar de verdad ── */
  titulo('5 · Comprobando que ha quedado bien');
  const resultados = await compruebaTodo(url, clave, correo);
  const malos = resultados.filter(r => !r.bien);

  console.log('');
  linea();
  if (!malos.length) {
    console.log('');
    console.log('  ' + c.v('Todo correcto.') + ' El panel ya funciona de verdad.');
    console.log('');
    console.log('  Pruébalo:  ' + c.t('npm run serve') + '  →  ' + c.t('http://localhost:4173/admin/'));
    console.log('  Entra con ' + c.n(correo) + ' y la contraseña provisional.');
    console.log('');
    console.log('  ' + c.a('Antes de publicar:') + ' los datos que verás son de ejemplo.');
    console.log('  Sustitúyelos por los reales desde el panel y pulsa «Publicar cambios».');
  } else {
    console.log('');
    console.log('  ' + c.a(`Quedan ${malos.length} cosa(s) por resolver:`));
    malos.forEach(m => console.log('    · ' + m.texto + (m.detalle ? c.g(' — ' + m.detalle) : '')));
    console.log('');
    console.log('  Arregla eso y vuelve a ejecutar ' + c.t('npm run supabase') + '.');
    console.log('  Detalle de cada paso en ' + c.g('docs/CONFIGURAR-SUPABASE.md'));
  }
  console.log('');

  rl.close();
  process.exit(malos.length ? 1 : 0);
}

/* Validadores sueltos, para poder probarlos sin lanzar el asistente entero. */
export const validaUrl = v => /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(String(v).trim())
  ? null : 'No parece una URL de proyecto. Debe acabar en .supabase.co';

export const validaClave = v => {
  if (!String(v).startsWith('eyJ')) return 'Eso no parece una clave de Supabase.';
  const rol = rolDeClave(v);
  if (rol === 'service_role') {
    return 'Esa es la clave SERVICE_ROLE: se salta toda la seguridad y no debe ' +
           'salir de tu ordenador jamás. Copia la que pone "anon public".';
  }
  if (rol && rol !== 'anon') return `Esa clave es de rol "${rol}". Hace falta la "anon public".`;
  return null;
};

export { rolDeClave, generaSqlUnico, compruebaTodo };

// Solo se ejecuta al llamarlo directamente, no al importarlo desde las pruebas.
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1].replace(/\\/g, '/')).href) {
  principal().catch(e => {
    console.log('');
    fallo('Se ha parado: ' + e.message);
    console.log('  ' + c.g('Si no sabes qué es, pásame este mensaje y lo miramos.'));
    console.log('');
    rl.close();
    process.exit(1);
  });
} else {
  rl.close();
}
