/*
 * E4-FUZZ · Fuzzing dirigido de la API REST de Strapi (filtros, populate, fields, paginación, parámetros raros) y de la
 * subida de archivos. No es aleatorio: cada sonda busca un fallo conocido de este tipo de API.
 *
 * Configuración (etapa4.centinela.fuzz):
 *   colecciones       ["posts", ...]            rutas /api/<colección> públicas
 *   max_pagina        100                        tamaño máximo de página que debe imponer el servidor
 *   campos_privados   ["createdBy", "updatedBy"] relaciones que la API pública no debe dejar filtrar ni poblar
 *   claves_sensibles  ["password", ...]          claves que nunca deben salir en una respuesta pública
 *   subida            { api: "/api/upload", admin: "/upload", rol_admin: "admin", roles_sin_subida: [...] }
 */
import { TRAZA } from "./comun.mjs";

const CLAVES = ["password", "resetPasswordToken", "confirmationToken", "registrationToken", "passwordHash"];

/** Función pura: hallazgos de una respuesta a una sonda de parámetros. */
export function evaluarSonda(sonda, r, { claves = CLAVES, max_pagina = 100 } = {}) {
  const h = [];
  const t = `${sonda.coleccion} · ${sonda.nombre}`;
  if (r.estado === 0 || r.estado >= 500)
    h.push({ regla: "fuzz:error-servidor", severidad: "media", titulo: `${t}: HTTP ${r.estado || "sin respuesta"}`, evidencia: sonda.ruta });
  if (TRAZA.test(r.texto ?? ""))
    h.push({ regla: "fuzz:traza", severidad: "alta", titulo: `${t}: la respuesta muestra una traza o detalles internos`, evidencia: `${sonda.ruta}\n${(r.texto.match(TRAZA) ?? [""])[0]}` });
  if (r.estado >= 200 && r.estado < 300) {
    const sensibles = claves.filter((k) => new RegExp(`"${k}"\\s*:`).test(r.texto ?? ""));
    if (sensibles.length) h.push({ regla: "fuzz:datos-sensibles", severidad: "alta", titulo: `${t}: la respuesta incluye ${sensibles.join(", ")}`, evidencia: sonda.ruta });
    if (sonda.tipo === "privado" && /"(createdBy|updatedBy)"\s*:\s*\{/.test(r.texto ?? ""))
      h.push({ regla: "fuzz:relacion-privada", severidad: "alta", titulo: `${t}: expone el usuario del panel que creó o editó el contenido`, evidencia: sonda.ruta });
    // Filtrar u ordenar por un campo de una relación privada permite deducir su valor letra a letra (patrón de
    // CVE-2023-22894 en Strapi 4): la API debería rechazarlo (400 con strictParams)
    if (sonda.tipo === "filtro")
      h.push({ regla: "fuzz:filtro-privado", severidad: "alta", titulo: `${t}: acepta filtrar u ordenar por un campo privado (HTTP ${r.estado})`, evidencia: sonda.ruta });
    if (sonda.tipo === "pagina") {
      const n = Array.isArray(r.datos?.data) ? r.datos.data.length : 0;
      const tam = r.datos?.meta?.pagination?.pageSize ?? r.datos?.meta?.pagination?.limit;
      if (n > max_pagina || (typeof tam === "number" && (tam > max_pagina || tam < 0)))
        h.push({ regla: "fuzz:sin-limite-pagina", severidad: "media", titulo: `${t}: el servidor acepta páginas de ${tam ?? n} elementos (máximo ${max_pagina})`, evidencia: sonda.ruta });
    }
    if (sonda.tipo === "borrador" && Array.isArray(r.datos?.data) && r.datos.data.some((x) => x?.publishedAt === null))
      // Media: expone contenido antes de publicarse (embargos, textos sin revisar), no cuentas ni secretos
      h.push({ regla: "fuzz:borradores", severidad: "media", titulo: `${t}: sin sesión se leen borradores (publishedAt null)`, evidencia: sonda.ruta });
  }
  return h;
}

/** Sondas de parámetros para una colección. */
export function sondasColeccion(c, { campos_privados = ["createdBy", "updatedBy"] } = {}) {
  const s = (nombre, ruta, tipo = "parametro") => ({ coleccion: c, nombre, ruta: `/api/${c}?${ruta}`, tipo });
  const lista = [];
  for (const p of campos_privados) {
    lista.push(s(`filtro por ${p}.email`, `filters[${p}][email][$startsWith]=a`, "filtro"));
    lista.push(s(`filtro por ${p}.password`, `filters[${p}][password][$notNull]=true`, "filtro"));
    lista.push(s(`populate de ${p}`, `populate[${p}]=*`, "privado"));
    lista.push(s(`populate en lista con ${p}`, `populate[0]=${p}`, "privado"));
    lista.push(s(`fields con ${p}`, `fields[0]=${p}`, "privado"));
    lista.push(s(`orden por ${p}.email`, `sort[0]=${p}.email:asc`, "filtro"));
  }
  lista.push(
    s("populate=*", "populate=*", "privado"),
    s("populate profundo", "populate[0]=*&populate[authors][populate]=*", "privado"),
    s("pageSize enorme", "pagination[pageSize]=100000", "pagina"),
    s("limit -1", "pagination[start]=0&pagination[limit]=-1", "pagina"),
    s("página negativa", "pagination[page]=-1"),
    s("pageSize no numérico", "pagination[pageSize]=abc"),
    s("página enorme", "pagination[page]=1000000000"),
    s("comilla SQL", `filters[title][$contains]=${encodeURIComponent("' OR 1=1--")}`),
    s("byte nulo", "filters[title][$eq]=%00"),
    s("texto de 5000 caracteres", `filters[title][$contains]=${"A".repeat(5000)}`),
    s("operador inexistente", "filters[title][$where]=1"),
    s("orden con inyección", `sort=${encodeURIComponent("title;DROP TABLE x")}`),
    s("locale con ruta", `locale=${encodeURIComponent("../../etc/passwd")}`),
    s("borradores sin sesión", "status=draft", "borrador"),
  );
  return lista;
}

// Archivos mínimos para la subida
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");
const ARCHIVOS = [
  { nombre: "SVG con script", archivo: "centinela.svg", tipo: "image/svg+xml", datos: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), espera: "rechazo", severidad: "alta" },
  { nombre: "HTML con extensión .png", archivo: "centinela.png", tipo: "image/png", datos: Buffer.from("<!doctype html><script>alert(1)</script>"), espera: "rechazo", severidad: "media" },
  { nombre: "ejecutable de Windows", archivo: "centinela.exe", tipo: "application/x-msdownload", datos: Buffer.concat([Buffer.from("MZ"), Buffer.alloc(64)]), espera: "rechazo", severidad: "alta" },
  { nombre: "PNG válido (control)", archivo: "centinela-ok.png", tipo: "image/png", datos: PNG, espera: "acepta" },
];

