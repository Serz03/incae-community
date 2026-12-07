#!/usr/bin/env node
/*
 * Semilla del Strapi de PRUEBAS (SQLite local). Arranca Strapi en el propio proceso, sin servidor HTTP, y crea:
 *   - permisos del rol Public: solo find/findOne de las colecciones que lee el frontend;
 *   - usuarios de prueba de los cinco roles: visitante (sin cuenta), autenticado (users-permissions), y autor,
 *     editor y superadministrador (panel de administración), con contraseñas aleatorias;
 *   - el contenido de datos-semilla/ (5 artículos y 5 páginas publicados, copiados del sitio de demostración) y un
 *     ARTÍCULO CANARIO que solo existe aquí: si una prueba E2E lo ve, el frontend está leyendo este Strapi.
 * Las credenciales se escriben en .credenciales-pruebas.json (en .gitignore) para las pruebas de autorización.
 *
 * Uso (con Strapi detenido; requiere `npm run build` previo):
 *   node semilla.mjs              solo si la base está vacía
 *   node semilla.mjs --reiniciar  borra .tmp/pruebas.db y vuelve a sembrar
 */
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const DATOS = join(DIR, "datos-semilla");
process.chdir(DIR);

// Defensa: esta semilla solo trabaja con el SQLite local generado por crear-env.mjs
const env = existsSync(join(DIR, ".env")) ? readFileSync(join(DIR, ".env"), "utf8") : "";
if (!/^DATABASE_CLIENT=sqlite$/m.test(env)) {
  console.error("[semilla] .env ausente o sin DATABASE_CLIENT=sqlite. Ejecuta antes: node crear-env.mjs");
  process.exit(2);
}
const BD = join(DIR, (env.match(/^DATABASE_FILENAME=(.+)$/m)?.[1] ?? ".tmp/data.db").trim());
if (process.argv.includes("--reiniciar")) {
  for (const f of [BD, `${BD}-wal`, `${BD}-shm`]) rmSync(f, { force: true });
  const subidas = join(DIR, "public", "uploads");
  if (existsSync(subidas)) for (const f of readdirSync(subidas)) if (f !== ".gitkeep") rmSync(join(subidas, f), { recursive: true, force: true });
}

export const CANARIO = {
  slug: "canario-pruebas-e2e",
  title: "Artículo canario de pruebas",
  frase: "CANARIO-ABR-7f3c: este texto solo existe en el Strapi de pruebas.",
};

// La versión ESM de @strapi/strapi importa carpetas (lodash/fp) que Node no admite: se carga la CommonJS
const { createStrapi } = createRequire(import.meta.url)("@strapi/strapi");
const app = await createStrapi({ appDir: DIR, distDir: join(DIR, "dist") }).load();
const docs = (uid) => app.documents(uid);

