/**
 * Ananda Yoga · Configuración de Supabase
 * ----------------------------------------
 * PLANTILLA SIN CREDENCIALES. Mientras los dos valores estén vacíos, el panel
 * funciona en modo demostración: guarda en `localStorage` y muestra un aviso.
 *
 * Para activar Supabase (ver `docs/CONFIGURAR-SUPABASE.md`):
 *   1. Entra en Supabase → Project Settings → API.
 *   2. Copia «Project URL» en `url`.
 *   3. Copia la clave `anon` / `public` en `anonKey`.
 *   4. Guarda y recarga /admin/.
 *
 * La `anon key` es pública por diseño; la seguridad real la aplican las
 * políticas RLS. La clave `service_role` NUNCA se pone aquí ni en ningún
 * archivo del navegador.
 */

export const supabaseConfig = {
  url: '',
  anonKey: '',
};

export default supabaseConfig;
