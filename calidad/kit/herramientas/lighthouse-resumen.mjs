#!/usr/bin/env node
/*
 * Resumen de Lighthouse CI: mediana por página de las métricas que se presupuestan, a partir de los informes que deja
 * `lhci collect` (carpeta .lighthouseci, archivos lhr-*.json). Sirve para calibrar los umbrales con las cifras de CI
 * (no con las del equipo local) y para ver la tendencia sin descargar el artefacto.
 *
 *   node herramientas/lighthouse-resumen.mjs [carpeta .lighthouseci]
 *
 * Escribe una tabla Markdown en la salida y, en GitHub Actions, en el resumen del job. No bloquea nunca.
 */
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? ".lighthouseci";
if (!existsSync(dir)) {
  console.log(`[lighthouse-resumen] no existe ${dir}: nada que resumir`);
  process.exit(0);
}
const mediana = (xs) => {
  const v = xs.filter((x) => typeof x === "number").sort((a, b) => a - b);
  return v.length ? v[Math.floor((v.length - 1) / 2)] : undefined;
};
const porUrl = new Map();
for (const f of readdirSync(dir).filter((f) => /^lhr-.*\.json$/.test(f))) {
  const lhr = JSON.parse(readFileSync(join(dir, f), "utf8"));
  const url = new URL(lhr.finalDisplayedUrl ?? lhr.finalUrl ?? lhr.requestedUrl).pathname;
  const a = lhr.audits;
  const pesos = Object.fromEntries((a["resource-summary"]?.details?.items ?? []).map((i) => [i.resourceType, i.transferSize]));
  const fila = porUrl.get(url) ?? [];
  fila.push({
    rendimiento: lhr.categories.performance?.score,
    lcp: a["largest-contentful-paint"]?.numericValue,
    tbt: a["total-blocking-time"]?.numericValue,
    cls: a["cumulative-layout-shift"]?.numericValue,
    script: pesos.script,
    total: pesos.total,
  });
  porUrl.set(url, fila);
}
const KB = (b) => (b === undefined ? "—" : `${Math.round(b / 1024)} KB`);
const ms = (x) => (x === undefined ? "—" : `${Math.round(x)} ms`);
const l = ["### Lighthouse · medianas en este runner", "", "| Página | Ejecuciones | Rendimiento | LCP | TBT (valores) | CLS | Script | Total |", "|---|---|---|---|---|---|---|---|"];
for (const [url, filas] of [...porUrl].sort()) {
  const m = (k) => mediana(filas.map((r) => r[k]));
  const tbts = filas.map((r) => Math.round(r.tbt ?? NaN)).join(", ");
  l.push(`| \`${url}\` | ${filas.length} | ${m("rendimiento")?.toFixed(2) ?? "—"} | ${ms(m("lcp"))} | ${ms(m("tbt"))} (${tbts}) | ${m("cls")?.toFixed(3) ?? "—"} | ${KB(m("script"))} | ${KB(m("total"))} |`);
}
const md = `${l.join("\n")}\n`;
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
