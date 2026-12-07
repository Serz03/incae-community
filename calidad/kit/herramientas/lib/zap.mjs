/*
 * Argumentos de `docker run` para ZAP. El escaneo activo (modo completo) lleva un presupuesto DENTRO de ZAP:
 * scanner.maxScanDurationInMins y scanner.maxRuleDurationInMins. Así termina a tiempo y escribe su informe,
 * en vez de que lo corte el límite del paso de Actions sin informe.
 */
export function presupuestoZap(cfg = {}) {
  const max = cfg.minutos_max ?? 20;
  const arana = cfg.minutos_arana ?? 2;
  // Margen para descargar la imagen, arrancar ZAP, el escaneo pasivo y el informe
  const ataque = cfg.minutos_ataque ?? Math.max(5, max - arana - 10);
  const regla = cfg.minutos_regla ?? Math.min(5, ataque);
  return { max, arana, ataque, regla };
}

export function argumentosZap({ modo, cfg = {}, objetivo, salida, nombre }) {
  const p = presupuestoZap(cfg);
  const guion = modo === "completo" ? "zap-full-scan.py" : "zap-baseline.py";
  const args = ["run", "--rm", "--name", nombre, "--network", "host", "-v", `${salida}:/zap/wrk:rw`, cfg.imagen, guion,
    "-t", objetivo, "-m", String(p.arana), "-J", "zap.json", "-r", "zap.html", "-I"];
  if (modo === "completo")
    args.push("-z", `-config scanner.maxScanDurationInMins=${p.ataque} -config scanner.maxRuleDurationInMins=${p.regla}`);
  return args;
}

/** Configuración efectiva: el modo completo hereda de etapa2.zap y SUMA las excepciones de las dos etapas. */
export function configZap(config = {}, modo = "baseline") {
  const base = config.etapa2?.zap ?? {};
  if (modo !== "completo") return base;
  const propia = config.etapa4?.zap ?? {};
  return { ...base, ...propia, aceptados: [...(base.aceptados ?? []), ...(propia.aceptados ?? [])] };
}
