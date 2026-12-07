/*
 * E4-AUTHZ · Matriz de autorización por rol. Para cada entrada de la política y cada rol, una petición con la sesión
 * del rol; el resultado se clasifica (permite / niega / ...) y se compara con lo esperado.
 *
 * Entrada de la política:
 *   { nombre, metodo, ruta, json?, espera: { "<rol>" | "*": "permite" | "niega" }, limpiar?: { metodo, ruta } }
 *   - ruta y json admiten {variable} (ver `variables` en la configuración) y {creado} (documentId devuelto al crear,
 *     solo en `limpiar`).
 *   - limpiar: se ejecuta con la misma sesión solo si la petición se permitió (deshace la creación).
 * Desviaciones:
 *   esperaba niega y se permite (2xx) o llega a validar (400: ya pasó el control de acceso) → alta, bloquea
 *   esperaba permite y se niega → media (política desactualizada o regresión funcional)
 *   5xx o sin respuesta → media
 */
import { clasificar } from "./cliente.mjs";
import { leerCampo, sustituir } from "./comun.mjs";

export function esperado(entrada, rol) {
  return entrada.espera?.[rol] ?? entrada.espera?.["*"];
}

/** Función pura: compara lo esperado con la clase obtenida. Devuelve un hallazgo o null. */
export function evaluarCelda(entrada, rol, espera, estado) {
  const clase = clasificar(estado);
  const base = { control: "E4-AUTHZ", evidencia: `${entrada.metodo} ${entrada.ruta} como ${rol}: HTTP ${estado} (${clase}); se esperaba ${espera}` };
  if (espera === "niega" && (clase === "permite" || clase === "valida"))
    return { ...base, regla: "authz:acceso-indebido", severidad: "alta", titulo: `${entrada.nombre}: ${rol} obtiene acceso (HTTP ${estado})` };
  if (espera === "permite" && (clase === "niega" || clase === "inexistente"))
    return { ...base, regla: "authz:denegacion-inesperada", severidad: "media", titulo: `${entrada.nombre}: ${rol} no tiene acceso (HTTP ${estado}) y la política dice que sí` };
  if (clase === "error")
    return { ...base, regla: "authz:error-servidor", severidad: "media", titulo: `${entrada.nombre}: error del servidor como ${rol} (HTTP ${estado})` };
  return null;
}

export async function resolverVariables(cliente, definiciones = {}, sesiones = {}) {
  const vars = {};
  const fallos = [];
  for (const [nombre, d] of Object.entries(definiciones)) {
    const r = await cliente.pedir("GET", d.ruta, { sesion: d.rol ? sesiones[d.rol] : undefined });
    const v = leerCampo(r.datos, d.campo);
    if (v === undefined) fallos.push(`variable ${nombre}: ${d.ruta} → HTTP ${r.estado}, sin ${d.campo}`);
    else vars[nombre] = v;
  }
  return { vars, fallos };
}

const ICONO = { permite: "✔", valida: "✔ (400)", niega: "✖", inexistente: "✖ (404)", error: "⚠", otro: "?" };

export async function matrizAutorizacion(cliente, { politica, sesiones, vars }) {
  const hallazgos = [];
  const roles = Object.keys(sesiones);
  const filas = [];
  for (const entrada of politica) {
    const celdas = [];
    for (const rol of roles) {
      const espera = esperado(entrada, rol);
      if (!espera) {
        celdas.push("—");
        continue;
      }
      const ruta = sustituir(entrada.ruta, vars);
      if (/\{[\w.]+\}/.test(ruta)) {
        celdas.push("sin datos");
        continue;
      }
      const r = await cliente.pedir(entrada.metodo, ruta, { sesion: sesiones[rol], json: entrada.json ? sustituir(entrada.json, vars) : undefined });
      const h = evaluarCelda({ ...entrada, ruta }, rol, espera, r.estado);
      if (h) hallazgos.push({ ...h, reproducir: `${entrada.metodo} ${cliente.base}${ruta} (sesión de ${rol})` });
      const clase = clasificar(r.estado);
      celdas.push(`${ICONO[clase]}${h ? " ❗" : ""}`);
      if (entrada.limpiar && clase === "permite") {
        const creado = leerCampo(r.datos, entrada.limpiar.campo ?? "data.documentId");
        if (creado !== undefined) await cliente.pedir(entrada.limpiar.metodo ?? "DELETE", sustituir(entrada.limpiar.ruta, { ...vars, creado }), { sesion: sesiones[rol] });
      }
    }
    filas.push(`| ${entrada.nombre} | \`${entrada.metodo} ${entrada.ruta}\` | ${celdas.join(" | ")} |`);
  }
  const md = [
    `Leyenda: ✔ permitido · ✖ denegado · ❗ distinto de la política · — fuera de la política.`,
    "",
    `| Caso | Petición | ${roles.join(" | ")} |`,
    `|---|---|${roles.map(() => "---").join("|")}|`,
    ...filas,
  ].join("\n");
  return { hallazgos, md };
}
