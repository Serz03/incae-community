/*
 * Evaluaciones de la etapa 5 (sitio publicado, solo lectura): TLS, HSTS y redirección de HTTP a HTTPS. Funciones puras
 * (se prueban sin red); la lectura del certificado está en leerTls.
 */
import tls from "node:tls";

/** @param t { autorizado, error?, protocolo, dias, emisor, sujeto } */
export function evaluarTls(host, t, { dias_minimos = 21 } = {}) {
  const h = [];
  if (t.error && t.dias === undefined) return [{ regla: "tls:conexion", severidad: "alta", titulo: `${host}: no se pudo abrir TLS (${t.error})` }];
  if (!t.autorizado) h.push({ regla: "tls:certificado", severidad: "alta", titulo: `${host}: certificado no válido (${t.error ?? "no verificado"})`, evidencia: `emisor: ${t.emisor ?? "?"}` });
  if (typeof t.dias === "number" && t.dias < 0) h.push({ regla: "tls:caducado", severidad: "critica", titulo: `${host}: el certificado caducó hace ${-t.dias} días` });
  else if (typeof t.dias === "number" && t.dias < dias_minimos) h.push({ regla: "tls:caduca", severidad: "media", titulo: `${host}: el certificado caduca en ${t.dias} días (aviso por debajo de ${dias_minimos})` });
  if (t.protocolo && !["TLSv1.2", "TLSv1.3"].includes(t.protocolo)) h.push({ regla: "tls:protocolo", severidad: "alta", titulo: `${host}: negocia ${t.protocolo} (mínimo TLS 1.2)` });
  return h;
}

export function evaluarHsts(ruta, valor) {
  if (!valor) return [{ regla: "hsts:ausente", severidad: "media", titulo: `${ruta}: falta Strict-Transport-Security` }];
  const edad = Number(/max-age=(\d+)/i.exec(valor)?.[1] ?? 0);
  // Un año es el mínimo que piden ASVS V3.4.1 y la lista de precarga
  if (edad < 31_536_000) return [{ regla: "hsts:corto", severidad: "baja", titulo: `${ruta}: HSTS con max-age=${edad} (menos de un año)`, evidencia: valor }];
  return [];
}

/** La versión http:// debe redirigir (301/302/307/308) a https:// del mismo host. */
export function evaluarRedireccion(host, r) {
  if (r.error) return [{ regla: "https:redireccion", severidad: "info", titulo: `http://${host}/ no responde (${r.error}); si el puerto 80 está cerrado, es correcto` }];
  const destino = r.redireccion ?? "";
  if ([301, 302, 307, 308].includes(r.estado) && destino.startsWith(`https://${host}`)) return [];
  return [{ regla: "https:redireccion", severidad: "media", titulo: `http://${host}/ no redirige a HTTPS (HTTP ${r.estado}${destino ? ` → ${destino}` : ""})` }];
}

/** Lee el certificado y el protocolo sin enviar ninguna petición HTTP. */
export function leerTls(host, puerto = 443, { corteMs = 10_000 } = {}) {
  return new Promise((ok) => {
    const s = tls.connect({ host, port: puerto, servername: /^[\d.]+$|:/.test(host) ? undefined : host, rejectUnauthorized: false, timeout: corteMs }, () => {
      const c = s.getPeerCertificate();
      const dias = c?.valid_to ? Math.floor((new Date(c.valid_to) - Date.now()) / 86_400_000) : undefined;
      ok({ autorizado: s.authorized, error: s.authorizationError ? String(s.authorizationError) : undefined, protocolo: s.getProtocol(), dias, emisor: c?.issuer?.O ?? c?.issuer?.CN, sujeto: c?.subject?.CN });
      s.end();
    });
    s.on("timeout", () => {
      ok({ autorizado: false, error: "tiempo agotado" });
      s.destroy();
    });
    s.on("error", (e) => ok({ autorizado: false, error: e.code ?? e.message }));
  });
}
