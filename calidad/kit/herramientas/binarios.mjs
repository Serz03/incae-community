#!/usr/bin/env node
/*
 * Descarga y verifica los binarios portátiles del kit (binarios.json) en <kit>/.cache/bin.
 * No instala nada en el sistema. Si el SHA-256 no coincide, borra el archivo y falla.
 *
 *   node herramientas/binarios.mjs [herramienta ...]   descarga las pedidas (o todas)
 *   node herramientas/binarios.mjs --ruta gitleaks      imprime la ruta del ejecutable (descarga si falta)
 *
 * Como módulo: import { rutaBinario } from "./binarios.mjs"
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { execFileSync } from "node:child_process";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFIESTO = JSON.parse(readFileSync(join(KIT, "herramientas", "binarios.json"), "utf8"));
const CACHE = process.env.KIT_CACHE_BIN || join(KIT, ".cache", "bin");
const PLATAFORMA = `${process.platform}-${process.arch}`;

const sha256 = (archivo) =>
  new Promise((ok, mal) => {
    const h = createHash("sha256");
    createReadStream(archivo).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", mal);
  });

function datos(nombre) {
  const b = MANIFIESTO[nombre];
  if (!b) throw new Error(`Binario desconocido: ${nombre}`);
  const p = b.plataformas[PLATAFORMA];
  if (!p) throw new Error(`${nombre} no tiene versión para ${PLATAFORMA}`);
  return { ...p, version: b.version, dir: join(CACHE, `${nombre}-${b.version}`) };
}

export async function rutaBinario(nombre, { silencioso = false } = {}) {
  const d = datos(nombre);
  const exe = join(d.dir, d.ejecutable);
  if (existsSync(exe)) return exe;
  mkdirSync(d.dir, { recursive: true });
  const archivo = join(d.dir, d.url.split("/").pop());
  if (!silencioso) console.error(`[binarios] descargando ${nombre} ${d.version} …`);
  const res = await fetch(d.url, { redirect: "follow" });
  if (!res.ok) throw new Error(`[binarios] ${nombre}: HTTP ${res.status} al descargar ${d.url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(archivo));
  const real = await sha256(archivo);
  if (real !== d.sha256) {
    rmSync(archivo, { force: true });
    throw new Error(`[binarios] ${nombre}: SHA-256 no coincide (esperado ${d.sha256}, obtenido ${real}). Archivo borrado.`);
  }
  if (d.tipo === "zip") {
    // Windows 10+ trae bsdtar, que abre zip; en Linux se usa unzip
    // (ruta absoluta: el tar de GNU de Git Bash lee «C:» como un host remoto)
    if (process.platform === "win32") execFileSync(join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", archivo, "-C", d.dir]);
    else execFileSync("unzip", ["-o", "-q", archivo, "-d", d.dir]);
    rmSync(archivo);
  } else if (d.tipo === "tar.gz") {
    execFileSync("tar", ["-xzf", archivo, "-C", d.dir]);
    rmSync(archivo);
  } else if (archivo !== exe) {
    // binario suelto: se renombra al nombre del ejecutable
    renameSync(archivo, exe);
  }
  if (process.platform !== "win32") chmodSync(exe, 0o755);
  if (!existsSync(exe)) throw new Error(`[binarios] ${nombre}: no aparece ${d.ejecutable} tras extraer`);
  if (!silencioso) console.error(`[binarios] ${nombre} ${d.version} verificado (sha256 ${d.sha256.slice(0, 12)}…)`);
  return exe;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  if (args[0] === "--ruta") {
    console.log(await rutaBinario(args[1], { silencioso: true }));
  } else {
    const nombres = args.length ? args : Object.keys(MANIFIESTO).filter((k) => !k.startsWith("_"));
    for (const n of nombres) console.log(`${n}: ${await rutaBinario(n)}`);
  }
}
