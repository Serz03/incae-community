import AxeBuilder from "@axe-core/playwright";
import { CANARIO, DESTACADO, PAGINAS_MENU, expect, test } from "./base";

/*
 * Accesibilidad automática con axe-core (WCAG 2.2 A y AA). Bloquea: impacto «serious» o «critical».
 * Lo «moderate» o «minor» se adjunta al informe sin bloquear. El sitio tiene un solo tema (claro).
 * axe detecta en torno a un tercio de los problemas de WCAG: no sustituye la revisión manual (teclado, lector de
 * pantalla), que está en la lista de la etapa 4.
 */
const PAGINAS = [
  "/",
  `/articulos/${CANARIO.slug}`,
  `/articulos/${DESTACADO.slug}`,
  `/${PAGINAS_MENU[0][0]}`,
  "/articulos/escalamiento-corporativo",
];
const BLOQUEA = new Set(["serious", "critical"]);

for (const ruta of PAGINAS) {
  test(`axe WCAG 2.2 AA · ${ruta}`, async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(ruta);
    await page.waitForLoadState("networkidle");

    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const resumen = r.violations.map((v) => ({
      regla: v.id,
      impacto: v.impact,
      ayuda: v.help,
      url: v.helpUrl,
      nodos: v.nodes.slice(0, 5).map((n) => ({ selector: n.target.join(" "), detalle: n.failureSummary })),
      total_nodos: v.nodes.length,
    }));
    await info.attach("axe.json", { body: JSON.stringify(resumen, null, 2), contentType: "application/json" });
    const graves = resumen.filter((v) => BLOQUEA.has(v.impacto ?? ""));
    expect(graves, `infracciones graves de accesibilidad en ${ruta}`).toEqual([]);
  });
}
