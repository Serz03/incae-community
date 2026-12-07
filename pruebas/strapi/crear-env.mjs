#!/usr/bin/env node
/*
 * Crea pruebas/strapi/.env con secretos aleatorios de prueba y SQLite. No reutiliza ningún valor del backend
 * original. Si el .env ya existe no lo toca (usa --forzar para regenerarlo). El archivo está en .gitignore.
 * Uso: node pruebas/strapi/crear-env.mjs [--forzar]
 */
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const destino = join(dirname(fileURLToPath(import.meta.url)), ".env");
if (existsSync(destino) && !process.argv.includes("--forzar")) {
  console.log(`[crear-env] ya existe ${destino}; no se modifica`);
  process.exit(0);
}
const s = () => randomBytes(24).toString("base64");
const lineas = [
  "# Generado por crear-env.mjs: secretos de PRUEBA, solo para localhost. No usar en ningún despliegue.",
  "HOST=127.0.0.1",
  "PORT=1337",
  `APP_KEYS=${[s(), s(), s(), s()].join(",")}`,
  `API_TOKEN_SALT=${s()}`,
  `ADMIN_JWT_SECRET=${s()}`,
  `TRANSFER_TOKEN_SALT=${s()}`,
  `JWT_SECRET=${s()}`,
  `ENCRYPTION_KEY=${s()}`,
  "DATABASE_CLIENT=sqlite",
  "DATABASE_FILENAME=.tmp/pruebas.db",
  "STRAPI_TELEMETRY_DISABLED=true",
  "FLAG_NPS=false",
  "FLAG_PROMOTE_EE=false",
  "",
];
writeFileSync(destino, lineas.join("\n"), { mode: 0o600 });
console.log(`[crear-env] escrito ${destino}`);
