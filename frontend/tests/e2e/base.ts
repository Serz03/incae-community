import { test as base, expect } from "@playwright/test";

/** Datos que solo existen en el Strapi de pruebas (pruebas/strapi/semilla.mjs y datos-semilla/). */
export const CANARIO = {
  slug: "canario-pruebas-e2e",
  titulo: "Artículo canario de pruebas",
  frase: "CANARIO-ABR-7f3c",
};
export const DESTACADO = {
  slug: "nearshoring",
  titulo: "Nearshoring, Competitividad Operativa y Cadenas Regionales de Valor",
};
export const BORRADOR = { slug: "borrador-pruebas-e2e", marca: "BORRADOR-ABR-91d2" };
/** Páginas simples sembradas con showInMenu = true (salen en el menú de la cabecera). */
export const PAGINAS_MENU = [
  ["estrategia", "Estrategia"],
  ["innovacion", "Innovación"],
  ["sostenibilidad", "Sostenibilidad"],
  ["liderazgo", "Liderazgo"],
  ["regional-insights", "Regional Insights"],
] as const;

/**
 * Ruido conocido que no es un fallo del sitio. Cada entrada, con su motivo:
 * - WebKit informa como error las precargas RSC (`?_rsc=`) que se cancelan al navegar a otra página.
 */
const RUIDO = [/\?_rsc=\S+ due to access control checks/];

/**
 * Cada prueba falla si la página lanza un error de JavaScript o escribe un error en la consola: así una regresión
 * que no rompe lo visible (hidratación, recursos 404) también bloquea.
 */
export const test = base.extend<{ erroresConsola: string[] }>({
  erroresConsola: [
    async ({ page }, usar) => {
      const errores: string[] = [];
      const documentos = new Set<string>();
      page.on("request", (r) => {
        if (r.isNavigationRequest()) documentos.add(r.url());
      });
      page.on("pageerror", (e) => {
        if (!RUIDO.some((x) => x.test(e.message))) errores.push(`pageerror: ${e.message}`);
      });
      page.on("console", (m) => {
        if (m.type() !== "error" || RUIDO.some((x) => x.test(m.text()))) return;
        // El estado HTTP de un documento (p. ej. la página 404 pedida a propósito) no es un recurso roto
        if (/Failed to load resource/.test(m.text()) && documentos.has(m.location().url)) return;
        errores.push(`console: ${m.text()} (${m.location().url})`);
      });
      await usar(errores);
      expect(errores, "errores de JavaScript o de consola en la página").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
