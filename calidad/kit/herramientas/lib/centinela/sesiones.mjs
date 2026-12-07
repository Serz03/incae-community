/*
 * Sesiones por rol a partir de un archivo de credenciales de PRUEBA (generado por la semilla del entorno de pruebas,
 * fuera del repositorio). Tipos:
 *   anonimo            sin cabeceras
 *   users-permissions  POST /api/auth/local { identifier, password } → Bearer jwt          (Strapi, API de contenido)
 *   admin              POST /admin/login    { email, password }      → Bearer data.token   (Strapi, panel)
 *   token              { token } ya emitido (por ejemplo un API token de solo lectura)       → Bearer token
 * Los valores nunca se escriben en informes ni en la consola.
 */
export async function abrirSesiones(cliente, credenciales, roles) {
  const sesiones = {};
  const fallos = [];
  for (const rol of roles) {
    const c = credenciales.roles?.[rol];
    if (!c) {
      fallos.push(`${rol}: no está en el archivo de credenciales`);
      continue;
    }
    let token;
    let cookies = [];
    if (c.tipo === "anonimo") token = null;
    else if (c.tipo === "token") token = c.token;
    else if (c.tipo === "users-permissions" || c.tipo === "admin") {
      const r =
        c.tipo === "admin"
          ? await cliente.pedir("POST", "/admin/login", { json: { email: c.email, password: c.password } })
          : await cliente.pedir("POST", "/api/auth/local", { json: { identifier: c.identifier, password: c.password } });
      token = c.tipo === "admin" ? r.datos?.data?.token : r.datos?.jwt;
      cookies = r.cookies;
      if (!token) {
        fallos.push(`${rol}: inicio de sesión ${r.estado}`);
        continue;
      }
    } else {
      fallos.push(`${rol}: tipo desconocido ${c.tipo}`);
      continue;
    }
    sesiones[rol] = { rol, tipo: c.tipo, cabeceras: token ? { authorization: `Bearer ${token}` } : {}, cookiesLogin: cookies };
  }
  return { sesiones, fallos };
}
