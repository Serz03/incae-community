/*
 * SBOM CycloneDX 1.5 generado desde package-lock.json (v2 o v3), sin depender del árbol instalado.
 * Motivo: `npm sbom` falla (ESBOMPROBLEMS) si node_modules no coincide exactamente con el lockfile, algo habitual
 * con dependencias opcionales por plataforma (lightningcss-linux-x64-musl en Linux, @emnapi en Windows). El
 * lockfile es la fuente que se despliega con `npm ci`, así que el SBOM sale igual en cualquier sistema.
 */
import { createHash } from "node:crypto";

const nombreDesdeRuta = (ruta) => ruta.slice(ruta.lastIndexOf("node_modules/") + "node_modules/".length);
export const purlNpm = (nombre, version) => `pkg:npm/${nombre.replace(/^@/, "%40")}@${version}`;

function hashes(integrity) {
  const salida = [];
  for (const parte of String(integrity ?? "").split(/\s+/)) {
    const m = parte.match(/^(sha512|sha384|sha256|sha1)-(.+)$/);
    if (!m) continue;
    const alg = { sha512: "SHA-512", sha384: "SHA-384", sha256: "SHA-256", sha1: "SHA-1" }[m[1]];
    salida.push({ alg, content: Buffer.from(m[2], "base64").toString("hex") });
  }
  return salida;
}

/** Devuelve el documento CycloneDX. Las dependencias de desarrollo van con scope "excluded" (no se despliegan). */
export function sbomDesdeLockfile(lock, { fecha = new Date().toISOString(), herramienta = "kit-calidad-web" } = {}) {
  const raizPkg = lock.packages?.[""] ?? {};
  const nombreApp = raizPkg.name ?? lock.name ?? "app";
  const versionApp = raizPkg.version ?? lock.version ?? "0.0.0";
  const componentes = new Map();
  for (const [ruta, p] of Object.entries(lock.packages ?? {})) {
    if (!ruta || !ruta.includes("node_modules/") || p.link || !p.version) continue;
    const nombre = p.name ?? nombreDesdeRuta(ruta);
    const ref = purlNpm(nombre, p.version);
    if (componentes.has(ref)) continue; // misma versión anidada en varias rutas
    componentes.set(ref, {
      "bom-ref": ref,
      type: "library",
      name: nombre,
      version: p.version,
      scope: p.dev ? "excluded" : p.optional || p.devOptional ? "optional" : "required",
      purl: ref,
      ...(p.license ? { licenses: [/[ ()]/.test(p.license) ? { expression: p.license } : { license: { id: p.license } }] } : {}),
      ...(p.integrity ? { hashes: hashes(p.integrity) } : {}),
      ...(p.resolved ? { externalReferences: [{ type: "distribution", url: p.resolved }] } : {}),
    });
  }
  const lista = [...componentes.values()].sort((a, b) => a["bom-ref"].localeCompare(b["bom-ref"]));
  const huella = createHash("sha256").update(lista.map((c) => c["bom-ref"]).join("\n")).digest("hex");
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${huella.slice(0, 8)}-${huella.slice(8, 12)}-5${huella.slice(13, 16)}-8${huella.slice(17, 20)}-${huella.slice(20, 32)}`,
    version: 1,
    metadata: {
      timestamp: fecha,
      tools: { components: [{ type: "application", name: herramienta }] },
      component: { "bom-ref": purlNpm(nombreApp, versionApp), type: "application", name: nombreApp, version: versionApp },
    },
    components: lista,
  };
}
