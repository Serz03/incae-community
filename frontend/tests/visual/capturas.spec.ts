import { expect, test } from "@playwright/test";

/*
 * Regresión visual: captura de página completa comparada con la de referencia (tests/visual/__capturas__/<sistema>/).
 * Chromium en escritorio y móvil, contra el Strapi de pruebas (fechas fijas en la semilla).
 *
 * Las capturas dependen del sistema (fuentes y suavizado): las de referencia que cuentan son las de Linux, que se
 * generan en Actions (artefacto «calidad-etapa2-capturas-linux») y se versionan. Las de Windows o macOS quedan solo
 * en el equipo (.gitignore). Un cambio de diseño intencionado se acepta regenerando las capturas en Actions y
 * revisando la diferencia en el commit (calidad/LEEME-DIEGO.md). Umbral: 1 % de píxeles distintos.
 */
const PAGINAS = [
  ["portada", "/"],
  ["articulo", "/articulos/canario-pruebas-e2e"],
  ["pagina", "/estrategia"],
  ["articulo-estatico", "/articulos/escalamiento-corporativo"],
] as const;

for (const [nombre, ruta] of PAGINAS) {
  test(`${nombre}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(ruta);
    await page.waitForLoadState("networkidle");
    // Imágenes diferidas: se cargan todas y se espera a que estén decodificadas (sin huecos en la captura)
    await page.evaluate(async () => {
      const imgs = [...document.images];
      for (const img of imgs) img.loading = "eager";
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? img.decode().catch(() => {})
            : new Promise((r) => {
                img.addEventListener("load", () => img.decode().catch(() => {}).then(r), { once: true });
                img.addEventListener("error", r, { once: true });
              }),
        ),
      );
      await document.fonts.ready;
    });
    await expect(page).toHaveScreenshot(`${nombre}.png`, { fullPage: true });
  });
}
