/*
 * Traducción de la salida de cada herramienta a hallazgos del kit (funciones puras, probadas en tests/).
 */
import { createHash } from "node:crypto";
import { alMenos, coincide, excepcionVigente } from "./config.mjs";

// ---------- versiones ----------
/** Compara versiones semver (sin prerelease detallado): -1, 0, 1. */
export function compararVersiones(a, b) {
  const pa = String(a).replace(/^v/, "").split(/[.-]/);
  const pb = String(b).replace(/^v/, "").split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// ---------- OSV-Scanner ----------
export function severidadCvss(puntuacion, etiquetaGhsa) {
  const n = Number(puntuacion);
  if (puntuacion !== "" && puntuacion != null && !Number.isNaN(n)) {
    if (n >= 9) return "critica";
    if (n >= 7) return "alta";
    if (n >= 4) return "media";
    if (n > 0) return "baja";
  }
  const g = String(etiquetaGhsa ?? "").toUpperCase();
  return { CRITICAL: "critica", HIGH: "alta", MODERATE: "media", MEDIUM: "media", LOW: "baja" }[g] ?? "media";
}

/** Versión más baja publicada que corrige, mayor que la actual, según los rangos del aviso. */
export function correccion(vulns, nombre, actual) {
  const fijas = [];
  for (const v of vulns)
    for (const af of v.affected ?? [])
      if (af.package?.name === nombre)
        for (const r of af.ranges ?? []) for (const e of r.events ?? []) if (e.fixed && compararVersiones(e.fixed, actual) > 0) fijas.push(e.fixed);
  return fijas.sort(compararVersiones)[0];
}

/**
 * Hallazgos de vulnerabilidades. Política: bloquea si severidad >= umbral y hay corrección (o
 * solo_si_hay_correccion = false), y siempre si el aviso es de paquete malicioso (MAL-).
 */
export function hallazgosVulnerabilidades(osv, { bloquea_desde = "alta", solo_si_hay_correccion = true, aceptados = [] } = {}, lockfile) {
  const hallazgos = [];
  const recomendaciones = new Map();
  for (const res of osv.results ?? [])
    for (const p of res.packages ?? []) {
      const { name, version, ecosystem } = p.package;
      // Grupo según el archivo de bloqueo: dev = solo desarrollo y CI; optional; sin grupo = producción
      const grupos = p.dependency_groups ?? [];
      const grupo = grupos.includes("dev") ? "desarrollo" : grupos.includes("optional") ? "producción (opcional)" : "producción";
      const porId = Object.fromEntries((p.vulnerabilities ?? []).map((v) => [v.id, v]));
      for (const g of p.groups ?? []) {
        const vulns = g.ids.map((id) => porId[id]).filter(Boolean);
        const id = g.ids.find((x) => x.startsWith("GHSA-")) ?? g.ids[0];
        const malicioso = g.ids.some((x) => x.startsWith("MAL-"));
        const sev = malicioso ? "critica" : severidadCvss(g.max_severity, vulns.find((v) => v.database_specific?.severity)?.database_specific?.severity);
        const fija = correccion(vulns, name, version);
        const exc = aceptados.find((a) => (a.id === id || g.aliases?.includes(a.id) || g.ids.includes(a.id)) && (!a.paquete || coincide(a.paquete, name)));
        const bloquea = malicioso || (alMenos(sev, bloquea_desde) && (Boolean(fija) || !solo_si_hay_correccion));
        hallazgos.push({
          regla: id,
          severidad: sev,
          titulo: `${name}@${version} [${grupo}]: ${vulns[0]?.summary ?? id}${fija ? ` (corregido en ${fija})` : " (sin corrección publicada)"}`,
          archivo: lockfile,
          evidencia: `${ecosystem} ${name}@${version} · ${grupo} · ${g.ids.join(", ")} · CVSS ${g.max_severity || "?"}${malicioso ? " · PAQUETE MALICIOSO" : ""}`,
          grupo,
          reproducir: `osv-scanner scan source --lockfile ${lockfile ? lockfile.split(/[\\/]/).slice(-2).join("/") : "package-lock.json"}`,
          referencias: [`https://osv.dev/vulnerability/${id}`],
          bloquea,
          ...(exc && excepcionVigente(exc) ? { aceptado: `${exc.motivo} (revisar ${exc.revisar ?? "sin fecha"})` } : {}),
          paquete: name,
          version,
          corregido_en: fija,
        });
        if (fija) {
          const prev = recomendaciones.get(`${name}@${version}`);
          if (!prev || compararVersiones(fija, prev.a) > 0) recomendaciones.set(`${name}@${version}`, { paquete: name, de: version, a: fija, grupo });
        }
      }
    }
  return { hallazgos, recomendaciones: [...recomendaciones.values()] };
}

export function hallazgosLicencias(osv, { excepciones = [] } = {}, lockfile) {
  const hallazgos = [];
  for (const res of osv.results ?? [])
    for (const p of res.packages ?? []) {
      const viol = p.license_violations ?? [];
      if (!viol.length) continue;
      const { name, version } = p.package;
      const lic = viol.join(" AND ");
      const exc = excepciones.find((e) => coincide(e.paquete, name) && (!e.licencia || viol.every((v) => v.includes(e.licencia))));
      hallazgos.push({
        regla: `licencia:${lic}`,
        severidad: /UNKNOWN/i.test(lic) ? "media" : "alta",
        titulo: `${name}@${version} usa ${lic}, fuera de la lista permitida`,
        archivo: lockfile,
        bloquea: true,
        ...(exc && excepcionVigente(exc) ? { aceptado: `${exc.motivo} (revisar ${exc.revisar ?? "sin fecha"})` } : {}),
      });
    }
  return hallazgos;
}

// ---------- Opengrep ----------
const SEV_SAST = { ERROR: "alta", WARNING: "media", INFO: "baja" };
export const idRegla = (checkId) => (checkId.match(/(?:^|\.)((?:kit|proyecto)\.[A-Za-z0-9_-]+)$/)?.[1] ?? checkId);

export function hallazgosSast(og, { bloquea_desde = "alta", aceptados = [] } = {}, raiz = "") {
  return (og.results ?? []).map((r) => {
    const regla = idRegla(r.check_id);
    const sev = SEV_SAST[r.extra.severity] ?? "media";
    const archivo = r.path;
    const codigo = String(r.extra.lines ?? "").trim();
    const huella = createHash("sha1").update(`${regla}|${archivo.replace(/\\/g, "/")}|${codigo}`).digest("hex").slice(0, 12);
    const relativo = archivo.replace(/\\/g, "/");
    const exc = aceptados.find((a) => a.regla === regla && (!a.archivo || coincide(a.archivo, relativo) || relativo.endsWith(a.archivo)));
    return {
      regla,
      severidad: sev,
      titulo: r.extra.message.replace(/\s+/g, " ").trim(),
      archivo: raiz ? `${raiz}/${relativo}` : archivo,
      linea: r.start?.line,
      evidencia: codigo.slice(0, 400),
      reproducir: `opengrep scan --config <kit>/reglas/opengrep ${relativo}`,
      referencias: [r.extra.metadata?.cwe, r.extra.metadata?.asvs_5, r.extra.metadata?.owasp_top10_2025].filter(Boolean),
      bloquea: alMenos(sev, bloquea_desde),
      huella,
      ...(exc && excepcionVigente(exc) ? { aceptado: `${exc.motivo} (revisar ${exc.revisar ?? "sin fecha"})` } : {}),
    };
  });
}

// ---------- Gitleaks ----------
export function hallazgosSecretos(gl, origen, raiz = "") {
  return (gl ?? []).map((f) => ({
    regla: f.RuleID,
    severidad: "critica",
    titulo: `Posible secreto (${f.RuleID}) en ${origen === "historial" ? `el historial, commit ${String(f.Commit).slice(0, 7)}` : "el árbol de trabajo"}`,
    archivo: raiz ? `${raiz}/${String(f.File).replace(/\\/g, "/")}` : f.File,
    linea: f.StartLine,
    // Gitleaks se ejecuta con --redact: Secret y Match ya llegan tapados
    evidencia: `${f.Description ?? f.RuleID} · ${String(f.Match ?? "").slice(0, 120)} · huella ${f.Fingerprint}`,
    reproducir: origen === "historial" ? `gitleaks git --redact --log-opts="${String(f.Commit).slice(0, 12)}^!"` : `gitleaks dir --redact ${f.File}`,
    bloquea: true,
    huella: f.Fingerprint,
  }));
}

// ---------- Actions fijadas ----------
export function hallazgosActions(archivos) {
  const hallazgos = [];
  for (const { ruta, texto } of archivos)
    texto.split(/\r?\n/).forEach((linea, i) => {
      const m = linea.match(/^\s*-?\s*uses:\s*["']?([^\s"'#]+)/);
      if (!m) return;
      const ref = m[1];
      if (ref.startsWith("./")) return;
      if (ref.startsWith("docker://") && /@sha256:[0-9a-f]{64}$/.test(ref)) return;
      if (/@[0-9a-f]{40}$/.test(ref)) return;
      hallazgos.push({
        regla: "actions-sin-sha",
        severidad: "alta",
        titulo: `Action no fijada por SHA: ${ref}`,
        archivo: ruta,
        linea: i + 1,
        evidencia: linea.trim(),
        reproducir: "Sustituir la etiqueta por el SHA completo del commit (y la etiqueta como comentario).",
        referencias: ["https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23"],
        bloquea: true,
      });
    });
  return hallazgos;
}

// ---------- ZAP (JSON tradicional de zap-baseline.py / zap-full-scan.py, opción -J) ----------
const SEV_ZAP = { 3: "alta", 2: "media", 1: "baja", 0: "info" };
const sinHtml = (t) => String(t ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/**
 * Una alerta de ZAP = un hallazgo (con todas sus URL). Confianza 0 («falso positivo» marcado en ZAP) se descarta.
 * aceptados: [{ regla: "10038" (pluginid), url?: "patrón con *", motivo, revisar }]: la excepción vale si todas las
 * URL de la alerta casan con el patrón.
 */
export function hallazgosZap(zap, { bloquea_desde = "media", aceptados = [] } = {}) {
  const hallazgos = [];
  for (const sitio of zap.site ?? [])
    for (const a of sitio.alerts ?? []) {
      if (String(a.confidence) === "0") continue;
      const severidad = SEV_ZAP[Number(a.riskcode)] ?? "info";
      const urls = [...new Set((a.instances ?? []).map((i) => i.uri))];
      const regla = String(a.pluginid);
      const exc = aceptados.find((e) => String(e.regla) === regla && (!e.url || urls.every((u) => coincide(e.url, u))));
      const ejemplo = (a.instances ?? [])[0] ?? {};
      hallazgos.push({
        regla: `zap:${regla}`,
        severidad,
        titulo: `${a.name ?? a.alert} (${urls.length} URL)`,
        evidencia: [
          `URL: ${urls.slice(0, 5).join(", ")}${urls.length > 5 ? ` y ${urls.length - 5} más` : ""}`,
          ejemplo.param ? `Parámetro: ${ejemplo.param}` : "",
          ejemplo.evidence ? `Evidencia: ${String(ejemplo.evidence).slice(0, 200)}` : "",
          a.cweid && a.cweid !== "-1" ? `CWE-${a.cweid}` : "",
          a.solution ? `Solución: ${sinHtml(a.solution).slice(0, 300)}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        referencias: [`https://www.zaproxy.org/docs/alerts/${regla}/`, ...sinHtml(a.reference).split(" ").filter((r) => r.startsWith("http"))].slice(0, 4),
        bloquea: alMenos(severidad, bloquea_desde),
        ...(exc && excepcionVigente(exc) ? { aceptado: `${exc.motivo} (revisar ${exc.revisar ?? "sin fecha"})` } : {}),
      });
    }
  return hallazgos;
}
