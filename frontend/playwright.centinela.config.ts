import { defineConfig, devices } from "@playwright/test";

/*
 * Grabación para Centinela (etapa 4, E4-REPLAY): el editor usa el panel de Strapi DE PRUEBAS y Playwright guarda las
 * peticiones en un HAR (calidad/informes/centinela/panel-editor.har, fuera de git). Centinela repite luego esas
 * peticiones con roles menores. Requiere el Strapi de pruebas en marcha (npm run strapi:pruebas y su start).
 * Solo localhost: el panel real (Render) no se toca nunca.
 */
const STRAPI = process.env.STRAPI_INTERNAL_URL ?? "http://127.0.0.1:1337";
const host = new URL(STRAPI).hostname;
if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`[centinela] host no permitido para grabar: ${host}`);

export default defineConfig({
  testDir: "tests/centinela",
  timeout: 120_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: STRAPI, trace: "off", screenshot: "only-on-failure" },
  outputDir: "../calidad/informes/centinela/playwright",
});