try {
  if ((await docs("api::post.post").count({})) > 0) {
    console.log("[semilla] la base ya tiene artículos; nada que hacer (usa --reiniciar para empezar de cero)");
    process.exit(0);
  }

  // ---- permisos del rol Public ----
  const roles = app.db.query("plugin::users-permissions.role");
  const publico = await roles.findOne({ where: { type: "public" } });
  const autenticado = await roles.findOne({ where: { type: "authenticated" } });
  const lectura = ["post", "page", "author", "edition", "contributor-type"].flatMap((c) => [`api::${c}.${c}.find`, `api::${c}.${c}.findOne`]);
  for (const action of lectura) await app.db.query("plugin::users-permissions.permission").create({ data: { action, role: publico.id } });

  // ---- usuarios de prueba ----
  const clave = () => `Pr-${randomBytes(12).toString("base64url")}9!`;
  const credenciales = { generado: new Date().toISOString(), base: `http://127.0.0.1:1337`, roles: {} };
  const autUser = { username: "autenticado-pruebas", email: "autenticado@pruebas.test", password: clave() };
  await app.plugin("users-permissions").service("user").add({ ...autUser, provider: "local", confirmed: true, blocked: false, role: autenticado.id });
  credenciales.roles.autenticado = { tipo: "users-permissions", identifier: autUser.email, password: autUser.password };

  const rolAdmin = app.service("admin::role");
  const usuarioAdmin = app.service("admin::user");
  for (const [nombre, codigo] of [["admin", "strapi-super-admin"], ["editor", "strapi-editor"], ["autor", "strapi-author"]]) {
    const rol = await rolAdmin.findOne({ code: codigo });
    const datos = { email: `${nombre}@pruebas.test`, firstname: nombre, lastname: "pruebas", password: clave() };
    await usuarioAdmin.create({ ...datos, isActive: true, roles: [rol.id], registrationToken: null });
    credenciales.roles[nombre] = { tipo: "admin", email: datos.email, password: datos.password };
  }
  credenciales.roles.visitante = { tipo: "anonimo" };
  writeFileSync(join(DIR, ".credenciales-pruebas.json"), JSON.stringify(credenciales, null, 2), { mode: 0o600 });

  // ---- medios ----
  const subir = async (ruta, tipo) => {
    const [archivo] = await app.plugin("upload").service("upload").upload({
      data: { fileInfo: { alternativeText: "Imagen de prueba" } },
      files: { filepath: ruta, originalFilename: ruta.split(/[\\/]/).pop(), mimetype: tipo, size: statSync(ruta).size },
    });
    return archivo.id;
  };
  const foto = await subir(join(DATOS, "autor.png"), "image/png");
  const portada = await subir(join(DATOS, "portada.jpg"), "image/jpeg");

  // ---- contenido de datos-semilla/ ----
  const limpiar = ({ id, documentId, createdAt, updatedAt, publishedAt, ...resto }) => resto;
  const sinId = (lista) => (lista ?? []).map(({ id, ...r }) => r);
  const publicar = (uid, data) => docs(uid).create({ data, status: "published" });
  // Fechas fijas: la siembra da el mismo sitio cada día (las capturas de la regresión visual no cambian con el reloj)
  // Strapi 5 guarda dos filas por documento (borrador y publicada): publishedAt solo en la publicada, o habría duplicados
  const fijarFecha = async (uid, documentId, iso) => {
    const q = app.db.query(uid);
    await q.updateMany({ where: { documentId, publishedAt: { $notNull: true } }, data: { publishedAt: iso, createdAt: iso, updatedAt: iso } });
    await q.updateMany({ where: { documentId, publishedAt: { $null: true } }, data: { createdAt: iso, updatedAt: iso } });
  };
  const FECHA_CANARIO = "2026-11-30T12:00:00.000Z";

  const tipo = await publicar("api::contributor-type.contributor-type", { name: "Autor invitado", slug: "autor-invitado" });
  const edicion = await publicar("api::edition.edition", { volume: 1, title: "Edición de pruebas", slug: "edicion-pruebas", startDate: "2026-01-01", endDate: "2026-12-31", cover: portada });

  const autores = new Map();
  const posts = JSON.parse(readFileSync(join(DATOS, "posts.json"), "utf8")).data;
  for (const p of posts)
    for (const a of p.authors ?? [])
      if (!autores.has(a.slug)) {
        const { photo, contributorType, posts: _p, ...datos } = limpiar(a);
        autores.set(a.slug, (await publicar("api::author.author", { ...datos, photo: foto, contributorType: tipo.documentId })).documentId);
      }
  for (const p of posts) {
    const { authors, heroImage, cover, edicion: _e, content, references, ...datos } = limpiar(p);
    const post = await publicar("api::post.post", {
      ...datos,
      references: sinId(references),
      content: [],
      heroImage: portada,
      cover: portada,
      edicion: edicion.documentId,
      authors: (authors ?? []).map((a) => autores.get(a.slug)),
    });
    await fijarFecha("api::post.post", post.documentId, p.publishedAt ?? FECHA_CANARIO);
  }
  const canario = await publicar("api::post.post", {
    title: CANARIO.title,
    subtitle: "Contenido sembrado para comprobar la conexión real con Strapi",
    slug: CANARIO.slug,
    summary: CANARIO.frase,
    readingMinutes: 1,
    isFeatured: false,
    heroImage: portada,
    edicion: edicion.documentId,
    authors: [[...autores.values()][0]],
    references: [{ citation: "Referencia de prueba", url: "https://example.org/" }],
    content: [
      { __component: "article.section-header", title: "Sección de prueba", index: 1 },
      { __component: "article.text-block", dropCap: true, body: [{ type: "paragraph", children: [{ type: "text", text: CANARIO.frase }] }] },
      { __component: "article.impact-message", quote: "Cita de prueba del canario.", author: "Equipo de calidad", affiliation: "ABR" },
      { __component: "article.list-block", items: [{ title: "Punto uno", description: "Primer elemento." }, { title: "Punto dos", description: "Segundo elemento." }] },
      { __component: "article.image-block", title: "Figura de prueba", caption: "Pie de figura del canario.", altText: "Figura de prueba", reference: "Fuente: semilla de pruebas", image: portada },
    ],
  });
  await fijarFecha("api::post.post", canario.documentId, FECHA_CANARIO);
  // Borrador nunca publicado: comprueba que el contenido sin publicar no sale por la API pública ni en el sitio
  await docs("api::post.post").create({
    data: { title: "Borrador de pruebas", slug: "borrador-pruebas-e2e", summary: "BORRADOR-ABR-91d2", readingMinutes: 1 },
  });

  const paginas = JSON.parse(readFileSync(join(DATOS, "pages.json"), "utf8")).data;
  for (const pg of paginas) {
    const { image, ...datos } = limpiar(pg);
    await publicar("api::page.page", { ...datos, image: portada });
  }

  console.log(`[semilla] listo: ${posts.length + 1} artículos (incluido el canario), ${autores.size} autores, ${paginas.length} páginas, 4 usuarios de prueba`);
} finally {
  await app.destroy();
}
process.exit(0);
