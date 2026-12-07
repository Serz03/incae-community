#!/usr/bin/env node
// Prueba las reglas SAST del kit contra sus casos anotados (reglas/opengrep/pruebas/<regla>.tsx) con «opengrep test».
// opengrep test exige el caso junto a la regla y con el mismo nombre: se copian ambos a una carpeta temporal.
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rutaBinario } from "./binarios.mjs";
import { ejecutar } from "./lib/proceso.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REGLAS = join(KIT, "reglas", "opengrep");
const exe = await rutaBinario("opengrep", { silencioso: true });
let fallos = 0;
for (const yml of readdirSync(REGLAS).filter((f) => f.endsWith(".yml"))) {
  const nombre = yml.replace(/\.yml$/, "");
  const caso = readdirSync(join(REGLAS, "pruebas")).find((f) => f.startsWith(`${nombre}.`));
  if (!caso) {
    console.error(`✗ ${yml}: sin casos de prueba en reglas/opengrep/pruebas/`);
    fallos++;
    continue;
  }
  const tmp = mkdtempSync(join(tmpdir(), "kit-reglas-"));
  copyFileSync(join(REGLAS, yml), join(tmp, yml));
  copyFileSync(join(REGLAS, "pruebas", caso), join(tmp, `${nombre}${caso.slice(nombre.length)}`));
  const r = await ejecutar(exe, ["test", "--config", yml, `${nombre}${caso.slice(nombre.length)}`], { cwd: tmp });
  rmSync(tmp, { recursive: true, force: true });
  const ok = r.codigo === 0 && /All tests passed/.test(r.salida);
  console.log(`${ok ? "✓" : "✗"} ${yml}: ${r.salida.split(/\r?\n/).find((l) => /tests? passed|failed|mismatch/i.test(l)) ?? r.salida.trim().slice(-300)}`);
  if (!ok) fallos++;
}
process.exit(fallos ? 1 : 0);
