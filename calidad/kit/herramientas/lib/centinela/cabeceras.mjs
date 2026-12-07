/*
 * E4-CABECERAS · CORS, cabeceras de seguridad de la API, atributos de las cookies de sesión y límite de intentos de
 * inicio de sesión. Las funciones evaluar* son puras (se prueban sin red).
 *
 * Configuración (etapa4.centinela.cabeceras):
 *   origen_ajeno     "https://origen-no-permitido.example"   origen que nunca debería autorizarse
 *   rutas_cors       [{ ruta, sensible? }]                    sensible: rutas de sesión o del panel
 *   rutas_cabeceras  ["/api/posts", ...]
 *   limite           [{ nombre, ruta, json, intentos, severidad }]   siempre con una cuenta INEXISTENTE
 */
const SESION = /sess|sid|token|jwt|refresh|auth/i;

/**
 * @param sameSiteSesion true si todas las cookies de sesión observadas llevan SameSite=Lax o Strict: el navegador no
 *        las envía en un fetch desde otro sitio, así que reflejar el origen con credenciales baja de alta a media.
 */
export function evaluarCors(ruta, r, origen, sensible = false, sameSiteSesion = false) {
  const acao = r.cabeceras?.["access-control-allow-origin"];
  const acac = r.cabeceras?.["access-control-allow-credentials"] === "true";
  const t = `CORS ${ruta}`;
  if (!acao) return [];
  if (acao === origen && acac)
    return [{
      regla: "cors:refleja-con-credenciales",
      severidad: sensible && !sameSiteSesion ? "alta" : "media",
      titulo: `${t}: autoriza cualquier origen con credenciales${sensible && sameSiteSesion ? " (mitigado: cookies de sesión con SameSite)" : ""}`,
      evidencia: `Origin: ${origen} → Access-Control-Allow-Origin: ${acao}, Allow-Credentials: true`,
    }];
  if (acao === "null") return [{ regla: "cors:null", severidad: "media", titulo: `${t}: autoriza el origen «null»` }];
  if (acao === origen) return [{ regla: "cors:refleja", severidad: sensible ? "media" : "baja", titulo: `${t}: autoriza cualquier origen (sin credenciales)`, evidencia: `Origin: ${origen} → ${acao}` }];
  if (acao === "*" && acac) return [{ regla: "cors:comodin-credenciales", severidad: "media", titulo: `${t}: «*» junto con Allow-Credentials` }];
  if (acao === "*") return [{ regla: "cors:comodin", severidad: sensible ? "baja" : "info", titulo: `${t}: Access-Control-Allow-Origin: *` }];
  return [];
}

export function evaluarCabeceras(ruta, r, https = false) {
  const c = r.cabeceras ?? {};
  const h = [];
  if (c["x-powered-by"]) h.push({ regla: "cabecera:x-powered-by", severidad: "baja", titulo: `${ruta}: anuncia la tecnología (X-Powered-By: ${c["x-powered-by"]})` });
  if ((c["x-content-type-options"] ?? "").toLowerCase() !== "nosniff") h.push({ regla: "cabecera:nosniff", severidad: "media", titulo: `${ruta}: falta X-Content-Type-Options: nosniff` });
  if (https && !c["strict-transport-security"]) h.push({ regla: "cabecera:hsts", severidad: "media", titulo: `${ruta}: falta Strict-Transport-Security` });
  if (/\d+\.\d+/.test(c.server ?? "")) h.push({ regla: "cabecera:server", severidad: "baja", titulo: `${ruta}: la cabecera Server muestra la versión (${c.server})` });
  return h;
}

export function evaluarCookies(origen, cookies = [], https = false) {
  const h = [];
  for (const linea of cookies) {
    const [par, ...attrs] = linea.split(";").map((x) => x.trim());
    const nombre = par.split("=")[0];
    const a = attrs.map((x) => x.toLowerCase());
    const sesion = SESION.test(nombre);
    const t = `cookie ${nombre} (${origen})`;
    if (!a.includes("httponly")) h.push({ regla: "cookie:httponly", severidad: sesion ? "alta" : "baja", titulo: `${t}: sin HttpOnly` });
    const ss = a.find((x) => x.startsWith("samesite="))?.split("=")[1];
    if (!ss) h.push({ regla: "cookie:samesite", severidad: sesion ? "media" : "baja", titulo: `${t}: sin SameSite` });
    else if (ss === "none" && !a.includes("secure")) h.push({ regla: "cookie:samesite-none", severidad: "media", titulo: `${t}: SameSite=None sin Secure` });
    if (!a.includes("secure"))
      h.push(https
        ? { regla: "cookie:secure", severidad: sesion ? "alta" : "media", titulo: `${t}: sin Secure en HTTPS` }
        : { regla: "cookie:secure-local", severidad: "info", titulo: `${t}: sin Secure (en HTTP local es lo esperado; se comprueba en producción, etapa 5)` });
  }
  return h;
}

export async function revisarCabeceras(cliente, sesiones, cfg = {}) {
  const https = cliente.base.startsWith("https://");
  const origen = cfg.origen_ajeno ?? "https://origen-no-permitido.example";
  const hallazgos = [];
  const cookiesSesion = Object.values(sesiones).flatMap((s) => s.cookiesLogin ?? []).filter((c) => SESION.test(c.split("=")[0]));
  const sameSite = cookiesSesion.length > 0 && cookiesSesion.every((c) => /;\s*samesite=(lax|strict)/i.test(c));
  for (const { ruta, sensible } of cfg.rutas_cors ?? []) {
    const pre = await cliente.pedir("OPTIONS", ruta, { cabeceras: { origin: origen, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" } });
    hallazgos.push(...evaluarCors(`${ruta} (preflight)`, pre, origen, sensible, sameSite));
    const simple = await cliente.pedir("GET", ruta, { cabeceras: { origin: origen } });
    hallazgos.push(...evaluarCors(ruta, simple, origen, sensible, sameSite));
  }
  for (const ruta of cfg.rutas_cabeceras ?? []) hallazgos.push(...evaluarCabeceras(ruta, await cliente.pedir("GET", ruta), https));
  for (const s of Object.values(sesiones)) if (s.cookiesLogin?.length) hallazgos.push(...evaluarCookies(`inicio de sesión de ${s.rol}`, s.cookiesLogin, https));
  return hallazgos;
}

/** Límite de intentos: N inicios de sesión fallidos con una cuenta inexistente; se espera un 429 antes de N. */
export async function revisarLimite(cliente, cfg = {}) {
  const hallazgos = [];
  const resumen = [];
  for (const l of cfg.limite ?? []) {
    let en = 0;
    for (let i = 1; i <= (l.intentos ?? 12); i++) {
      const r = await cliente.pedir("POST", l.ruta, { json: l.json });
      if (r.estado === 429) {
        en = i;
        break;
      }
      if (r.estado >= 200 && r.estado < 300) {
        hallazgos.push({ regla: "limite:credenciales", severidad: "alta", titulo: `${l.nombre}: la cuenta «inexistente» de la prueba inició sesión` });
        break;
      }
    }
    resumen.push(`${l.nombre}: ${en ? `429 en el intento ${en}` : `sin 429 en ${l.intentos ?? 12} intentos`}`);
    if (!en) hallazgos.push({ regla: "limite:sin-limite", severidad: l.severidad ?? "media", titulo: `${l.nombre}: sin límite de intentos (${l.intentos ?? 12} fallos seguidos sin HTTP 429)`, reproducir: `POST ${cliente.base}${l.ruta} × ${l.intentos ?? 12}` });
  }
  return { hallazgos, resumen };
}
