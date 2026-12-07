import { BORRADOR, CANARIO, DESTACADO, PAGINAS_MENU, expect, test } from "./base";

/*
 * Recorridos del sitio de Diego (app/) contra el Strapi de pruebas. Cada página lee Strapi en cada petición:
 * si el canario aparece, el sitio está leyendo ese Strapi y no otra fuente.
 * Requisitos: ISTQB (pruebas de sistema), ASVS V4 (lo no publicado no se muestra).
 */

test.describe("portada (app/page.tsx)", () => {
  test("muestra el artículo destacado y «Lo más reciente» con el canario @movil", async ({ page }) => {
    const r = await page.goto("/");
    expect(r?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: DESTACADO.titulo })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Lo más reciente" })).toBeVisible();
    await expect(page.getByText(CANARIO.titulo).first()).toBeVisible();
    // Sin desbordamiento horizontal (móvil y escritorio)
    const ancho = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(ancho, "la página se desborda en horizontal").toBeLessThanOrEqual(1);
  });

  test("del destacado se llega a su artículo", async ({ page }) => {
    await page.goto("/");
    await page.locator(`a[href="/articulos/${DESTACADO.slug}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/articulos/${DESTACADO.slug}$`));
    await expect(page.getByRole("heading", { level: 1, name: DESTACADO.titulo })).toBeVisible();
  });

  test("el borrador no publicado no sale en la portada", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("body")).not.toContainText(BORRADOR.marca);
  });
});

test.describe("artículo (app/articulos/[slug]/page.tsx)", () => {
  test("el canario muestra cabecera, edición, autor, bloques y referencias @movil", async ({ page }) => {
    const r = await page.goto(`/articulos/${CANARIO.slug}`);
    expect(r?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: CANARIO.titulo })).toBeVisible();
    await expect(page.getByText("Volumen 1")).toBeVisible();
    await expect(page.getByText("Roberto Méndez S.").first()).toBeVisible();
    // Cada tipo de bloque de la zona dinámica que el sitio sabe pintar
    await expect(page.getByText("Sección de prueba")).toBeVisible();
    await expect(page.getByText(CANARIO.frase).first()).toBeVisible();
    await expect(page.getByText("Cita de prueba del canario.")).toBeVisible();
    await expect(page.getByText("Punto uno")).toBeVisible();
    await expect(page.getByText("Pie de figura del canario.")).toBeVisible();
    await expect(page.getByRole("img", { name: "Figura de prueba" })).toBeVisible();
    await expect(page.getByText("Referencia de prueba")).toBeVisible();
  });

  test("las imágenes del artículo cargan desde Strapi", async ({ page }) => {
    await page.goto(`/articulos/${CANARIO.slug}`);
    const rotas = await page.evaluate(async () => {
      const imgs = [...document.images];
      for (const i of imgs) i.loading = "eager"; // las diferidas bajo el pliegue no cargarían nunca
      await Promise.all(
        imgs.map((i) =>
          i.complete
            ? null
            : new Promise((r) => {
                i.addEventListener("load", r, { once: true });
                i.addEventListener("error", r, { once: true });
              }),
        ),
      );
      return imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src);
    });
    expect(rotas, "imágenes que no cargan").toEqual([]);
  });

  test("un borrador no publicado no se puede abrir", async ({ page }) => {
    await page.goto(`/articulos/${BORRADOR.slug}`);
    await expect(page.locator("body")).not.toContainText(BORRADOR.marca);
    await expect(page.getByRole("heading", { name: "Artículo no encontrado" })).toBeVisible();
  });

  /*
   * HALLAZGO DIEGO-01 (calidad/LEEME-DIEGO.md): un slug inexistente responde 200 con «Artículo no encontrado» en vez
   * de 404 (no llama a notFound()). Los buscadores indexan esas páginas como contenido. `test.fail` deja constancia:
   * la prueba pasa a rojo cuando se corrija, para quitar entonces esta marca.
   */
  test("un artículo inexistente responde 404", async ({ page }) => {
    test.fail(true, "DIEGO-01: app/articulos/[slug] responde 200 a un slug inexistente");
    const r = await page.goto("/articulos/no-existe-e2e");
    expect(r?.status()).toBe(404);
  });
});

test.describe("páginas simples (app/[slug]/page.tsx) y menú", () => {
  test("el menú de la cabecera lista las páginas con showInMenu y llevan a su página", async ({ page }) => {
    await page.goto("/");
    const menu = page.getByRole("navigation", { name: "Navegación principal" });
    for (const [, titulo] of PAGINAS_MENU) await expect(menu.getByRole("link", { name: titulo })).toBeVisible();
    await menu.getByRole("link", { name: PAGINAS_MENU[0][1] }).click();
    await expect(page).toHaveURL(new RegExp(`/${PAGINAS_MENU[0][0]}$`));
    await expect(page.getByRole("heading", { level: 1, name: PAGINAS_MENU[0][1] })).toBeVisible();
  });

  for (const [slug, titulo] of PAGINAS_MENU) {
    test(`/${slug} responde 200 con su título`, async ({ page }) => {
      const r = await page.goto(`/${slug}`);
      expect(r?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1, name: titulo })).toBeVisible();
    });
  }

  test("una página inexistente responde 404", async ({ page }) => {
    const r = await page.goto("/pagina-que-no-existe-e2e");
    expect(r?.status()).toBe(404);
  });

  test("el logo vuelve a la portada", async ({ page }) => {
    await page.goto(`/${PAGINAS_MENU[1][0]}`);
    await page.getByRole("link", { name: "America's Business Review" }).first().click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("artículo estático (app/articulos/escalamiento-corporativo)", () => {
  test("responde 200 y muestra su título", async ({ page }) => {
    const r = await page.goto("/articulos/escalamiento-corporativo");
    expect(r?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
