/*
 * Lighthouse CI (etapa 2): el sitio compilado contra el Strapi de pruebas, perfil móvil de Lighthouse, mediana de
 * 3 ejecuciones por página. Requiere `next build` hecho (lo deja `npm run test:e2e`) y el Strapi de pruebas en
 * marcha. Solo se mide localhost.
 *
 * Umbrales: los de Core Web Vitals y de ABR como punto de partida; los presupuestos de peso se fijan con la primera
 * medición en Actions (calidad/LEEME-DIEGO.md). Bloquean regresiones.
 */
const PUERTO = process.env.LHCI_PUERTO ?? "3100";
const BASE = `http://localhost:${PUERTO}`;
// `next start` hereda este entorno: sin él, las páginas lanzan «Las URLs de Strapi no están configuradas»
process.env.STRAPI_INTERNAL_URL ??= "http://127.0.0.1:1337";
process.env.NEXT_PUBLIC_API_URL ??= "http://127.0.0.1:1337";

const KB = 1024;
// En un PC con antivirus que inyecta scripts por HTTP, buenas prácticas y terceros dan falsos fallos: fuera de CI
// esas dos aserciones solo avisan. En Actions bloquean.
const nivelBP = process.env.CI ? "error" : "warn";

module.exports = {
  ci: {
    collect: {
      startServerCommand: `npm run start -- -p ${PUERTO}`,
      startServerReadyPattern: "Ready in",
      startServerReadyTimeout: 60000,
      url: ["/", "/articulos/canario-pruebas-e2e", "/estrategia"].map((r) => `${BASE}${r}`),
      numberOfRuns: 3,
      settings: {
        chromeFlags: "--no-sandbox --headless=new",
        blockedUrlPatterns: ["*kaspersky-labs.com*"],
      },
    },
    assert: {
      assertions: {
        "categories:performance": ["error", { minScore: 0.8, aggregationMethod: "median-run" }],
        "categories:accessibility": ["error", { minScore: 0.95, aggregationMethod: "median-run" }],
        "categories:best-practices": [nivelBP, { minScore: 0.9, aggregationMethod: "median-run" }],
        "categories:seo": ["error", { minScore: 0.9, aggregationMethod: "median-run" }],
        // Core Web Vitals (simulados): límite «necesita mejorar» de LCP (4 s); el objetivo «bueno» es 2,5 s
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.1, aggregationMethod: "median-run" }],
        "total-blocking-time": ["error", { maxNumericValue: 400, aggregationMethod: "median-run" }],
        "largest-contentful-paint": ["error", { maxNumericValue: 4000, aggregationMethod: "median-run" }],
        // Presupuestos de peso transferido
        "resource-summary:script:size": ["error", { maxNumericValue: 240 * KB }],
        "resource-summary:font:size": ["error", { maxNumericValue: 300 * KB }],
        "resource-summary:image:size": ["error", { maxNumericValue: 600 * KB }],
        "resource-summary:stylesheet:size": ["error", { maxNumericValue: 60 * KB }],
        "resource-summary:total:size": ["error", { maxNumericValue: 1500 * KB }],
        "resource-summary:third-party:count": [nivelBP, { maxNumericValue: 0 }],
      },
    },
    upload: {
      target: "filesystem",
      outputDir: "../calidad/informes/lighthouse",
    },
  },
};
