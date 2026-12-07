#!/usr/bin/env node
/*
 * Etapa 1 · Cada cambio (PR): lint, tipos, compilación, pruebas unitarias, vulnerabilidades, licencias, SBOM,
 * SAST, secretos y Actions fijadas. Escribe el informe en <raiz>/calidad/informes/etapa1/.
 *
 *   node calidad/kit/herramientas/etapa1.mjs [--config ruta] [--solo E1-LINT,E1-SAST] [--base origin/main]
 *
 * Código de salida: 0 pasa · 1 bloquea · 2 alguna herramienta no pudo ejecutarse (también bloquea).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { cargarConfig } from "./lib/config.mjs";
import { cola, ejecutar } from "./lib/proceso.mjs";
import { construirResultado, escribirInforme } from "./lib/informe.mjs";
import { hallazgosActions, hallazgosLicencias, hallazgosSast, hallazgosSecretos, hallazgosVulnerabilidades } from "./lib/analizar.mjs";
import { rutaBinario } from "./binarios.mjs";
import { sbomDesdeLockfile } from "./lib/sbom.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGO = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const VERSION_KIT = JSON.parse(readFileSync(join(KIT, "package.json"), "utf8")).version;

const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const { config, raiz, app, ruta } = cargarConfig(opcion("--config"));
const e1 = config.etapa1;
const solo = opcion("--solo")?.split(",");
const base = opcion("--base") ?? process.env.KIT_BASE;
const SALIDA = ruta(opcion("--salida") ?? "calidad/informes/etapa1");
const LOGS = join(SALIDA, "logs");
mkdirSync(LOGS, { recursive: true });

const inicio = Date.now();
const resultados = [];
const quiere = (id) => !solo || solo.includes(id);
const git = async (...a) => (await ejecutar("git", a, { cwd: raiz })).salida.trim();

/** Control que ejecuta un comando del proyecto: pasa si sale con 0. */
async function comando(id, cmd, extra = async () => ({})) {
  if (!quiere(id)) return;
  if (!cmd) return resultados.push({ id, estado: "omitido", hallazgos: [], mensaje: "sin comando en la configuración", ms: 0 });
  process.stderr.write(`[etapa1] ${id}: ${cmd}\n`);
  const r = await ejecutar(cmd, [], { cwd: app, shell: true, log: join(LOGS, `${id}.log`) });
  const fallo = r.codigo !== 0;
  const hallazgos = fallo
    ? [{ regla: `${id}-fallo`, severidad: "alta", titulo: `«${cmd}» terminó con código ${r.codigo}`, evidencia: cola(r.salida), reproducir: `cd ${relative(raiz, app) || "."} && ${cmd}`, bloquea: true }]
    : [];
  const mas = await extra(r);
  resultados.push({ id, estado: "hecho", fallo, ms: r.ms, hallazgos: [...hallazgos, ...(mas.hallazgos ?? [])], ...mas.datos });
}

/** Control con herramienta externa: si el binario no está o no arranca, estado error con alternativa. */
async function herramienta(id, alternativa, fn) {
  if (!quiere(id)) return;
  process.stderr.write(`[etapa1] ${id}\n`);
  const t = Date.now();
  try {
    const r = await fn();
    resultados.push({ id, estado: "hecho", ms: Date.now() - t, ...r });
  } catch (e) {
    resultados.push({ id, estado: "error", ms: Date.now() - t, hallazgos: [], mensaje: e.message.slice(0, 600), alternativa });
  }
}

