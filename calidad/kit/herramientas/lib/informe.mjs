/*
 * Informe de una etapa: resultado.json (máquina), resumen.md (personas), resultado.sarif (visores SARIF) y, en
 * GitHub Actions, resumen del job y anotaciones ::error / ::warning.
 * Un hallazgo: { control, regla, severidad, titulo, archivo?, linea?, evidencia?, reproducir?, referencias?,
 *               bloquea (bool), aceptado? (motivo) }
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { nivel } from "./config.mjs";

const ICONO = { ok: "✅", bloquea: "❌", error: "⚠️", omitido: "⏭️" };
const NIVEL_SARIF = { critica: "error", alta: "error", media: "warning", baja: "note", info: "note" };

export function construirResultado({ etapa, proyecto, raiz, controles, catalogo, inicio, extra = {} }) {
  const porId = Object.fromEntries(catalogo.controles.map((c) => [c.id, c]));
  const filas = controles.map((c) => {
    const meta = porId[c.id] ?? {};
    const bloqueantes = c.hallazgos.filter((h) => h.bloquea && !h.aceptado);
    const estado = c.estado === "error" ? "error" : c.estado === "omitido" ? "omitido" : c.fallo || bloqueantes.length ? "bloquea" : "ok";
    return {
      ...c,
      estado,
      nombre: meta.nombre ?? c.id,
      requisitos: { istqb: meta.istqb, asvs: meta.asvs ?? [], top10: meta.top10 ?? [], ssdf: meta.ssdf ?? [], wstg: meta.wstg ?? [] },
      criterio: meta.bloquea,
    };
  });
  const veredicto = filas.some((f) => f.estado === "error") ? "error" : filas.some((f) => f.estado === "bloquea") ? "bloquea" : "pasa";
  const conteo = {};
  for (const f of filas) for (const h of f.hallazgos) if (!h.aceptado) conteo[h.severidad] = (conteo[h.severidad] ?? 0) + 1;
  return {
    kit: extra.kit,
    etapa,
    proyecto,
    raiz,
    commit: extra.commit,
    rama: extra.rama,
    fecha: new Date().toISOString(),
    duracion_s: Math.round((Date.now() - inicio) / 1000),
    veredicto,
    conteo,
    marcos: catalogo.marcos,
    controles: filas,
    ...extra.adicional,
  };
}

export function escribirInforme(resultado, dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "resultado.json"), JSON.stringify(resultado, null, 2));
  writeFileSync(join(dir, "resultado.sarif"), JSON.stringify(sarif(resultado), null, 2));
  const md = markdown(resultado);
  writeFileSync(join(dir, "resumen.md"), md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  if (process.env.GITHUB_ACTIONS) anotaciones(resultado);
  return md;
}

const rel = (raiz, archivo) => (archivo ? relative(raiz, archivo).replace(/\\/g, "/") || archivo : undefined);

export function sarif(r) {
  const reglas = new Map();
  const resultados = [];
  for (const c of r.controles)
    for (const h of c.hallazgos) {
      const id = `${c.id}/${h.regla}`;
      if (!reglas.has(id))
        reglas.set(id, {
          id,
          name: h.regla,
          shortDescription: { text: h.titulo.slice(0, 120) },
          helpUri: h.referencias?.[0],
          properties: { tags: [...c.requisitos.asvs, ...c.requisitos.top10, ...c.requisitos.wstg], control: c.id },
        });
      resultados.push({
        ruleId: id,
        level: NIVEL_SARIF[h.severidad],
        message: { text: `${h.titulo}${h.evidencia ? `\n${h.evidencia}` : ""}` },
        ...(h.archivo
          ? { locations: [{ physicalLocation: { artifactLocation: { uri: rel(r.raiz, h.archivo) }, ...(h.linea ? { region: { startLine: h.linea } } : {}) } }] }
          : {}),
        ...(h.aceptado ? { suppressions: [{ kind: "external", justification: h.aceptado }] } : {}),
        properties: { severidad: h.severidad, bloquea: Boolean(h.bloquea && !h.aceptado) },
      });
    }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{ tool: { driver: { name: "kit-calidad-web", version: r.kit, rules: [...reglas.values()] } }, results: resultados }],
  };
}

const escapar = (t = "") => String(t).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function markdown(r) {
  const v = { pasa: "✅ PASA", bloquea: "❌ BLOQUEA", error: "⚠️ ERROR DE HERRAMIENTA (bloquea)" }[r.veredicto];
  const l = [];
  l.push(`# Etapa ${r.etapa} · ${r.proyecto} · ${v}`, "");
  l.push(`Commit \`${r.commit ?? "?"}\` (${r.rama ?? "?"}) · ${r.fecha} · ${r.duracion_s} s · kit ${r.kit}`, "");
  if (r.datos) l.push(`**Datos usados:** ${r.datos}`, "");
  const conteo = ["critica", "alta", "media", "baja", "info"].map((s) => `${s}: ${r.conteo[s] ?? 0}`).join(" · ");
  l.push(`Hallazgos abiertos — ${conteo}`, "");
  l.push("| Control | Estado | s | Hallazgos (bloquean) | Requisitos | Bloquea si |", "|---|---|---|---|---|---|");
  for (const c of r.controles) {
    const n = c.hallazgos.filter((h) => !h.aceptado).length;
    const b = c.hallazgos.filter((h) => h.bloquea && !h.aceptado).length;
    const req = [...c.requisitos.asvs.slice(0, 4), ...c.requisitos.top10, ...c.requisitos.ssdf].join(", ") || "—";
    l.push(`| ${c.id} ${escapar(c.nombre)} | ${ICONO[c.estado]} ${c.estado} | ${Math.round((c.ms ?? 0) / 1000)} | ${n} (${b}) | ${escapar(req)} | ${escapar(c.criterio ?? "")} |`);
  }
  const errores = r.controles.filter((c) => c.estado === "error");
  if (errores.length) {
    l.push("", "## Herramientas que fallaron", "");
    for (const c of errores) l.push(`- **${c.id}**: ${c.mensaje ?? "error"}${c.alternativa ? ` · Alternativa: ${c.alternativa}` : ""}`);
  }
  const todos = r.controles.flatMap((c) => c.hallazgos.map((h) => ({ ...h, control: c.id })));
  const abiertos = todos.filter((h) => !h.aceptado).sort((a, b) => Number(b.bloquea) - Number(a.bloquea) || nivel(b.severidad) - nivel(a.severidad));
  if (abiertos.length) {
    l.push("", "## Hallazgos", "");
    for (const h of abiertos.slice(0, 200)) {
      const donde = h.archivo ? ` — \`${rel(r.raiz, h.archivo)}${h.linea ? `:${h.linea}` : ""}\`` : "";
      l.push(`### ${h.bloquea ? "❌" : "•"} [${h.severidad}] ${h.control} · ${h.titulo}${donde}`, "");
      if (h.evidencia) l.push("```", String(h.evidencia).slice(0, 1500), "```");
      if (h.reproducir) l.push(`Reproducir: \`${h.reproducir}\``);
      if (h.referencias?.length) l.push(`Referencias: ${h.referencias.slice(0, 3).join(" · ")}`);
      l.push("");
    }
    if (abiertos.length > 200) l.push(`… y ${abiertos.length - 200} más en resultado.json`, "");
  }
  if (r.recomendaciones?.length) {
    l.push("", "## Cómo corregir (versión mínima que resuelve todos los avisos del paquete)", "");
    l.push("| Paquete | Uso | Instalada | Corregida en | Nota |", "|---|---|---|---|---|");
    for (const x of r.recomendaciones) {
      const mayor = x.de.split(".")[0] !== x.a.split(".")[0];
      l.push(`| ${x.paquete} | ${x.grupo ?? ""} | ${x.de} | ${x.a} | ${mayor ? "cambio de versión mayor: revisar compatibilidad" : ""} |`);
    }
  }
  const aceptados = todos.filter((h) => h.aceptado);
  if (aceptados.length) {
    l.push("", "## Aceptados (con motivo y fecha de revisión en la configuración)", "");
    // Agrupados por control, regla y motivo para no repetir la misma justificación
    const grupos = new Map();
    for (const h of aceptados) {
      const clave = `${h.control}|${h.regla.replace(/^licencia:.*/, "licencia")}|${h.aceptado}`;
      if (!grupos.has(clave)) grupos.set(clave, []);
      grupos.get(clave).push(h);
    }
    for (const lista of grupos.values()) {
      const h = lista[0];
      const que = lista.length === 1 ? `${h.titulo}${h.archivo ? ` (${rel(r.raiz, h.archivo)})` : ""}` : `${lista.length} hallazgos: ${lista.map((x) => x.paquete ? `${x.paquete}@${x.version}` : x.titulo.split(" usa ")[0]).slice(0, 6).join(", ")}${lista.length > 6 ? "…" : ""}`;
      l.push(`- [${h.severidad}] ${h.control} · ${que} — **Motivo:** ${h.aceptado}`);
    }
  }
  // Secciones propias de una herramienta (por ejemplo la matriz de autorización de Centinela): { titulo, md }
  for (const s of r.secciones ?? []) l.push("", `## ${s.titulo}`, "", s.md);
  if (r.no_cubre?.length) {
    l.push("", "## Qué NO cubre esta etapa", "");
    for (const x of r.no_cubre) l.push(`- ${x}`);
  }
  return `${l.join("\n")}\n`;
}

function anotaciones(r) {
  const limpio = (t) => String(t).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  for (const c of r.controles) {
    if (c.estado === "error") console.log(`::error title=${c.id} no se pudo ejecutar::${limpio(c.mensaje ?? "")}`);
    for (const h of c.hallazgos.filter((x) => !x.aceptado).slice(0, 50)) {
      const tipo = h.bloquea ? "error" : "warning";
      const donde = h.archivo ? `file=${rel(r.raiz, h.archivo)},${h.linea ? `line=${h.linea},` : ""}` : "";
      console.log(`::${tipo} ${donde}title=${limpio(`${c.id} [${h.severidad}]`)}::${limpio(h.titulo)}`);
    }
  }
}
