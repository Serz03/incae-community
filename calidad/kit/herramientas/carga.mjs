#!/usr/bin/env node
/*
 * E4-CARGA · Carga ligera: N usuarios virtuales piden en bucle las rutas de `etapa4.carga.rutas` durante S segundos.
 * Mide p50/p95/p99 por ruta y la tasa de error. No es una prueba de estrés: comprueba que el sitio aguanta el tráfico
 * esperado de la candidata sin degradarse (umbral de p95 y de errores).
 *
 *   node herramientas/carga.mjs [--objetivo URL] [--usuarios 10] [--segundos 60] [--salida calidad/informes/carga]
 *
 * Seguridad: solo localhost o `etapa4.carga.hosts_permitidos` (lo nombra el responsable). Solo GET.
 * Por qué no k6: k6 exige instalar un binario o usar Docker; para una carga ligera basta Node sin dependencias, y así
 * corre igual en el equipo y en Actions. Si se necesita estrés de verdad, k6 es el siguiente paso.
 * Salida: 0 pasa · 1 bloquea · 2 error de la herramienta.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cargarConfig } from "./lib/config.mjs";
import { construirResultado, escribirInforme } from "./lib/informe.mjs";
import { comprobarObjetivo } from "./lib/hosts.mjs";
import { infoGit } from "./lib/git.mjs";
import { percentil, evaluarCarga } from "./lib/carga.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGO = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const VERSION_KIT = JSON.parse(readFileSync(join(KIT, "package.json"), "utf8")).version;
const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const { config, raiz, ruta } = cargarConfig(opcion("--config"));
const cfg = config.etapa4?.carga ?? {};
const objetivo = (opcion("--objetivo") ?? process.env.KIT_CARGA_OBJETIVO ?? cfg.objetivo ?? "").replace(/\/+$/, "");
const usuarios = Number(opcion("--usuarios") ?? cfg.usuarios ?? 10);
const segundos = Number(opcion("--segundos") ?? cfg.segundos ?? 60);
const SALIDA = ruta(opcion("--salida") ?? "calidad/informes/carga");
const inicio = Date.now();
const GIT = await infoGit(raiz);

function terminar(control, seccion) {
  const resultado = construirResultado({
    etapa: 4, proyecto: config.proyecto.nombre, raiz: raiz.replace(/\\/g, "/"), controles: [control], catalogo: CATALOGO, inicio,
    extra: { kit: VERSION_KIT, ...GIT, adicional: { objetivo, secciones: seccion ? [seccion] : [], no_cubre: ["Estrés y picos: esto es carga ligera y sostenida.", "La red y el alojamiento reales: se mide en el runner o en el equipo, contra localhost."] } },
  });
  console.log(escribirInforme(resultado, SALIDA));
  process.exit(resultado.veredicto === "pasa" ? 0 : resultado.veredicto === "error" ? 2 : 1);
}
const error = (mensaje) => terminar({ id: "E4-CARGA", estado: "error", hallazgos: [], mensaje, ms: Date.now() - inicio });

{
  if (!objetivo) error("falta el objetivo (--objetivo o etapa4.carga.objetivo)");
  const c = comprobarObjetivo(objetivo, cfg.hosts_permitidos ?? []);
  if (!c.ok) error(`[kit] me niego a generar carga: ${c.motivo}`);
  const rutas = cfg.rutas ?? ["/"];
  if (rutas.some((r) => typeof r !== "string" || !r.startsWith("/") || r.startsWith("//"))) error("etapa4.carga.rutas: cada ruta empieza por una sola /");
  const porRuta = Object.fromEntries(rutas.map((r) => [r, { ruta: r, tiempos: [], errores: 0, total: 0, estados: {} }]));
  const fin = Date.now() + segundos * 1000;
  // Calentamiento: una petición por ruta (compilación bajo demanda, cachés), que no cuenta
  for (const r of rutas) await fetch(objetivo + r).then((x) => x.arrayBuffer()).catch(() => {});
  const vu = async (n) => {
    let i = n;
    while (Date.now() < fin) {
      const r = rutas[i++ % rutas.length];
      const s = porRuta[r];
      const t0 = performance.now();
      try {
        const res = await fetch(objetivo + r, { redirect: "manual", headers: { "user-agent": `kit-calidad-web/${VERSION_KIT} (carga)` }, signal: AbortSignal.timeout(15_000) });
        await res.arrayBuffer();
        s.tiempos.push(performance.now() - t0);
        s.estados[res.status] = (s.estados[res.status] ?? 0) + 1;
        if (res.status >= 400) s.errores++;
      } catch (e) {
        s.estados[e.name] = (s.estados[e.name] ?? 0) + 1;
        s.errores++;
      }
      s.total++;
    }
  };
  await Promise.all(Array.from({ length: usuarios }, (_, n) => vu(n)));
  const stats = Object.values(porRuta).map((s) => ({ ...s, p50: percentil(s.tiempos, 50), p95: percentil(s.tiempos, 95), p99: percentil(s.tiempos, 99) }));
  const total = stats.reduce((n, s) => n + s.total, 0);
  const md = [
    `${usuarios} usuarios virtuales · ${segundos} s · ${total} peticiones (${(total / segundos).toFixed(1)}/s)`, "",
    "| Ruta | Peticiones | p50 | p95 | p99 | Errores |", "|---|---|---|---|---|---|",
    ...stats.map((s) => `| \`${s.ruta}\` | ${s.total} | ${Math.round(s.p50 ?? 0)} ms | ${Math.round(s.p95 ?? 0)} ms | ${Math.round(s.p99 ?? 0)} ms | ${s.errores} |`),
  ].join("\n");
  const hallazgos = evaluarCarga(stats, cfg).map((h) => ({ ...h, bloquea: true, reproducir: `node herramientas/carga.mjs --objetivo ${objetivo} --usuarios ${usuarios} --segundos ${segundos}` }));
  terminar({ id: "E4-CARGA", estado: "hecho", hallazgos, mensaje: `${total} peticiones, ${(total / segundos).toFixed(1)}/s`, ms: Date.now() - inicio }, { titulo: "Carga ligera (E4-CARGA)", md });
}