// ---- 1. Lint, tipos, unitarias, compilación ----
const cmds = e1.comandos ?? {};
await comando("E1-LINT", cmds.lint);
await comando("E1-TIPOS", cmds.tipos);
await comando("E1-UNIT", cmds.unitarias, async () => {
  const resumen = e1.cobertura?.resumen && ruta(e1.cobertura.resumen);
  if (!resumen || !existsSync(resumen)) return {};
  const lineas = JSON.parse(readFileSync(resumen, "utf8")).total?.lines?.pct;
  const minimo = e1.cobertura?.lineas_minimo;
  const hallazgos =
    minimo != null && lineas < minimo
      ? [{ regla: "cobertura", severidad: "alta", titulo: `Cobertura de líneas ${lineas}% por debajo del mínimo ${minimo}%`, bloquea: true }]
      : [];
  return { hallazgos, datos: { cobertura_lineas: lineas } };
});
await comando("E1-BUILD", cmds.build);

// ---- 2. OSV-Scanner: vulnerabilidades y licencias en una sola pasada ----
let osvPorLock = null;
async function osv() {
  if (osvPorLock) return osvPorLock;
  const exe = await rutaBinario("osv-scanner", { silencioso: true });
  const licencias = (e1.licencias?.permitidas ?? []).join(",");
  osvPorLock = [];
  for (const lock of e1.lockfiles ?? ["package-lock.json"]) {
    const archivo = ruta(lock);
    const salida = join(SALIDA, `osv-${lock.replace(/[\\/]/g, "_")}.json`);
    const r = await ejecutar(exe, ["scan", "source", "--lockfile", archivo, ...(licencias ? [`--licenses=${licencias}`] : []), "--format", "json", "--output-file", salida], {
      log: join(LOGS, "osv.log"),
    });
    // 0: nada · 1: hallazgos · 128: sin paquetes · >128: error
    if (r.codigo > 1 || !existsSync(salida)) throw new Error(`osv-scanner terminó con código ${r.codigo}: ${cola(r.salida, 6)}`);
    osvPorLock.push({ lock: archivo, datos: JSON.parse(readFileSync(salida, "utf8")) });
  }
  return osvPorLock;
}
let recomendaciones = [];
await herramienta("E1-VULN", "npm audit --json (misma base GHSA, sin MAL-)", async () => {
  const hallazgos = [];
  for (const { lock, datos } of await osv()) {
    const r = hallazgosVulnerabilidades(datos, e1.vulnerabilidades, lock);
    hallazgos.push(...r.hallazgos);
    recomendaciones.push(...r.recomendaciones);
  }
  return { hallazgos, recomendaciones };
});
await herramienta("E1-LIC", "npx license-checker-rseidelsohn --onlyAllow", async () => {
  if (!e1.licencias?.permitidas?.length) return { hallazgos: [], mensaje: "sin lista de licencias" };
  const hallazgos = [];
  for (const { lock, datos } of await osv()) hallazgos.push(...hallazgosLicencias(datos, e1.licencias, lock));
  const resumen = (await osv()).flatMap((x) => x.datos.license_summary ?? []);
  return { hallazgos, resumen_licencias: resumen };
});

// ---- 3. SBOM ----
await herramienta("E1-SBOM", "npm sbom --sbom-format cyclonedx --package-lock-only", async () => {
  // SBOM desde el lockfile (igual en Windows y Linux); npm ls comprueba que el lockfile sea coherente
  // Un SBOM por la aplicación: el primer lockfile de la configuración
  const lockfile = ruta((e1.lockfiles ?? ["package-lock.json"])[0]);
  const sbom = sbomDesdeLockfile(JSON.parse(readFileSync(lockfile, "utf8")));
  const destino = join(SALIDA, "sbom.cdx.json");
  writeFileSync(destino, JSON.stringify(sbom, null, 2));
  const hallazgos = [];
  // stdout y stderr llegan mezclados: los problemas se leen de las líneas «npm error invalid|missing|…»
  const ls = await ejecutar("npm ls --all --package-lock-only", [], { cwd: dirname(lockfile), shell: true, log: join(LOGS, "E1-SBOM-npm-ls.log") });
  let problemas = [...new Set(ls.salida.split(/\r?\n/).map((x) => x.match(/^npm (?:error|ERR!) ((?:invalid|missing|extraneous|peer dep missing):.*)$/)?.[1]).filter(Boolean))];
  if (ls.codigo !== 0 && !problemas.length) problemas = [cola(ls.salida, 4)];
  if (problemas.length)
    hallazgos.push({
      regla: "lockfile-incoherente",
      severidad: "baja",
      titulo: `El lockfile no es coherente según npm (${problemas.length} problema${problemas.length > 1 ? "s" : ""}); npm sbom fallaría`,
      archivo: lockfile,
      // sin la ruta local de node_modules
      evidencia: problemas.slice(0, 10).map((p) => p.replace(/\s+(?:[A-Za-z]:\\|\/)\S*$/, "")).join("\n"),
      reproducir: "npm ls --all --package-lock-only",
      referencias: ["https://docs.npmjs.com/cli/commands/npm-ls"],
      bloquea: false,
    });
  return { hallazgos, sbom: relative(raiz, destino).replace(/\\/g, "/"), componentes: sbom.components.length };
});

