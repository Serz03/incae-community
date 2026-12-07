#!/usr/bin/env node
/*
 * E3-HUMO · Humo de solo lectura contra un sitio desplegado (vista previa, beta) o local.
 * E3-SONDEO · El mismo humo programado (cron) con --sonda: si falla, espera y repite; bloquea solo con dos fallos seguidos.
 *
 *   node herramientas/humo.mjs [--objetivo URL] [--sonda] [--espera-min 3] [--salida calidad/informes/humo] [--config ruta]
 *
 * Qué hace: una petición GET por ruta de `etapa3.humo.rutas`, en serie, sin seguir redirecciones, sin cookies, sin
 * formularios ni parámetros inventados. Comprueba estado, texto esperado, tiempo y cabeceras de seguridad.
 * Seguridad: el host tiene que ser localhost o estar en `etapa3.humo.hosts_permitidos` (lo nombra el responsable);
 * si no, se niega sin enviar nada (salida 2). Una redirección a otro host se informa, no se sigue.
 *
 * Salida: 0 pasa · 1 bloquea · 2 error de la herramienta (configuración u objetivo no permitido).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as esperar } from "node:timers/promises";
import { cargarConfig, nivel } from "./lib/config.mjs";
import { construirResultado, escribirInforme } from "./lib/informe.mjs";
import { comprobarObjetivo } from "./lib/hosts.mjs";
import { evaluarRespuesta, CABECERAS_POR_DEFECTO } from "./lib/humo.mjs";
import { infoGit } from "./lib/git.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGO = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const VERSION_KIT = JSON.parse(readFileSync(join(KIT, "package.json"), "utf8")).version;

const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const sonda = args.includes("--sonda");
const ID = sonda ? "E3-SONDEO" : "E3-HUMO";
const { config, raiz, ruta } = cargarConfig(opcion("--config"));
const cfg = config.etapa3?.humo ?? {};
const objetivo = (opcion("--objetivo") ?? process.env.KIT_HUMO_OBJETIVO ?? cfg.objetivo ?? "").replace(/\/+$/, "");
const SALIDA = ruta(opcion("--salida") ?? `calidad/informes/${sonda ? "sonda" : "humo"}`);
const ms_max = cfg.ms_max ?? 5000;
const umbral = nivel(cfg.bloquea_desde ?? "alta");
const inicio = Date.now();

async function terminar(control) {
  const resultado = construirResultado({
    etapa: 3,
    proyecto: config.proyecto.nombre,
    raiz: raiz.replace(/\\/g, "/"),
    controles: [control],
    catalogo: CATALOGO,
    inicio,
    extra: {
      kit: VERSION_KIT,
      ...(await infoGit(raiz)),
      adicional: {
        objetivo,
        no_cubre: [
          "Solo lectura: no envía formularios ni prueba la lógica (eso son E2E y la UAT).",
          "Lo que pasa dentro del navegador (errores de JavaScript): Sentry (E3-ERRORES).",
        ],
      },
    },
  });
  console.log(escribirInforme(resultado, SALIDA));
  process.exit(resultado.veredicto === "pasa" ? 0 : resultado.veredicto === "error" ? 2 : 1);
}

const error = (mensaje) => terminar({ id: ID, estado: "error", hallazgos: [], mensaje, ms: Date.now() - inicio });

if (!objetivo) await error("falta el objetivo (--objetivo, KIT_HUMO_OBJETIVO o etapa3.humo.objetivo)");
const chequeo = comprobarObjetivo(objetivo, cfg.hosts_permitidos ?? []);
if (!chequeo.ok) await error(`[kit] me niego a enviar peticiones: ${chequeo.motivo}`);
if (!Array.isArray(cfg.rutas) || !cfg.rutas.length) await error("etapa3.humo.rutas está vacío");
for (const r of cfg.rutas)
  if (typeof r.ruta !== "string" || !r.ruta.startsWith("/") || r.ruta.startsWith("//"))
    await error(`ruta no válida en etapa3.humo.rutas: ${JSON.stringify(r.ruta)} (debe empezar por una sola /)`);

async function pedir(r) {
  const url = objetivo + r.ruta;
  const t0 = performance.now();
  try {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": `kit-calidad-web/${VERSION_KIT} (humo)` },
      signal: AbortSignal.timeout(cfg.ms_corte ?? 30_000),
    });
    const cuerpo = await res.text();
    return {
      estado: res.status,
      cabeceras: Object.fromEntries([...res.headers].map(([k, v]) => [k.toLowerCase(), v])),
      cuerpo,
      ms: performance.now() - t0,
      redireccion: res.headers.get("location") ?? undefined,
    };
  } catch (e) {
    return { error: `${e.name}: ${e.cause?.code ?? e.message}`, ms: performance.now() - t0 };
  }
}

async function pasada() {
  const hallazgos = [];
  const tiempos = [];
  for (const r of cfg.rutas) {
    const resp = await pedir(r);
    tiempos.push(`${r.ruta} ${resp.error ? "—" : resp.estado} ${Math.round(resp.ms)} ms`);
    for (const h of evaluarRespuesta(r, resp, { ms_max, cabeceras: cfg.cabeceras ?? CABECERAS_POR_DEFECTO }))
      hallazgos.push({ ...h, bloquea: nivel(h.severidad) >= umbral, reproducir: `curl -sI ${objetivo}${r.ruta}` });
    await esperar(200);
  }
  return { hallazgos, tiempos };
}

let { hallazgos, tiempos } = await pasada();
let nota = "";
if (sonda && hallazgos.some((h) => h.bloquea)) {
  const min = Number(opcion("--espera-min") ?? cfg.espera_min ?? 3);
  console.error(`[humo] primera pasada con fallos; repito en ${min} min (bloquea solo si falla dos veces seguidas)`);
  const primera = hallazgos.filter((h) => h.bloquea).map((h) => h.titulo).join("; ");
  await esperar(min * 60_000);
  ({ hallazgos, tiempos } = await pasada());
  if (!hallazgos.some((h) => h.bloquea)) {
    hallazgos.push({ regla: "humo:recuperado", severidad: "info", bloquea: false, titulo: "falló una vez y se recuperó al repetir", evidencia: primera });
    nota = " · recuperado en el segundo intento";
  } else nota = " · falló dos veces seguidas";
}
await terminar({ id: ID, estado: "hecho", hallazgos, mensaje: `${cfg.rutas.length} rutas${nota} · ${tiempos.join(" · ")}`, ms: Date.now() - inicio });
