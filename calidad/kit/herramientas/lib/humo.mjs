/*
 * Evaluación de una respuesta del humo (E3-HUMO, E3-SONDEO, E5-HUMO). Función pura para poder probarla sin red.
 *
 * Una ruta de la configuración: { ruta, estado = 200, contiene?, no_contiene?, cabeceras = true }
 *   - contiene / no_contiene: texto que debe (o no debe) aparecer en el cuerpo
 *   - cabeceras: false en rutas que no son páginas (robots.txt, sitemap.xml, 404) para no exigir cabeceras de página
 * Una respuesta: { estado, cabeceras (objeto en minúsculas), cuerpo, ms, error?, redireccion? }
 *
 * Severidades: no responde / estado / contenido → alta; lento / cabecera de seguridad ausente → media;
 * X-Powered-By → baja.
 */
export const CABECERAS_POR_DEFECTO = ["content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy"];

export function evaluarRespuesta(ruta, r, { ms_max = 5000, cabeceras = CABECERAS_POR_DEFECTO } = {}) {
  const h = [];
  const nuevo = (regla, severidad, titulo, evidencia) => h.push({ regla: `humo:${regla}`, severidad, titulo: `${ruta.ruta}: ${titulo}`, evidencia });
  if (r.error) {
    nuevo("sin-respuesta", "alta", "no responde", r.error);
    return h;
  }
  const esperado = ruta.estado ?? 200;
  if (r.estado !== esperado)
    nuevo("estado", "alta", `estado ${r.estado}, se esperaba ${esperado}`, r.redireccion ? `redirige a ${r.redireccion}` : undefined);
  if (ruta.contiene && !(r.cuerpo ?? "").includes(ruta.contiene)) nuevo("contenido", "alta", `falta el texto «${ruta.contiene}»`);
  if (ruta.no_contiene && (r.cuerpo ?? "").includes(ruta.no_contiene)) nuevo("contenido", "alta", `aparece el texto prohibido «${ruta.no_contiene}»`);
  if (r.ms > ms_max) nuevo("lento", "media", `respondió en ${Math.round(r.ms)} ms (máximo ${ms_max})`);
  if (ruta.cabeceras !== false)
    for (const c of cabeceras) if (!r.cabeceras?.[c]) nuevo("cabecera", "media", `falta la cabecera ${c}`);
  if (r.cabeceras?.["x-powered-by"]) nuevo("x-powered-by", "baja", "anuncia la tecnología con X-Powered-By", r.cabeceras["x-powered-by"]);
  return h;
}