// ---- 4. SAST ----
await herramienta("E1-SAST", "semgrep CE con las mismas reglas (pip install semgrep)", async () => {
  const exe = await rutaBinario("opengrep", { silencioso: true });
  const s = e1.sast ?? {};
  const reglas = [join(KIT, "reglas", "opengrep", "web.yml"), ...(s.reglas_extra ?? []).map(ruta)];
  const rutas = (s.rutas ?? [config.proyecto.app ?? "."]).map((p) => relative(raiz, ruta(p)) || ".");
  const excluir = ["node_modules", ".next", "calidad/kit", "calidad/informes", ...(s.excluir ?? [])];
  const r = await ejecutar(exe, ["scan", ...reglas.flatMap((c) => ["--config", c]), ...excluir.flatMap((e) => ["--exclude", e]), "--json", "--quiet", ...rutas], {
    cwd: raiz,
    log: join(LOGS, "opengrep.log"),
  });
  const inicioJson = r.salida.indexOf("{");
  if (inicioJson < 0) throw new Error(`opengrep sin salida JSON (código ${r.codigo}): ${cola(r.salida, 6)}`);
  const datos = JSON.parse(r.salida.slice(inicioJson, r.salida.lastIndexOf("}") + 1));
  writeFileSync(join(SALIDA, "opengrep.json"), JSON.stringify(datos, null, 2));
  if (datos.errors?.length) process.stderr.write(`[etapa1] opengrep avisó ${datos.errors.length} errores de análisis (ver opengrep.json)\n`);
  return { hallazgos: hallazgosSast(datos, s, raiz.replace(/\\/g, "/")), archivos_analizados: datos.paths?.scanned?.length };
});

