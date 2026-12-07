/*
 * E4-REPLAY · Repite con otros roles las peticiones grabadas por Playwright (HAR) mientras un rol con permisos usaba
 * la aplicación (por ejemplo el editor en el panel). Si un rol menor recibe exactamente la misma respuesta, la
 * autorización se apoya solo en que la interfaz no muestra el botón: hallazgo alto (ASVS V8.2.2, WSTG-ATHZ-04).
 *
 * Seguridad: cada URL del HAR pasa por la lista de hosts del cliente; las que no están se cuentan y no se envían.
 * Por defecto solo se repiten GET (sin efectos). Se quitan Authorization, Cookie y las cabeceras de transporte.
 *
 * Configuración (etapa4.centinela.replay):
 *   har, rol_grabado, roles (los que se prueban), metodos ["GET"], excluir [regex de ruta],
 *   publicas [regex de ruta: rutas que cualquier rol puede leer y no cuentan]
 *   compartidas { "<rol>": [regex de ruta] }: lo que ese rol también puede leer por diseño (p. ej. la configuración
 *                de pantallas que ve cualquier usuario del panel); cada lista se justifica en la configuración
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { comprobarObjetivo } from "../hosts.mjs";

const QUITAR = new Set(["authorization", "cookie", "host", "content-length", "connection", "accept-encoding", "origin", "referer"]);
const huella = (t) => createHash("sha256").update(t ?? "").digest("hex").slice(0, 16);

/** Peticiones únicas del HAR que se pueden repetir. Función pura. */
export function entradasHar(har, { permitidos = [], metodos = ["GET"], excluir = [] } = {}) {
  const vistas = new Set();
  const fuera = new Set();
  const lista = [];
  for (const e of har?.log?.entries ?? []) {
    const { method, url, headers = [] } = e.request ?? {};
    if (!metodos.includes(method)) continue;
    const st = e.response?.status ?? 0;
    if (st < 200 || st >= 300) continue;
    if (!comprobarObjetivo(url, permitidos).ok) {
      fuera.add(new URL(url).host);
      continue;
    }
    const u = new URL(url);
    const clave = `${method} ${u.pathname}${u.search}`;
    if (vistas.has(clave) || excluir.some((x) => new RegExp(x).test(u.pathname))) continue;
    vistas.add(clave);
    const cab = Object.fromEntries(headers.filter((h) => !h.name.startsWith(":") && !QUITAR.has(h.name.toLowerCase())).map((h) => [h.name.toLowerCase(), h.value]));
    lista.push({ metodo: method, url, ruta: `${u.pathname}${u.search}`, cabeceras: cab, cuerpo: e.request.postData?.text, huellaOriginal: e.response?.content?.text ? huella(e.response.content.text) : undefined });
  }
  return { lista, fuera: [...fuera] };
}

export function evaluarRepeticion(entrada, rol, rolGrabado, r, original, publicas = [], compartidas = {}) {
  const ruta = entrada.ruta.split("?")[0];
  if ([...publicas, ...(compartidas[rol] ?? [])].some((x) => new RegExp(x).test(ruta))) return null;
  if (r.estado < 200 || r.estado >= 300) return null;
  const igual = original !== undefined && huella(r.texto) === original;
  return igual
    ? { regla: "replay:misma-respuesta", severidad: "alta", titulo: `${entrada.metodo} ${entrada.ruta.split("?")[0]}: ${rol} recibe lo mismo que ${rolGrabado}`, evidencia: `${entrada.ruta} · HTTP ${r.estado} · cuerpo idéntico` }
    : { regla: "replay:acceso-parcial", severidad: "info", titulo: `${entrada.metodo} ${entrada.ruta.split("?")[0]}: ${rol} obtiene HTTP ${r.estado} con otra respuesta (¿filtrado por condición?)`, evidencia: entrada.ruta };
}

export async function repetirHar(cliente, sesiones, cfg = {}, ruta) {
  if (!ruta || !existsSync(ruta)) return { error: `no existe el HAR ${ruta ?? "(sin ruta)"}; se graba con la prueba de Playwright del proyecto` };
  const har = JSON.parse(readFileSync(ruta, "utf8"));
  const { lista, fuera } = entradasHar(har, { permitidos: cliente.permitidos, metodos: cfg.metodos ?? ["GET"], excluir: cfg.excluir ?? [] });
  const rolGrabado = cfg.rol_grabado ?? "editor";
  const hallazgos = [];
  for (const e of lista) {
    // La respuesta de referencia se vuelve a pedir con el rol grabado: el HAR puede no traer el cuerpo
    const ref = await cliente.pedir(e.metodo, e.ruta, { sesion: sesiones[rolGrabado], cabeceras: e.cabeceras, cuerpo: e.cuerpo });
    if (ref.estado < 200 || ref.estado >= 300) continue;
    // Las rutas de una SPA devuelven la misma página HTML a cualquiera: lo que importa es la API que llama después
    if ((ref.cabeceras["content-type"] ?? "").startsWith("text/html")) continue;
    for (const rol of cfg.roles ?? []) {
      if (!sesiones[rol]) continue;
      const r = await cliente.pedir(e.metodo, e.ruta, { sesion: sesiones[rol], cabeceras: e.cabeceras, cuerpo: e.cuerpo });
      const h = evaluarRepeticion(e, rol, rolGrabado, r, huella(ref.texto), cfg.publicas ?? [], cfg.compartidas ?? {});
      if (h) hallazgos.push({ ...h, reproducir: `${e.metodo} ${cliente.base}${e.ruta} con la sesión de ${rol}` });
    }
  }
  return { hallazgos, resumen: `${lista.length} peticiones únicas del HAR repetidas con ${(cfg.roles ?? []).join(", ")}${fuera.length ? ` · ${fuera.length} hosts fuera de la lista, no enviados: ${fuera.join(", ")}` : ""}` };
}
