#!/usr/bin/env node
/*
 * E2-ZAPB · OWASP ZAP baseline (pasivo: araña + reglas pasivas, sin ataques) contra el sitio en ejecución.
 * Etapa 4 usará el mismo ejecutor con --modo completo (zap-full-scan.py, con ataques).
 *
 *   node herramientas/zap.mjs [--objetivo http://127.0.0.1:3100] [--modo baseline|completo]
 *                             [--informe-zap zap.json] [--salida calidad/informes/zap] [--config ruta]
 *
 * Seguridad: el objetivo tiene que estar en la lista de hosts permitidos (localhost + etapa2.zap.hosts_permitidos);
 * si no, se niega antes de lanzar nada (salida 2). La imagen se fija por digest en la configuración.
 * Con --informe-zap no ejecuta ZAP: solo analiza un JSON ya generado (para pruebas y para reanalizar).
 *
 * Salida: 0 pasa · 1 bloquea (hallazgo >= bloquea_desde sin excepción vigente) · 2 error de la herramienta.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cargarConfig } from "./lib/config.mjs";
import { ejecutar, cola } from "./lib/proceso.mjs";
import { argumentosZap, configZap, presupuestoZap } from "./lib/zap.mjs";
import { construirResultado, escribirInforme } from "./lib/informe.mjs";
import { hallazgosZap } from "./lib/analizar.mjs";
import { comprobarObjetivo } from "./lib/hosts.mjs";
import { infoGit } from "./lib/git.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGO = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const VERSION_KIT = JSON.parse(readFileSync(join(KIT, "package.json"), "utf8")).version;

const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const { config, raiz, ruta } = cargarConfig(opcion("--config"));
const modo = opcion("--modo") ?? "baseline";
// El escaneo completo (etapa 4) usa etapa4.zap; lo que no defina lo hereda de etapa2.zap, y las excepciones se suman
const cfg = configZap(config, modo);
const ID = modo === "completo" ? "E4-ZAPF" : "E2-ZAPB";
const objetivo = opcion("--objetivo") ?? process.env.KIT_ZAP_OBJETIVO ?? cfg.objetivo;
const SALIDA = ruta(opcion("--salida") ?? `calidad/informes/${modo === "completo" ? "zap-completo" : "zap"}`);
const inicio = Date.now();
const GIT = await infoGit(raiz);

function terminar(control) {
  const resultado = construirResultado({
    etapa: modo === "completo" ? 4 : 2,
    proyecto: config.proyecto.nombre,
    raiz: raiz.replace(/\\/g, "/"),
    controles: [control],
    catalogo: CATALOGO,
    inicio,
    extra: {
      kit: VERSION_KIT,
      ...GIT,
      adicional: {
        objetivo,
        imagen: cfg.imagen,
        no_cubre: [
          modo === "baseline"
            ? "Solo análisis pasivo: no envía ataques (inyecciones, XSS reflejado). Eso es el escaneo completo de la etapa 4."
            : "Lo que la araña no alcanza (formularios con sesión, rutas sin enlace) y la lógica de negocio.",
          "Autorización por rol en la API (Centinela, etapa 4).",
          "Configuración del alojamiento real: cabeceras que añada Render/Vercel solo se ven en la etapa 5.",
        ],
      },
    },
  });
  console.log(escribirInforme(resultado, SALIDA));
  process.exit(resultado.veredicto === "pasa" ? 0 : resultado.veredicto === "error" ? 2 : 1);
}

const ALTERNATIVA = "ZAP con Java 17+ sin Docker (zap.sh -cmd -quickurl), o la Action oficial zaproxy/action-baseline";
const error = (mensaje, alternativa = ALTERNATIVA) =>
  terminar({ id: ID, estado: "error", hallazgos: [], mensaje, ms: Date.now() - inicio, ...(alternativa ? { alternativa } : {}) });

if (!objetivo) error("falta el objetivo (--objetivo o etapa2.zap.objetivo)");
const chequeo = comprobarObjetivo(objetivo, cfg.hosts_permitidos ?? []);
if (!chequeo.ok) error(`[kit] me niego a escanear: ${chequeo.motivo}`, null);

let informeZap = opcion("--informe-zap");
let log = "";
if (!informeZap) {
  if (!cfg.imagen || !/@sha256:[0-9a-f]{64}$/.test(cfg.imagen)) error("etapa2.zap.imagen debe fijarse por digest (…@sha256:<64 hex>)");
  mkdirSync(SALIDA, { recursive: true });
  // El usuario de la imagen (zap, uid 1000) tiene que poder escribir en la carpeta montada
  chmodSync(SALIDA, 0o777);
  const nombre = `kit-zap-${process.pid}-${Date.now()}`;
  const r = await ejecutar("docker", argumentosZap({ modo, cfg, objetivo, salida: SALIDA, nombre }), {
    log: join(SALIDA, "zap.log"),
    tiempoMax: presupuestoZap(cfg).max * 60_000,
    // Matar el cliente de Docker no para el contenedor: se elimina por su nombre
    alAgotar: () => ejecutar("docker", ["rm", "-f", nombre], { tiempoMax: 60_000 }),
  });
  log = r.salida;
  // zap-baseline: 0 ok, 1 FAIL, 2 WARN (con -I no cuentan), 3 error de ZAP
  if (r.codigo === 3 || r.codigo === 127 || !existsSync(join(SALIDA, "zap.json")))
    error(`ZAP no terminó (código ${r.codigo}). Alternativa sin Docker: ZAP con Java 17+ (zap.sh -cmd). Últimas líneas:\n${cola(log, 15)}`);
  informeZap = join(SALIDA, "zap.json");
}

let zap;
try {
  zap = JSON.parse(readFileSync(informeZap, "utf8"));
} catch (e) {
  error(`no se pudo leer el JSON de ZAP: ${e.message}`);
}
const hallazgos = hallazgosZap(zap, { bloquea_desde: cfg.bloquea_desde ?? "media", aceptados: cfg.aceptados ?? [] }).map((h) => ({
  ...h,
  reproducir: `docker run --rm --network host ${cfg.imagen ?? "<imagen>"} ${modo === "completo" ? "zap-full-scan.py" : "zap-baseline.py"} -t ${objetivo}`,
}));
const urls = (zap.site ?? []).reduce((n, s) => n + new Set((s.alerts ?? []).flatMap((a) => (a.instances ?? []).map((i) => i.uri))).size, 0);
terminar({ id: ID, estado: "hecho", hallazgos, mensaje: `${zap["@version"] ? `ZAP ${zap["@version"]} · ` : ""}${urls} URL con alertas${modo === "completo" ? ` · ataque con tope de ${presupuestoZap(cfg).ataque} min (${presupuestoZap(cfg).regla} por regla)` : ""}`, ms: Date.now() - inicio });
