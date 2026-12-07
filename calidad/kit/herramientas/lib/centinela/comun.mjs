/* Utilidades comunes de los módulos de Centinela. */

/** Lee una ruta con puntos («data.0.documentId») dentro de un objeto. */
export const leerCampo = (obj, ruta) => ruta.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);

/** Sustituye {variable} y {variable.campo} en un texto o en un objeto JSON. Una variable sin valor deja la marca. */
export function sustituir(valor, vars) {
  if (typeof valor === "string") return valor.replace(/\{([\w.]+)\}/g, (m, k) => {
    const v = leerCampo(vars, k);
    return v === undefined ? m : String(v);
  });
  if (Array.isArray(valor)) return valor.map((x) => sustituir(x, vars));
  if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, sustituir(v, vars)]));
  return valor;
}

/**
 * Marca como aceptados los hallazgos con una excepción vigente: { regla, contiene?, motivo, revisar? }.
 * `contiene` es un texto que debe aparecer en el título (por ejemplo la ruta). Caducada (revisar < hoy) no cuenta.
 */
export function aplicarAceptados(hallazgos, aceptados = [], hoy = new Date().toISOString().slice(0, 10)) {
  return hallazgos.map((h) => {
    const e = aceptados.find((a) => a.regla === h.regla && (!a.contiene || h.titulo.includes(a.contiene)) && (!a.revisar || a.revisar >= hoy));
    return e ? { ...h, aceptado: `${e.motivo}${e.revisar ? ` (revisar ${e.revisar})` : ""}` } : h;
  });
}

/** ¿El texto de una respuesta delata una traza de pila o rutas internas? */
export const TRAZA = /\bat (?:async )?[\w.<>$]+ \(|node_modules[\\/]|\/home\/\w+\/|[A-Z]:\\\\?Users\\\\?|SQLITE_ERROR|syntax error at or near|ER_PARSE_ERROR|Knex/;
