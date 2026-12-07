/*
 * Lista de hosts permitidos para las pruebas activas (DAST, fuzzing, autorización, carga).
 * Por defecto solo localhost. Cualquier otro host tiene que estar escrito en la configuración del proyecto
 * (p. ej. un entorno de pruebas que el responsable haya nombrado). Las herramientas del kit se niegan a apuntar a
 * cualquier otro destino: la comprobación es exacta (sin comodines ni subdominios implícitos).
 */
export const LOCALES = ["localhost", "127.0.0.1", "::1"];

/** Devuelve { ok, host, motivo }. */
export function comprobarObjetivo(url, permitidos = []) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, host: undefined, motivo: `URL no válida: ${url}` };
  }
  if (!["http:", "https:"].includes(u.protocol)) return { ok: false, host: u.hostname, motivo: `protocolo no permitido: ${u.protocol}` };
  if (u.username || u.password) return { ok: false, host: u.hostname, motivo: "la URL no puede llevar credenciales" };
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const lista = [...LOCALES, ...permitidos.map((h) => String(h).toLowerCase().trim()).filter(Boolean)];
  if (!lista.includes(host))
    return { ok: false, host, motivo: `host no permitido: ${host}. Solo ${lista.join(", ")} (añádelo a hosts_permitidos si es un entorno de pruebas nombrado por el responsable)` };
  return { ok: true, host };
}
