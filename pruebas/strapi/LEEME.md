# Strapi de pruebas (etapa 2 · alfa)

Copia del backend de ABR **solo para pruebas locales y de CI**. No se despliega ni se conecta a la API de Render.

- **Origen:** `incae-community/backend`, commit `94d49ab` (copia de los archivos versionados con `git archive`).
- **Se dejaron fuera:** `.env` (versionado en el original con la contraseña de PostgreSQL: hallazgo BACK-01),
  `dist/` (BACK-02), `scripts/` (el original `seed-mvp-rest.js` escribe por defecto en
  `https://incae-backend.onrender.com`), `Dockerfile` y un archivo vacío `Strapi`.
- **Cambios respecto al original:** ninguno en `config/` ni en `src/`. Solo se añadieron `crear-env.mjs`,
  `semilla.mjs`, este archivo y entradas de `.gitignore`.

## Uso

```powershell
cd pruebas/strapi
node crear-env.mjs            # .env con secretos aleatorios de prueba y SQLite (no se versiona)
npm ci
npm run build                 # panel de administración
node semilla.mjs --reiniciar  # base nueva: permisos, usuarios de prueba, contenido y artículo canario
npm run start                 # http://127.0.0.1:1337
```

Frontend contra este Strapi (en otra terminal):

```powershell
cd frontend
$env:STRAPI_INTERNAL_URL = "http://127.0.0.1:1337"; $env:NEXT_PUBLIC_API_URL = "http://127.0.0.1:1337"; npm run dev -- -p 3002
```

## Qué siembra

| Elemento | Detalle |
|---|---|
| Rol Public | solo `find` y `findOne` de `post`, `page`, `author`, `edition` y `contributor-type` |
| Usuarios | `autenticado` (users-permissions) y `autor`, `editor`, `admin` (panel), con contraseñas aleatorias en `.credenciales-pruebas.json` (no se versiona) |
| Contenido | los 5 artículos y 5 páginas de `frontend/lib/demo/snapshot-*.json`, 1 autor, 1 edición y 2 imágenes |
| Canario | `/articulos/canario-pruebas-e2e`, con la frase `CANARIO-ABR-7f3c`. Si la E2E la ve, el frontend lee este Strapi y no su copia de respaldo |

## Límites conocidos

- El frontend tiene `UPLOADS_BROKEN = true` (`lib/demo/index.ts`), así que no muestra las imágenes de Strapi aunque
  este las sirva.
- SQLite en vez de PostgreSQL: las diferencias de motor (índices, mayúsculas en filtros, concurrencia) no se prueban.
