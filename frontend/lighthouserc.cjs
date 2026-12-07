/*
 * Lighthouse CI (etapa 2): el sitio compilado contra el Strapi de pruebas, perfil móvil de Lighthouse, mediana de
 * 3 ejecuciones por página. Requiere `next build` hecho (lo deja `npm run test:e2e`) y el Strapi de pruebas en
 * marcha. Solo se mide localhost.
 *
 * Umbrales: Core Web Vitals y categorías como en ABR. Presupuestos de peso calibrados con la primera medición en
 * Actions (ejecución 47932642598, 07-12-2026) más ~10 %: bloquean que EMPEORE, no dan el peso actual por bueno.
 * Las imágenes se sirven a tamaño completo con <img> (hallazgo DIEGO-PERF-01 en calidad/LEEME-DIEGO.md): al
 * optimizarlas, bajar image y total hacia 400 KB y 1000 KB.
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
        // Medido: 872 KB en / y en el artículo, 1255 KB en /estrategia (DIEGO-PERF-01)
        "resource-summary:image:size": ["error", { maxNumericValue: 1400 * KB }],
        "resource-summary:stylesheet:size": ["error", { maxNumericValue: 60 * KB }],
        // Medido: 1164 KB en / y en el artículo, 1545 KB en /estrategia
        "resource-summary:total:size": ["error", { maxNumericValue: 1750 * KB }],
        // Las imágenes llegan de Strapi, otro origen (aquí 127.0.0.1:1337; en producción, la API): Lighthouse las cuenta
        // como terceros. Medido: 2 peticiones (foto de portada y del autor). Comprobado en local el 07-12-2026.
        "resource-summary:third-party:count": [nivelBP, { maxNumericValue: 3 }],
      },
    },
    upload: {
      target: "filesystem",
      outputDir: "../calidad/informes/lighthouse",
    },
  },
};
