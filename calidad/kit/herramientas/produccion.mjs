#!/usr/bin/env node
/*
 * Etapa 5 · Sitio publicado, SOLO LECTURA (modo pasivo). Lo que vería cualquier visitante:
 *   E5-HUMO       un GET por ruta de `etapa5.rutas` (o las del humo de la etapa 3): estado, texto, tiempo
 *   E5-CABECERAS  cabeceras de seguridad, HSTS, cookies (Secure, HttpOnly, SameSite), certificado y versión de TLS,
 *                 redirección de http:// a https://
 * Sin formularios, sin parámetros inventados, sin ataques, sin inicios de sesión. Una pasada: unas pocas peticiones.
 *
 *   node herramientas/produccion.mjs [--objetivo https://...] [--salida calidad/informes/produccion] [--config ruta]
 *
 * Seguridad: el host tiene que estar en `etapa5.hosts_permitidos` (lo nombra el responsable: es su sitio) o ser
 * localhost; si no, se niega sin conectar. Nunca la API del backend de terceros (Render).
 * No bloquea una publicación (ya ocurrió): sale con 1 para que Actions avise y el aviso propone revisar o revertir.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as esperar } from "node:timers/promises";
import { cargarConfig, nivel } from "./lib/config.mjs";
import { construirResultado, escribirInforme } from "./lib/informe.mjs";
import { comprobarObjetivo } from "./lib/hosts.mjs";
import { infoGit } from "./lib/git.mjs";
import { evaluarRespuesta, CABECERAS_POR_DEFECTO } from "./lib/humo.mjs";
import { evaluarCabeceras, evaluarCookies } from "./lib/centinela/cabeceras.mjs";
import { evaluarTls, evaluarHsts, evaluarRedireccion, leerTls } from "./lib/produccion.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGO = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const VERSION_KIT = JSON.parse(readFileSync(join(KIT, "package.json"), "utf8")).version;
const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const { config, raiz, ruta } = cargarConfig(opcion("--config"));
const cfg = config.etapa5 ?? {};
const objetivo = (opcion("--objetivo") ?? process.env.KIT_PRODUCCION_URL ?? cfg.objetivo ?? "").replace(/\/+$/, "");
const SALIDA = ruta(opcion("--salida") ?? "calidad/informes/produccion");
const umbral = nivel(cfg.avisa_desde ?? "media");
const inicio = Date.now();
const GIT = await infoGit(raiz);
const controles = [];

function terminar() {
  const resultado = construirResultado({
    etapa: 5, proyecto: config.proyecto.nombre, raiz: raiz.replace(/\\/g, "/"), controles, catalogo: CATALOGO, inicio,
    extra: {
      kit: VERSION_KIT, ...GIT,
      adicional: {
        objetivo,
        secciones: controles.some((c) => c.hallazgos?.some((h) => h.bloquea)) ? [{
          titulo: "Qué hacer",
          md: "Es un **aviso**, no un bloqueo: la versión ya está publicada. Si el fallo apareció con el último despliegue, " +
            "revertir a la versión anterior en el alojamiento y abrir un hallazgo; si es del alojamiento (certificado, " +
            "cabeceras del proxy), corregirlo allí. Repetir con «Run workflow» para confirmar.",
        }] : [],
        no_cubre: ["Pruebas activas (ataques, autorización, carga): nunca en producción; están en la etapa 4.", "Lo que solo ve un usuario con sesión."],
      },
    },
  });
  console.log(escribirInforme(resultado, SALIDA));
  process.exit(resultado.veredicto === "pasa" ? 0 : resultado.veredicto === "error" ? 2 : 1);
}
const marcar = (id, hallazgos, mensaje, t0) => controles.push({ id, estado: "hecho", hallazgos: hallazgos.map((h) => ({ ...h, bloquea: nivel(h.severidad) >= umbral })), mensaje, ms: Date.now() - t0 });

if (!objetivo) {
  controles.push({ id: "E5-HUMO", estado: "error", hallazgos: [], mensaje: "falta el objetivo (--objetivo, KIT_PRODUCCION_URL o etapa5.objetivo)", ms: 0 });
  terminar();
}
const chequeo = comprobarObjetivo(objetivo, cfg.hosts_permitidos ?? []);
if (!chequeo.ok) {
  controles.push({ id: "E5-HUMO", estado: "error", hallazgos: [], mensaje: `[kit] me niego a conectar: ${chequeo.motivo}`, ms: 0 });
  terminar();
}
const url = new URL(objetivo);
const https = url.protocol === "https:";
const rutas = cfg.rutas ?? config.etapa3?.humo?.rutas ?? [{ ruta: "/" }];

async function pedir(destino) {
  const t0 = performance.now();
  try {
    const res = await fetch(destino, { redirect: "manual", headers: { "user-agent": `kit-calidad-web/${VERSION_KIT} (produccion, solo lectura)` }, signal: AbortSignal.timeout(cfg.ms_corte ?? 30_000) });
    const cuerpo = await res.text();
    return { estado: res.status, cabeceras: Object.fromEntries([...res.headers].map(([k, v]) => [k.toLowerCase(), v])), cookies: res.headers.getSetCookie(), cuerpo, ms: performance.now() - t0, redireccion: res.headers.get("location") ?? undefined };
  } catch (e) {
    return { error: `${e.name}: ${e.cause?.code ?? e.message}`, ms: performance.now() - t0, cookies: [] };
  }
}

// E5-HUMO
let t0 = Date.now();
const respuestas = {};
const humo = [];
for (const r of rutas) {
  if (typeof r.ruta !== "string" || !r.ruta.startsWith("/") || r.ruta.startsWith("//")) continue;
  respuestas[r.ruta] = await pedir(objetivo + r.ruta);
  humo.push(...evaluarRespuesta(r, respuestas[r.ruta], { ms_max: cfg.ms_max ?? 5000, cabeceras: cfg.cabeceras ?? CABECERAS_POR_DEFECTO }).filter((h) => h.regla !== "humo:cabecera" && h.regla !== "humo:x-powered-by"));
  await esperar(300);
}
marcar("E5-HUMO", humo, `${rutas.length} rutas`, t0);

// E5-CABECERAS (las de página van aquí y no en el humo, para no contarlas dos veces)
t0 = Date.now();
const cab = [];
const portada = respuestas["/"] ?? Object.values(respuestas)[0];
if (portada && !portada.error) {
  for (const h of evaluarRespuesta({ ruta: "/" }, portada, { cabeceras: cfg.cabeceras ?? CABECERAS_POR_DEFECTO })) if (h.regla === "humo:cabecera") cab.push(h);
  // nosniff ya está en la lista de cabeceras de página; HSTS se evalúa aparte con su duración
  cab.push(...evaluarCabeceras("/", portada, https).filter((h) => h.regla !== "cabecera:hsts" && h.regla !== "cabecera:nosniff"));
  if (https) cab.push(...evaluarHsts("/", portada.cabeceras["strict-transport-security"]));
}
// Cada cookie una vez (la misma puede llegar en todas las rutas)
const cookies = [...new Map(Object.values(respuestas).flatMap((r) => r.cookies ?? []).map((c) => [c.split("=")[0], c])).values()];
cab.push(...evaluarCookies("sitio publicado", cookies, https));
if (https) {
  const puerto = Number(url.port || 443);
  cab.push(...evaluarTls(url.hostname, await leerTls(url.hostname, puerto), { dias_minimos: cfg.dias_minimos_certificado ?? 21 }));
  if (!url.port) cab.push(...evaluarRedireccion(url.hostname, await pedir(`http://${url.hostname}/`)));
} else cab.push({ regla: "https:ausente", severidad: url.hostname === "127.0.0.1" || url.hostname === "localhost" ? "info" : "alta", titulo: `${objetivo} no usa HTTPS` });
marcar("E5-CABECERAS", cab, https ? "cabeceras, cookies, TLS y redirección" : "cabeceras y cookies (sin HTTPS)", t0);
terminar();
