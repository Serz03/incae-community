#!/usr/bin/env node
// Genera la tabla etapas → controles → requisitos desde marco/controles.json y la escribe en README.md entre
// <!-- tabla-controles --> y <!-- /tabla-controles -->. Uso: node herramientas/tabla-controles.mjs [--comprobar]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const cat = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const ETAPAS = { 1: "1 · Cada cambio (PR)", 2: "2 · Alfa", 3: "3 · Beta", 4: "4 · Candidata", 5: "5 · Después de publicar" };
const lista = (a) => (a?.length ? a.join(", ") : "—");

const filas = ["| Etapa | Control | Herramienta | Estado | ISTQB | ASVS 5.0.0 | Top 10:2025 | WSTG v4.2 | SSDF 1.1 | Bloquea si |", "|---|---|---|---|---|---|---|---|---|---|"];
for (const c of cat.controles)
  filas.push(`| ${ETAPAS[c.etapa]} | **${c.id}** ${c.nombre} | ${c.herramienta} | ${c.estado} | ${c.istqb} | ${lista(c.asvs)} | ${lista(c.top10)} | ${lista(c.wstg)} | ${lista(c.ssdf)} | ${c.bloquea} |`);
const tabla = `<!-- tabla-controles -->\n<!-- Generada por herramientas/tabla-controles.mjs desde marco/controles.json: no editar a mano -->\n${filas.join("\n")}\n<!-- /tabla-controles -->`;

const readme = join(KIT, "README.md");
const texto = readFileSync(readme, "utf8");
const nuevo = texto.replace(/<!-- tabla-controles -->[\s\S]*?<!-- \/tabla-controles -->/, tabla);
if (process.argv.includes("--comprobar")) {
  if (nuevo !== texto) {
    console.error("README.md no coincide con marco/controles.json: ejecuta node herramientas/tabla-controles.mjs");
    process.exit(1);
  }
  console.log("README.md al día");
} else {
  writeFileSync(readme, nuevo);
  console.log(`Tabla escrita: ${cat.controles.length} controles`);
}
