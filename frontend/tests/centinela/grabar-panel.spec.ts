import { test, expect, chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/*
 * El editor recorre el panel de Strapi de pruebas como lo haría en su trabajo: lista de artículos, un artículo, autores,
 * ediciones y la biblioteca de medios. Las credenciales son las de prueba que genera la semilla
 * (pruebas/strapi/.credenciales-pruebas.json, fuera de git) y no se muestran.
 */
const RAIZ = join(__dirname, "..", "..", "..");
const CREDENCIALES = join(RAIZ, "pruebas", "strapi", ".credenciales-pruebas.json");
const HAR = join(RAIZ, "calidad", "informes", "centinela", "panel-editor.har");

test("el editor usa el panel (grabación HAR para Centinela)", async ({ baseURL }) => {
  test.skip(!existsSync(CREDENCIALES), "sin credenciales de prueba: ejecuta la semilla del Strapi de pruebas");
  const { roles } = JSON.parse(readFileSync(CREDENCIALES, "utf8"));
  mkdirSync(dirname(HAR), { recursive: true });

  const navegador = await chromium.launch();
  const contexto = await navegador.newContext({
    baseURL,
    // Solo la API del panel y la de contenido; sin cuerpos (Centinela pide de nuevo la respuesta de referencia)
    recordHar: { path: HAR, content: "omit", urlFilter: /\/(admin\/(?!.*\.(js|css|png|svg|woff2?)$)|content-manager|upload|i18n|users-permissions|content-type-builder|api)\b/ },
  });
  const pagina = await contexto.newPage();

  await pagina.goto("/admin/auth/login");
  await pagina.locator('input[name="email"]').fill(roles.editor.email);
  await pagina.locator('input[name="password"]').fill(roles.editor.password);
  await pagina.locator('button[type="submit"]').click();
  await expect(pagina).not.toHaveURL(/auth\/login/, { timeout: 30_000 });

  const visitar = async (ruta: string) => {
    await pagina.goto(ruta);
    await pagina.waitForLoadState("networkidle");
  };
  await visitar("/admin/content-manager/collection-types/api::post.post");
  // Abre el primer artículo de la lista
  await pagina.getByRole("row").nth(1).click();
  await pagina.waitForLoadState("networkidle");
  await expect(pagina).toHaveURL(/api::post\.post\/\w+/);
  await visitar("/admin/content-manager/collection-types/api::author.author");
  await visitar("/admin/content-manager/collection-types/api::edition.edition");
  await visitar("/admin/content-manager/collection-types/api::page.page");
  await visitar("/admin/plugins/upload");
  await visitar("/admin/me");

  await contexto.close();
  await navegador.close();
  expect(existsSync(HAR)).toBe(true);
});
