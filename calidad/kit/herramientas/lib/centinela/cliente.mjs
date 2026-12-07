/*
 * Cliente HTTP de Centinela. TODA petición pasa por aquí: comprueba la lista de hosts en cada una (también en las URL
 * derivadas de un HAR o de una redirección), no sigue redirecciones, respeta un presupuesto de peticiones y una pausa
 * entre ellas, y guarda un registro (método, ruta, estado, ms) como evidencia. Nunca registra cuerpos ni cabeceras de
 * autorización.
 */
import { setTimeout as esperar } from "node:timers/promises";
import { comprobarObjetivo } from "../hosts.mjs";

export class HostNoPermitido extends Error {}

export class Cliente {
  constructor({ base, permitidos = [], presupuesto = 2000, pausaMs = 20, corteMs = 15_000, agente = "kit-calidad-web/centinela" }) {
    const c = comprobarObjetivo(base, permitidos);
    if (!c.ok) throw new HostNoPermitido(c.motivo);
    this.base = base.replace(/\/+$/, "");
    this.permitidos = permitidos;
    this.presupuesto = presupuesto;
    this.pausaMs = pausaMs;
    this.corteMs = corteMs;
    this.agente = agente;
    this.registro = [];
  }

  url(ruta) {
    return /^https?:\/\//i.test(ruta) ? ruta : this.base + (ruta.startsWith("/") ? ruta : `/${ruta}`);
  }

  /**
   * @param {string} metodo
   * @param {string} ruta  ruta relativa a la base o URL absoluta (se comprueba igual)
   * @param {{ sesion?: {cabeceras?: object}, cabeceras?: object, json?: any, cuerpo?: any }} opciones
   */
  async pedir(metodo, ruta, { sesion, cabeceras = {}, json, cuerpo } = {}) {
    const url = this.url(ruta);
    const c = comprobarObjetivo(url, this.permitidos);
    if (!c.ok) throw new HostNoPermitido(c.motivo);
    if (this.registro.length >= this.presupuesto) throw new Error(`presupuesto de ${this.presupuesto} peticiones agotado`);
    const h = { "user-agent": this.agente, ...(sesion?.cabeceras ?? {}), ...cabeceras };
    let body = cuerpo;
    if (json !== undefined) {
      h["content-type"] = "application/json";
      body = JSON.stringify(json);
    }
    const t0 = performance.now();
    const fila = { metodo, ruta: new URL(url).pathname + new URL(url).search, rol: sesion?.rol ?? "visitante" };
    try {
      const res = await fetch(url, { method: metodo, headers: h, body, redirect: "manual", signal: AbortSignal.timeout(this.corteMs) });
      const texto = await res.text();
      let datos;
      try {
        datos = JSON.parse(texto);
      } catch {
        datos = undefined;
      }
      const r = { estado: res.status, cabeceras: Object.fromEntries([...res.headers].map(([k, v]) => [k.toLowerCase(), v])), cookies: res.headers.getSetCookie(), texto, datos, ms: performance.now() - t0 };
      this.registro.push({ ...fila, estado: r.estado, ms: Math.round(r.ms) });
      return r;
    } catch (e) {
      this.registro.push({ ...fila, estado: 0, ms: Math.round(performance.now() - t0), error: e.name });
      return { estado: 0, error: `${e.name}: ${e.cause?.code ?? e.message}`, cabeceras: {}, cookies: [], texto: "", ms: performance.now() - t0 };
    } finally {
      if (this.pausaMs) await esperar(this.pausaMs);
    }
  }
}

/** Clasifica una respuesta para la matriz: permite (2xx, o 400: pasó la autorización y falló la validación),
 *  niega (401/403), inexistente (404/405), error (5xx o sin respuesta), otro. */
export function clasificar(estado) {
  if (estado >= 200 && estado < 300) return "permite";
  if (estado === 400) return "valida";
  if (estado === 401 || estado === 403) return "niega";
  if (estado === 404 || estado === 405) return "inexistente";
  if (estado === 0 || estado >= 500) return "error";
  return "otro";
}
