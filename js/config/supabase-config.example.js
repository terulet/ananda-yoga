/**
 * Ananda Yoga · Ejemplo de configuración de Supabase
 * ---------------------------------------------------
 * Copia este archivo como `supabase-config.js` (mismo directorio) y rellena los
 * dos valores con los datos de tu proyecto:
 *
 *   Supabase → Project Settings → API
 *     · Project URL   → url
 *     · Project API keys → `anon` / `public`  → anonKey
 *
 * La `anon key` es PÚBLICA por diseño: no da acceso a nada por sí sola, porque
 * las políticas RLS de la base de datos son las que deciden qué puede leer o
 * escribir cada usuario.
 *
 * NUNCA pegues aquí la clave `service_role`: esa clave salta todas las políticas
 * de seguridad y jamás debe salir del servidor. El selector de repositorio la
 * detecta y se niega a usarla.
 *
 * Si los valores quedan vacíos, el panel arranca en modo demostración
 * (persistencia en localStorage, datos de ejemplo no validados).
 */

export const supabaseConfig = {
  url: 'https://xxxxxxxxxxxxxxxxxxxx.supabase.co',
  // La clave real empieza por «eyJ» y es muy larga (tres bloques separados por puntos).
  anonKey: 'PEGA_AQUI_TU_ANON_KEY',
};

export default supabaseConfig;
