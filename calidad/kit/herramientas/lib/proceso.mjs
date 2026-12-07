import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Ejecuta un comando y devuelve { codigo, salida, ms }. Con `shell` (texto) usa la shell del sistema, para los
 * comandos que escribe el proyecto en su configuración; con un ejecutable y argumentos no pasa por la shell.
 * Si se da `log`, guarda la salida completa en ese archivo. `alAgotar` se llama si se agota `tiempoMax`.
 */
export function ejecutar(cmd, args = [], { cwd, log, shell = false, env, tiempoMax = 15 * 60_000, alAgotar } = {}) {
  return new Promise((ok) => {
    const inicio = Date.now();
    let salida = "";
    const hijo = spawn(cmd, args, { cwd, shell, env: { ...process.env, ...env }, windowsHide: true });
    const temporizador = setTimeout(() => {
      salida += `\n[kit] tiempo agotado (${tiempoMax / 1000} s): proceso detenido\n`;
      hijo.kill();
      // Detener el cliente no siempre detiene lo que lanzó (p. ej. un contenedor de Docker)
      if (alAgotar) Promise.resolve().then(alAgotar).catch(() => {});
    }, tiempoMax);
    hijo.stdout.on("data", (d) => (salida += d));
    hijo.stderr.on("data", (d) => (salida += d));
    hijo.on("error", (e) => {
      clearTimeout(temporizador);
      ok({ codigo: 127, salida: `${salida}\n[kit] no se pudo ejecutar ${cmd}: ${e.message}`, ms: Date.now() - inicio });
    });
    hijo.on("close", (codigo) => {
      clearTimeout(temporizador);
      if (log) {
        mkdirSync(dirname(log), { recursive: true });
        writeFileSync(log, salida);
      }
      ok({ codigo: codigo ?? 1, salida, ms: Date.now() - inicio });
    });
  });
}

/** Últimas n líneas no vacías, sin códigos de color. */
export const cola = (texto, n = 25) =>
  texto
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(-n)
    .join("\n");