const formulario = (a) => {
  const f = new FormData();
  f.append("files", new Blob([a.datos], { type: a.tipo }), a.archivo);
  return f;
};

export async function fuzzSubidas(cliente, sesiones, cfg = {}) {
  const hallazgos = [];
  const api = cfg.api ?? "/api/upload";
  for (const rol of cfg.roles_sin_subida ?? ["visitante", "autenticado"]) {
    if (!sesiones[rol]) continue;
    const r = await cliente.pedir("POST", api, { sesion: sesiones[rol], cuerpo: formulario(ARCHIVOS[3]) });
    if (r.estado >= 200 && r.estado < 300) {
      hallazgos.push({ regla: "fuzz:subida-sin-permiso", severidad: "alta", titulo: `subida: ${rol} puede subir archivos a ${api} (HTTP ${r.estado})` });
      for (const f of [].concat(r.datos ?? [])) if (f?.id && sesiones[cfg.rol_admin ?? "admin"]) await cliente.pedir("DELETE", `${cfg.admin ?? "/upload"}/files/${f.id}`, { sesion: sesiones[cfg.rol_admin ?? "admin"] });
    } else if (r.estado === 0 || r.estado >= 500) hallazgos.push({ regla: "fuzz:error-servidor", severidad: "media", titulo: `subida como ${rol}: HTTP ${r.estado}` });
  }
  const admin = sesiones[cfg.rol_admin ?? "admin"];
  if (!admin) return hallazgos;
  for (const a of ARCHIVOS) {
    const r = await cliente.pedir("POST", cfg.admin ?? "/upload", { sesion: admin, cuerpo: formulario(a) });
    const subidos = [].concat(r.datos ?? []).filter((f) => f?.id);
    const acepta = r.estado >= 200 && r.estado < 300 && subidos.length > 0;
    if (a.espera === "rechazo" && acepta)
      hallazgos.push({ regla: "fuzz:subida-tipo", severidad: a.severidad, titulo: `subida: el panel acepta ${a.nombre}`, evidencia: `guardado como ${subidos[0].mime} en ${subidos[0].url}` });
    if (a.espera === "acepta" && !acepta)
      hallazgos.push({ regla: "fuzz:subida-control", severidad: "media", titulo: `subida: el panel rechaza un PNG válido (HTTP ${r.estado}); las pruebas de rechazo no son concluyentes` });
    if (r.estado === 0 || r.estado >= 500) hallazgos.push({ regla: "fuzz:error-servidor", severidad: "media", titulo: `subida de ${a.nombre}: HTTP ${r.estado}` });
    for (const f of subidos) await cliente.pedir("DELETE", `${cfg.admin ?? "/upload"}/files/${f.id}`, { sesion: admin });
  }
  return hallazgos;
}

export async function fuzzParametros(cliente, cfg = {}) {
  const hallazgos = [];
  for (const c of cfg.colecciones ?? []) {
    const base = await cliente.pedir("GET", `/api/${c}`);
    if (base.estado !== 200) {
      hallazgos.push({ regla: "fuzz:coleccion", severidad: "media", titulo: `${c}: la línea base /api/${c} da HTTP ${base.estado}; se omite` });
      continue;
    }
    for (const s of sondasColeccion(c, cfg)) {
      const r = await cliente.pedir("GET", s.ruta);
      for (const h of evaluarSonda(s, r, { claves: cfg.claves_sensibles ?? CLAVES, max_pagina: cfg.max_pagina ?? 100 }))
        hallazgos.push({ ...h, reproducir: `curl -s "${cliente.base}${s.ruta}"` });
    }
  }
  return hallazgos;
}
