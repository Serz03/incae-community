import { expect, test } from "@playwright/test";
import {
  Bloque,
  COMPONENTES,
  Pagina,
  PaginaMenu,
  PostAnidado,
  PostAutores,
  PostBase,
  PostEdicion,
  PostPortada,
  respuestaDe,
  validar,
  type Esquema,
} from "./esquema";

/*
 * Contrato entre el sitio (consumidor) y Strapi (proveedor), contra el Strapi de pruebas (pruebas/strapi, mismo
 * esquema que backend/ en 94d49ab). Se piden EXACTAMENTE las consultas que hace el código del sitio y se comprueba
 * que la respuesta trae lo que ese código lee. Si cambia el modelo del CMS o una consulta, falla aquí y no en
 * producción (donde el sitio lanza un error o muestra la portada vacía).
 *
 * Límite: la copia de pruebas está congelada. Si cambia backend/src, hay que volver a copiarla (pruebas/strapi/LEEME.md).
 * Requisitos: ISTQB (pruebas de integración y de contrato), ASVS V4 (Public solo lee lo publicado).
 */

const SLUG = "canario-pruebas-e2e";
const s = encodeURIComponent(SLUG);

// Copiadas literalmente del código (si se cambian allí, se cambian aquí)
const CONSULTAS: [string, string, Esquema][] = [
  [
    "portada · destacado (app/page.tsx)",
    "/api/posts?" +
      [
        "filters[isFeatured][$eq]=true",
        "populate[heroImage]=true",
        "populate[authors][populate][photo]=true",
        "populate[authors][populate][contributorType]=true",
        "pagination[pageSize]=1",
      ].join("&"),
    PostPortada,
  ],
  [
    "portada · lo más reciente (app/page.tsx)",
    "/api/posts?" +
      [
        "filters[isFeatured][$eq]=false",
        "sort=publishedAt:desc",
        "pagination[pageSize]=3",
        "populate[heroImage]=true",
        "populate[authors][populate][photo]=true",
        "populate[authors][populate][contributorType]=true",
      ].join("&"),
    PostPortada,
  ],
  ["artículo · base (populate=*)", `/api/posts?filters[slug][$eq]=${s}&populate=*`, PostBase],
  [
    "artículo · bloques anidados",
    `/api/posts?filters[slug][$eq]=${s}` +
      `&populate[content][on][article.list-block][populate][items]=true` +
      `&populate[content][on][article.image-block][populate][image]=true`,
    PostAnidado,
  ],
  ["artículo · edición", `/api/posts?filters[slug][$eq]=${s}&populate=edicion`, PostEdicion],
  [
    "artículo · autores con foto y contributorType",
    `/api/posts?filters[slug][$eq]=${s}&populate[authors][populate][photo]=true&populate[authors][populate][contributorType]=true`,
    PostAutores,
  ],
  ["página simple (app/[slug]/page.tsx)", `/api/pages?filters[slug][$eq]=estrategia&populate=image`, Pagina],
  ["menú de la cabecera (site-header.tsx)", `/api/pages?filters[showInMenu][$eq]=true&sort=createdAt:asc`, PaginaMenu],
];

