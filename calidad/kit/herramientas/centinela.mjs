#!/usr/bin/env node
/*
 * Centinela · pruebas activas de seguridad de una API (sustituto propio de las partes de Burp Suite Pro que el
 * pipeline necesita). Etapa 4. Módulos (controles del catálogo):
 *   authz      E4-AUTHZ      matriz de autorización por rol (la política está en la configuración)
 *   fuzz       E4-FUZZ       filtros, populate, fields, paginación, parámetros raros y subida de archivos
 *   cabeceras  E4-CABECERAS  CORS, cabeceras, cookies de sesión y límite de intentos de inicio de sesión
 *   replay     E4-REPLAY     peticiones grabadas por Playwright (HAR) repetidas con roles menores
 *
 *   node herramientas/centinela.mjs [--objetivo URL] [--modulos authz,fuzz,cabeceras,replay] [--har ruta]
 *                                   [--credenciales ruta] [--salida calidad/informes/centinela] [--config ruta]
 *
 * SEGURIDAD
 * - Solo localhost o hosts de `etapa4.centinela.hosts_permitidos`, que nombra el responsable. Cualquier otro objetivo
 *   (también URL dentro de un HAR) se rechaza sin enviar nada. Salida 2.
 * - Hace escrituras (crear, editar, subir, borrar) para comprobar que se niegan: SOLO contra un entorno de pruebas
 *   desechable, nunca contra datos reales. Lo creado con permiso se borra al terminar cada caso.
 * - Presupuesto máximo de peticiones y pausa entre ellas; el límite de intentos usa una cuenta inexistente.
 * - Las credenciales son de PRUEBA, se leen de un archivo fuera del repositorio y nunca se escriben en el informe.
 *
 * Salida: 0 pasa · 1 bloquea (hallazgo >= bloquea_desde sin excepción vigente) · 2 error de la herramienta.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cargarConfig, nivel } from "./lib/config.mjs";
import { construirResultado, escribirInforme } from "./lib/informe.mjs";
import { infoGit } from "./lib/git.mjs";
import { Cliente, HostNoPermitido } from "./lib/centinela/cliente.mjs";
import { abrirSesiones } from "./lib/centinela/sesiones.mjs";
import { aplicarAceptados } from "./lib/centinela/comun.mjs";
import { matrizAutorizacion, resolverVariables } from "./lib/centinela/authz.mjs";
import { fuzzParametros, fuzzSubidas } from "./lib/centinela/fuzz.mjs";
import { revisarCabeceras, revisarLimite } from "./lib/centinela/cabeceras.mjs";
import { repetirHar } from "./lib/centinela/replay.mjs";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOGO = JSON.parse(readFileSync(join(KIT, "marco", "controles.json"), "utf8"));
const VERSION_KIT = JSON.parse(readFileSync(join(KIT, "package.json"), "utf8")).version;

const args = process.argv.slice(2);
const opcion = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const { config, raiz, ruta } = cargarConfig(opcion("--config"));
const cfg = config.etapa4?.centinela ?? {};
const objetivo = opcion("--objetivo") ?? process.env.KIT_CENTINELA_OBJETIVO ?? cfg.objetivo;
const SALIDA = ruta(opcion("--salida") ?? "calidad/informes/centinela");
const MODULOS = (opcion("--modulos") ?? "authz,fuzz,cabeceras,replay").split(",").map((x) => x.trim());
const ID = { authz: "E4-AUTHZ", fuzz: "E4-FUZZ", cabeceras: "E4-CABECERAS", replay: "E4-REPLAY" };
const umbral = nivel(cfg.bloquea_desde ?? "alta");
const inicio = Date.now();
const GIT = await infoGit(raiz);
const controles = [];
const secciones = [];
let cliente;

function terminar() {
  const resultado = construirResultado({
    etapa: 4,
    proyecto: config.proyecto.nombre,
    raiz: raiz.replace(/\\/g, "/"),
    controles,
    catalogo: CATALOGO,
    inicio,
    extra: {
      kit: VERSION_KIT,
      ...GIT,
      adicional: {
        objetivo,
        peticiones: cliente?.registro.length ?? 0,
        secciones,
        no_cubre: [
          "La lógica de negocio que no está en la política (lo que nadie escribió en la matriz no se prueba).",
          "Inyecciones a fondo en cada parámetro: el escaneo activo de ZAP (E4-ZAPF) y la lista manual WSTG (E4-WSTG).",
          "El alojamiento real (TLS, cabeceras del proxy, cookies con Secure): etapa 5, en modo pasivo.",
        ],
      },
    },
  });
  mkdirSync(SALIDA, { recursive: true });
  // Registro de peticiones (método, ruta, rol, estado, ms) como evidencia; sin cuerpos ni credenciales
  if (cliente) writeFileSync(join(SALIDA, "peticiones.json"), JSON.stringify(cliente.registro, null, 1));
  console.log(escribirInforme(resultado, SALIDA));
  process.exit(resultado.veredicto === "pasa" ? 0 : resultado.veredicto === "error" ? 2 : 1);
}

const fallar = (id, mensaje, alternativa) => controles.push({ id, estado: "error", hallazgos: [], mensaje, ms: 0, ...(alternativa ? { alternativa } : {}) });
const marcar = (id, hallazgos, mensaje, t0) =>
  controles.push({
    id,
    estado: "hecho",
    hallazgos: aplicarAceptados(hallazgos, cfg.aceptados ?? []).map((h) => ({ ...h, bloquea: nivel(h.severidad) >= umbral })),
    mensaje,
    ms: Date.now() - t0,
  });

if (!objetivo) {
  fallar("E4-AUTHZ", "falta el objetivo (--objetivo o etapa4.centinela.objetivo)");
  terminar();
}
try {
  cliente = new Cliente({ base: objetivo, permitidos: cfg.hosts_permitidos ?? [], presupuesto: cfg.presupuesto ?? 2000, pausaMs: cfg.pausa_ms ?? 20 });
} catch (e) {
  fallar("E4-AUTHZ", `[centinela] me niego a enviar peticiones: ${e.message}`);
  terminar();
}

// Credenciales de prueba
const rutaCred = opcion("--credenciales") ?? process.env.KIT_CENTINELA_CREDENCIALES ?? (cfg.credenciales && ruta(cfg.credenciales));
let credenciales = { roles: { visitante: { tipo: "anonimo" } } };
if (rutaCred && existsSync(rutaCred)) credenciales = JSON.parse(readFileSync(rutaCred, "utf8"));
const roles = cfg.roles ?? ["visitante"];
const { sesiones, fallos } = await abrirSesiones(cliente, credenciales, roles);
if (fallos.length) {
  fallar("E4-AUTHZ", `no se pudieron abrir todas las sesiones de prueba: ${fallos.join("; ")}`, "regenerar el entorno de pruebas y sus credenciales (semilla)");
  terminar();
}

try {
  if (MODULOS.includes("authz")) {
    const t0 = Date.now();
    const { vars, fallos: fv } = await resolverVariables(cliente, cfg.variables, sesiones);
    const { hallazgos, md } = await matrizAutorizacion(cliente, { politica: cfg.matriz ?? [], sesiones, vars });
    secciones.push({ titulo: "Matriz de autorización (E4-AUTHZ)", md });
    if (fv.length) hallazgos.push(...fv.map((f) => ({ regla: "authz:variable", severidad: "media", titulo: f })));
    marcar(ID.authz, hallazgos, `${(cfg.matriz ?? []).length} casos × ${roles.length} roles`, t0);
  }
  if (MODULOS.includes("fuzz")) {
    const t0 = Date.now();
    const hallazgos = [...(await fuzzParametros(cliente, cfg.fuzz)), ...(await fuzzSubidas(cliente, sesiones, cfg.fuzz?.subida))];
    marcar(ID.fuzz, hallazgos, `${(cfg.fuzz?.colecciones ?? []).length} colecciones y subidas`, t0);
  }
  if (MODULOS.includes("replay")) {
    const t0 = Date.now();
    const har = opcion("--har") ?? (cfg.replay?.har && ruta(cfg.replay.har));
    const r = await repetirHar(cliente, sesiones, cfg.replay, har);
    if (r.error) fallar(ID.replay, r.error, "grabar el HAR con la prueba de Playwright del proyecto (ver la guía de la etapa 4)");
    else marcar(ID.replay, r.hallazgos, r.resumen, t0);
  }
  // El límite de intentos va al final: un 429 puede bloquear durante un rato los inicios de sesión desde esta IP
  if (MODULOS.includes("cabeceras")) {
    const t0 = Date.now();
    const h = await revisarCabeceras(cliente, sesiones, cfg.cabeceras);
    const l = await revisarLimite(cliente, cfg.cabeceras);
    marcar(ID.cabeceras, [...h, ...l.hallazgos], l.resumen.join(" · "), t0);
  }
} catch (e) {
  if (e instanceof HostNoPermitido) fallar("E4-AUTHZ", `[centinela] petición rechazada por la lista de hosts: ${e.message}`);
  else fallar("E4-AUTHZ", `fallo inesperado: ${e.stack?.split("\n").slice(0, 3).join(" ")}`);
}
terminar();