// ---- 5. Secretos ----
await herramienta("E1-SECRETOS", "git log -p | grep de patrones (cobertura menor)", async () => {
  const exe = await rutaBinario("gitleaks", { silencioso: true });
  const cfg = e1.secretos?.config ? ruta(e1.secretos.config) : join(KIT, "config", "gitleaks.toml");
  const hallazgos = [];
  const comun = ["--redact", "--no-banner", "--exit-code", "0", "--report-format", "json", "--config", cfg];
  // Historial: en un PR, solo los commits nuevos; en local, todo
  const hist = join(SALIDA, "gitleaks-historial.json");
  const rango = base ? [`--log-opts=${base}..HEAD`] : [];
  const r1 = await ejecutar(exe, ["git", raiz, ...comun, "--report-path", hist, ...rango], { log: join(LOGS, "gitleaks-historial.log") });
  if (r1.codigo !== 0 || !existsSync(hist)) throw new Error(`gitleaks git: código ${r1.codigo}: ${cola(r1.salida, 6)}`);
  hallazgos.push(...hallazgosSecretos(JSON.parse(readFileSync(hist, "utf8")), "historial", raiz.replace(/\\/g, "/")));
  // Árbol de trabajo (incluye lo aún no confirmado), sin dependencias ni salidas de compilación
  if (e1.secretos?.arbol !== false) {
    const arbol = join(SALIDA, "gitleaks-arbol.json");
    const r2 = await ejecutar(exe, ["dir", raiz, ...comun, "--report-path", arbol], { log: join(LOGS, "gitleaks-arbol.log") });
    if (r2.codigo !== 0 || !existsSync(arbol)) throw new Error(`gitleaks dir: código ${r2.codigo}: ${cola(r2.salida, 6)}`);
    const vistos = new Set(hallazgos.map((h) => `${h.archivo}:${h.linea}:${h.regla}`));
    const delArbol = hallazgosSecretos(JSON.parse(readFileSync(arbol, "utf8")), "arbol", "").map((h) => ({ ...h, archivo: h.archivo.replace(/\\/g, "/") }));
    // Los archivos que git ignora (.env locales de prueba, compilaciones) no pueden llegar al repositorio: no cuentan
    const ignorados = archivosIgnorados(delArbol.map((h) => h.archivo));
    for (const h of delArbol) {
      const clave = `${h.archivo}:${h.linea}:${h.regla}`;
      if (!vistos.has(clave) && !ignorados.has(h.archivo)) hallazgos.push(h);
    }
    return { hallazgos, ignorados_por_git: delArbol.filter((h) => ignorados.has(h.archivo)).length };
  }
  return { hallazgos };
});

/** Subconjunto de rutas que git ignora (git check-ignore), para no contar secretos que nunca se confirman. */
function archivosIgnorados(rutas) {
  const unicas = [...new Set(rutas)];
  if (!unicas.length) return new Set();
  const r = spawnSync("git", ["-C", raiz, "check-ignore", "--stdin"], { input: unicas.join("\n"), encoding: "utf8" });
  if (r.status !== 0 && r.status !== 1) return new Set(); // sin git: no se filtra nada
  const salida = new Set(r.stdout.split(/\r?\n/).filter(Boolean).map((x) => x.replace(/\\/g, "/")));
  return new Set(unicas.filter((u) => salida.has(u)));
}

// ---- 6. Actions fijadas por SHA ----
await herramienta("E1-ACTIONS", "revisión manual de .github/workflows", async () => {
  const dir = join(raiz, ".github", "workflows");
  if (!existsSync(dir)) return { hallazgos: [], mensaje: "sin workflows" };
  const archivos = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => ({ ruta: join(dir, f).replace(/\\/g, "/"), texto: readFileSync(join(dir, f), "utf8") }));
  return { hallazgos: hallazgosActions(archivos), workflows: archivos.length };
});

// ---- Informe ----
const resultado = construirResultado({
  etapa: 1,
  proyecto: config.proyecto.nombre,
  raiz: raiz.replace(/\\/g, "/"),
  controles: resultados,
  catalogo: CATALOGO,
  inicio,
  extra: {
    kit: VERSION_KIT,
    commit: (await git("rev-parse", "--short", "HEAD")) + ((await git("status", "--porcelain")) ? " (+cambios sin confirmar)" : ""),
    rama: await git("rev-parse", "--abbrev-ref", "HEAD"),
    adicional: {
      recomendaciones,
      no_cubre: [
        "Comportamiento en el navegador, accesibilidad, rendimiento y regresión visual (etapa 2).",
        "Componentes de servidor async de Next (Vitest no los admite): se cubren con E2E.",
        "Vulnerabilidades en ejecución (DAST), autorización y configuración del servidor (etapas 2 y 4).",
        "Secretos ya rotados que sigan en el historial de otros repositorios (p. ej. el backend).",
        "Reglas SAST: solo los patrones del kit; no hay análisis de flujo entre archivos.",
      ],
    },
  },
});
const md = escribirInforme(resultado, SALIDA);
console.log(md);
process.exit(resultado.veredicto === "pasa" ? 0 : resultado.veredicto === "error" ? 2 : 1);