test.describe("consultas del sitio", () => {
  for (const [nombre, ruta, esquema] of CONSULTAS) {
    test(`${nombre}: responde 200 con la forma que el sitio lee`, async ({ request }) => {
      const r = await request.get(ruta);
      expect(r.status(), `GET ${ruta}`).toBe(200);
      const cuerpo = await r.json();
      expect(validar(respuestaDe(esquema), cuerpo)).toEqual([]);
      expect(cuerpo.data.length, "la semilla debe dar al menos un resultado").toBeGreaterThan(0);
    });
  }

  test("la portada recibe un destacado y tres recientes (pageSize que pide el sitio)", async ({ request }) => {
    const [destacado, recientes] = await Promise.all([request.get(CONSULTAS[0][1]), request.get(CONSULTAS[1][1])]);
    expect((await destacado.json()).data).toHaveLength(1);
    expect((await recientes.json()).data).toHaveLength(3);
  });

  /** Une la consulta base y la anidada exactamente como app/articulos/[slug]/page.tsx (clave `${__component}-${id}`). */
  async function contenidoUnido(request: import("@playwright/test").APIRequestContext) {
    type B = { __component: string; id: number; [k: string]: unknown };
    const base: B[] = (await (await request.get(CONSULTAS[2][1])).json()).data[0].content;
    const anidado: B[] = (await (await request.get(CONSULTAS[3][1])).json()).data[0].content;
    const clave = (b: B) => `${b.__component}-${b.id}`;
    const porClave = new Map(anidado.map((b) => [clave(b), b]));
    return { base, anidado, unido: base.map((b) => ({ ...b, ...(porClave.get(clave(b)) ?? {}) })), clave };
  }

  test("cada bloque de la consulta anidada existe en la base (si no, el sitio lo perdería al unir)", async ({ request }) => {
    const { base, anidado, clave } = await contenidoUnido(request);
    const enBase = new Set(base.map(clave));
    expect(anidado.map(clave).filter((k) => !enBase.has(k))).toEqual([]);
  });

  test("tras unir, cada bloque tiene lo que su componente pinta (items, image.url…)", async ({ request }) => {
    const { unido } = await contenidoUnido(request);
    unido.forEach((b, i) => expect(validar(Bloque, b, `content[${i}]`)).toEqual([]));
  });

  test("la semilla cubre cada tipo de bloque que el sitio sabe pintar", async ({ request }) => {
    const { unido } = await contenidoUnido(request);
    const vistos = new Set(unido.map((c) => c.__component));
    expect(Object.keys(COMPONENTES).filter((c) => !vistos.has(c)), "bloques sin ejemplo en la semilla").toEqual([]);
  });

  test("los slugs de artículos y páginas son únicos (el sitio busca por slug)", async ({ request }) => {
    for (const ruta of ["/api/posts?pagination[pageSize]=100", "/api/pages?pagination[pageSize]=100"]) {
      const slugs: string[] = (await (await request.get(ruta)).json()).data.map((x: { slug: string }) => x.slug);
      expect(slugs.filter((x, i) => slugs.indexOf(x) !== i), ruta).toEqual([]);
    }
  });
});

test.describe("permisos del rol público (semilla: solo find/findOne)", () => {
  // El sitio solo lee. Si Public pudiera escribir, cualquiera podría alterar la revista sin iniciar sesión.
  // Límite: los permisos REALES de producción están en la base de datos de Diego; aquí se prueba la política esperada.
  const ESCRITURAS = [
    ["POST", "/api/posts"],
    ["PUT", "/api/posts/contrato-inexistente"],
    ["DELETE", "/api/posts/contrato-inexistente"],
    ["POST", "/api/pages"],
    ["POST", "/api/authors"],
    ["POST", "/api/upload"],
  ] as const;
  for (const [metodo, ruta] of ESCRITURAS) {
    test(`${metodo} ${ruta} sin sesión se rechaza`, async ({ request }) => {
      const r = await request.fetch(ruta, { method: metodo, data: { data: { title: "contrato" } } });
      expect([401, 403, 405], `${metodo} ${ruta} devolvió ${r.status()}`).toContain(r.status());
    });
  }

  test("la lista de usuarios no es pública", async ({ request }) => {
    expect([401, 403]).toContain((await request.get("/api/users")).status());
  });

  test("la consulta normal no trae borradores", async ({ request }) => {
    const r = await request.get("/api/posts?filters[slug][$eq]=borrador-pruebas-e2e");
    expect(r.status()).toBe(200);
    expect((await r.json()).data).toEqual([]);
  });

  /*
   * FALLO CONOCIDO (BACK-04, INFORME-CICLO-1 de abr-rediseno-entrega): en Strapi 5, quien tiene `find` puede pedir
   * `?status=draft` y recibe los borradores. Se corrige en el backend. `test.fail` deja constancia: la prueba pasa
   * a rojo cuando se corrija, para quitar esta marca entonces.
   */
  test("sin sesión no se leen borradores con ?status=draft", async ({ request }) => {
    test.fail(true, "BACK-04: Strapi 5 entrega borradores al rol Public con ?status=draft");
    const r = await request.get("/api/posts?status=draft&filters[slug][$eq]=borrador-pruebas-e2e");
    const datos = r.ok() ? (await r.json()).data : [];
    expect(datos, "el borrador no publicado salió por la API pública").toEqual([]);
  });
});
