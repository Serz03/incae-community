/* Cálculos de la carga ligera (E4-CARGA), sin red: se prueban en tests/carga.test.mjs. */

/** Percentil por el método del rango más cercano. Función pura. */
export function percentil(valores, p) {
  if (!valores.length) return undefined;
  const v = [...valores].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1))];
}

/** Hallazgos a partir de las estadísticas por ruta. Función pura. */
export function evaluarCarga(stats, { p95_ms = 1000, error_max = 0.01 } = {}) {
  const h = [];
  for (const s of stats) {
    if (s.p95 > p95_ms) h.push({ regla: "carga:p95", severidad: "alta", titulo: `${s.ruta}: p95 ${Math.round(s.p95)} ms (máximo ${p95_ms})` });
    if (s.errores / Math.max(1, s.total) > error_max)
      h.push({ regla: "carga:errores", severidad: "alta", titulo: `${s.ruta}: ${s.errores} de ${s.total} peticiones con error (${((100 * s.errores) / s.total).toFixed(1)} %, máximo ${100 * error_max} %)`, evidencia: Object.entries(s.estados).map(([k, n]) => `${k}: ${n}`).join(" · ") });
  }
  return h;
}

