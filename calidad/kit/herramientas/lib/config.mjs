/*
 * Carga de la configuración del proyecto (calidad/kit.config.jsonc): JSON con comentarios // y /* *\/ y comas
 * finales. Solo datos, nunca código. La raíz del proyecto es la carpeta que contiene calidad/ (o «raiz» en el archivo).
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** Quita comentarios y comas finales respetando las cadenas. */
export function quitarComentarios(texto) {
  let salida = "";
  let enCadena = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    const sig = texto[i + 1];
    if (enCadena) {
      salida += c;
      if (c === "\\") {
        salida += sig ?? "";
        i++;
      } else if (c === '"') enCadena = false;
      continue;
    }
    if (c === '"') {
      enCadena = true;
      salida += c;
    } else if (c === "/" && sig === "/") {
      while (i < texto.length && texto[i] !== "\n") i++;
      salida += "\n";
    } else if (c === "/" && sig === "*") {
      i += 2;
      while (i < texto.length && !(texto[i] === "*" && texto[i + 1] === "/")) i++;
      i++;
    } else salida += c;
  }
  // comas finales: , seguido de espacios y } o ]
  return salida.replace(/,(\s*[}\]])/g, "$1");
}

export function leerJsonc(ruta) {
  try {
    return JSON.parse(quitarComentarios(readFileSync(ruta, "utf8")));
  } catch (e) {
    throw new Error(`No se pudo leer ${ruta}: ${e.message}`);
  }
}

/** Busca calidad/kit.config.jsonc subiendo desde cwd, o usa la ruta dada. */
export function cargarConfig(ruta) {
  let archivo = ruta ? resolve(ruta) : undefined;
  if (!archivo) {
    let dir = process.cwd();
    for (;;) {
      const candidato = join(dir, "calidad", "kit.config.jsonc");
      if (existsSync(candidato)) {
        archivo = candidato;
        break;
      }
      const arriba = dirname(dir);
      if (arriba === dir) throw new Error("No encuentro calidad/kit.config.jsonc (usa --config <ruta>).");
      dir = arriba;
    }
  }
  const config = leerJsonc(archivo);
  const raiz = resolve(dirname(archivo), config.raiz ?? "..");
  const app = resolve(raiz, config.proyecto?.app ?? ".");
  validar(config);
  return { config, archivo, raiz, app, ruta: (p) => (isAbsolute(p) ? p : resolve(raiz, p)) };
}

function validar(config) {
  const faltan = [];
  if (!config.proyecto?.nombre) faltan.push("proyecto.nombre");
  if (!config.etapa1) faltan.push("etapa1");
  if (faltan.length) throw new Error(`Configuración incompleta: falta ${faltan.join(", ")}`);
}

const ORDEN = ["info", "baja", "media", "alta", "critica"];
export const nivel = (s) => {
  const i = ORDEN.indexOf(s);
  if (i < 0) throw new Error(`Severidad desconocida: ${s}`);
  return i;
};
export const alMenos = (sev, umbral) => nivel(sev) >= nivel(umbral);

/** Comodín sencillo: * dentro de un segmento, ** cualquier cosa. */
export function coincide(patron, texto) {
  const re = patron
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "\u0000")
    .replace(/\*/g, "[^/]*")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${re}$`).test(texto.replace(/\\/g, "/"));
}

/** Una excepción vale si tiene motivo y su fecha de revisión no ha pasado. */
export function excepcionVigente(exc, hoy = new Date()) {
  if (!exc?.motivo) return false;
  if (!exc.revisar) return true;
  return new Date(`${exc.revisar}T23:59:59`) >= hoy;
}
