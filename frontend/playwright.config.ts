import { defineConfig, devices } from "@playwright/test";

/*
 * Etapa 2 (alfa): el sitio compilado (`next build` + `next start`) contra el Strapi de pruebas (pruebas/strapi:
 * SQLite, semilla con un artículo canario y un borrador), en Chromium, Firefox y WebKit.
 *
 * Seguridad: las pruebas solo se lanzan contra localhost o contra un host de pruebas que el responsable añada a
 * E2E_HOSTS_PERMITIDOS. Cualquier otro destino (producción, la API de Render) se rechaza antes de empezar.
 */
const PUERTO = Number(process.env.E2E_PUERTO ?? 3100);
const BASE = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PUERTO}`;
const STRAPI = process.env.E2E_STRAPI_URL ?? "http://127.0.0.1:1337";
const PERMITIDOS = ["127.0.0.1", "localhost", "::1", ...(process.env.E2E_HOSTS_PERMITIDOS ?? "").split(",").filter(Boolean)];
for (const url of [BASE, STRAPI]) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (!PERMITIDOS.includes(host)) throw new Error(`[e2e] host no permitido: ${host}. Solo localhost o E2E_HOSTS_PERMITIDOS.`);
}
const externo = Boolean(process.env.E2E_BASE_URL);
const INFORMES = "../calidad/informes/e2e";

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: `${INFORMES}/artefactos`,
  // Capturas de referencia por sistema: solo las de Linux (Actions) se versionan
  snapshotPathTemplate: "{testDir}/__capturas__/{platform}/{projectName}/{arg}{ext}",
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: "disabled", caret: "hide", scale: "css" } },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 30_000,
  reporter: [
    ["list"],
    ["html", { outputFolder: `${INFORMES}/html`, open: "never" }],
    ["junit", { outputFile: `${INFORMES}/junit.xml` }],
    ["json", { outputFile: `${INFORMES}/resultado.json` }],
  ],
  use: {
    baseURL: BASE,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "es-CR",
  },
  projects: [
    // Contrato con Strapi: sin navegador, una sola vez (tests/contrato)
    { name: "contrato", testDir: "tests/contrato", use: { baseURL: STRAPI } },
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "movil-webkit", use: { ...devices["iPhone 13"] }, grep: /@movil/ },
    // Regresión visual (tests/visual): solo Chromium, para no multiplicar capturas de referencia
    { name: "visual-escritorio", testDir: "tests/visual", use: { ...devices["Desktop Chrome"] } },
    { name: "visual-movil", testDir: "tests/visual", use: { ...devices["Pixel 7"] } },
  ],
  // En orden: primero Strapi, luego el sitio compilado. Las páginas leen Strapi en cada petición (cache: no-store)
  webServer: externo
    ? undefined
    : [
        {
          command: "npm --prefix ../pruebas/strapi run start",
          url: `${STRAPI}/_health`,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
        },
        {
          command: `npm run build && npm run start -- -p ${PUERTO}`,
          url: `${BASE}/`,
          reuseExistingServer: !process.env.CI,
          timeout: 240_000,
          env: { STRAPI_INTERNAL_URL: STRAPI, NEXT_PUBLIC_API_URL: STRAPI },
        },
      ],
});
