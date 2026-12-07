# Pipeline de calidad y seguridad

Diego, esta rama añade un pipeline que revisa el sitio automáticamente en cada cambio. Comprueba que compile y que no
haya dependencias vulnerables ni secretos. También que las páginas funcionen en varios navegadores, sean accesibles y
rápidas, y no tengan fallos de seguridad evidentes.

Es el mismo kit estandarizado que usa el rediseño, ya configurado para este repositorio. Tu código no se ha
modificado: todo lo nuevo está en carpetas aparte. En `frontend/package.json` solo se añadieron scripts y tres
dependencias de desarrollo para las pruebas.

---

## 1. Lo que tienes que configurar

**Ahora**

1. Revisar y fusionar el PR. Desde ese momento, las etapas 1 y 2 corren solas en cada push y en cada PR.
2. *(Opcional)* En *Settings → Branches*, exigir que «Calidad · etapa 1» y «Calidad · etapa 2» pasen antes de fusionar
   a `main`.

**Cuando tengas beta y producción**

3. En *Settings → Secrets and variables → Actions → Variables*, crear `KIT_BETA_URL` (activa la etapa 3) y
   `KIT_PROD_URL` (activa la etapa 5).
4. Añadir esos dos hosts a `hosts_permitidos` en `calidad/kit.config.jsonc` (secciones `etapa3` y `etapa5`). Sin ese
   paso, las herramientas no se conectan: es una protección intencionada.

**Solo si cambias algo de esto**

- **El modelo de contenido en `backend/src`.** Copia los archivos a `pruebas/strapi/src` para que las pruebas vean el
  cambio (`pruebas/strapi/LEEME.md`). Haz lo mismo con `package.json` y `package-lock.json` cuando actualices
  dependencias del backend.
- **El diseño, a propósito.** Hay que regenerar las capturas de referencia:
  1. En Actions, ejecuta «Calidad · etapa 2 (alfa)» con la opción *Regenerar las capturas*.
  2. Descarga el artefacto `calidad-etapa2-capturas-linux`.
  3. Revisa las imágenes y súbelas a `frontend/tests/visual/__capturas__/linux/`.
- **Los permisos de un rol del panel.** Actualiza también la matriz de `etapa4.centinela` en
  `calidad/kit.config.jsonc`, porque es la política que se comprueba.

Todo lo demás ya está hecho:
- las capturas de Linux, generadas y revisadas;
- los presupuestos de Lighthouse, calibrados con una ejecución real;
- las excepciones necesarias, registradas con su motivo y fecha;
- el Strapi de pruebas, con su contenido.

---

## 2. Por qué hoy aparece en rojo

Las etapas 1 y 2 están en rojo, pero el pipeline funciona bien: el rojo indica que encontró puntos del sitio que conviene corregir, no un error de
configuración. Cada punto se explica en §5, con una recomendación. Cómo resolverlo es decisión tuya.

| Etapa | Resultado en Actions del fork | Qué la detiene |
|---|---|---|
| 1 · Cada cambio | [ejecución 47932642986](https://github.com/Serz03/incae-community/actions/runs/47932642986). Pasan tipos, compilación, licencias, análisis estático y secretos | lint (§5.1) y dependencias con vulnerabilidades corregidas (§5.2) |
| 2 · Alfa | [ejecución 47932642598](https://github.com/Serz03/incae-community/actions/runs/47932642598). Pasan el contrato con Strapi, los recorridos en Chromium, Firefox, WebKit y móvil, y el humo | contraste de color (§5.4) y cabeceras de seguridad (§5.5) |
| 4 · Candidata | **verde**: [ejecución 47934422703](https://github.com/Serz03/incae-community/actions/runs/47934422703) (7,5 min). Pasan carga, Centinela (matriz de 20 casos × 5 roles) y ZAP completo | — (en local apareció BACK-08, §5.7) |
| 3 y 5 | configuradas, esperando `KIT_BETA_URL` y `KIT_PROD_URL` | — |

Cuando un punto no pueda resolverse pronto, puede aceptarse temporalmente con su motivo y una fecha de revisión (§6).

---

## 3. Cómo funciona

| Etapa | Cuándo corre | Qué revisa |
|---|---|---|
| **1 · Cada cambio** | cada push y cada PR | lint, tipos, compilación, dependencias vulnerables, licencias, análisis estático de seguridad, secretos en el historial |
| **2 · Alfa** | cada push y cada PR | el sitio compilado contra un Strapi **de pruebas**: contrato con la API, recorridos en cuatro navegadores, accesibilidad (axe), regresión visual, Lighthouse y escaneo pasivo (ZAP) |
| **3 · Beta** | tras desplegar a la beta y cada 3 h | humo de solo lectura |
| **4 · Candidata** | a mano, con una etiqueta `rc-*` o al cambiar su configuración (unos 40 min) | ZAP completo, permisos por rol (Centinela), carga ligera |
| **5 · Publicado** | tras desplegar a producción y cada día | humo, cabeceras, cookies y certificado, **solo lectura** |

Cada herramienta deja su informe en `calidad/informes/<herramienta>/`. En Actions, el resumen aparece en la página de
la ejecución y los informes completos en «Artifacts».

**El Strapi de pruebas.** Las etapas 2 y 4 nunca tocan tu API real. Levantan una copia de tu backend
(`pruebas/strapi/`) con SQLite, secretos aleatorios y contenido de prueba. La semilla incluye además:
- un artículo canario (`/articulos/canario-pruebas-e2e`), que confirma que las pruebas leen ese Strapi;
- un borrador, para comprobar que no se filtra;
- un usuario por rol, con contraseñas aleatorias que quedan fuera de git.

---

## 4. Ejecutarlo en tu equipo

Requisitos: Node 22 o superior y git. Los binarios (Gitleaks, OSV-Scanner, Opengrep) se descargan solos, con versión
fija y verificación SHA-256. ZAP necesita Docker; sin Docker, ZAP corre solo en Actions.

```bash
# Etapa 1 (≈1 min). Las variables solo evitan que `next build` falle por falta de configuración
STRAPI_INTERNAL_URL=http://127.0.0.1:1337 NEXT_PUBLIC_API_URL=http://127.0.0.1:1337 node calidad/kit/herramientas/etapa1.mjs

# Etapa 2
cd frontend
npm ci
npx playwright install chromium firefox webkit   # la primera vez
npm run strapi:pruebas                           # prepara el Strapi de pruebas
npm run test:e2e                                 # contrato, recorridos, accesibilidad y visual
npm run test:lighthouse
```

En PowerShell: `$env:STRAPI_INTERNAL_URL="http://127.0.0.1:1337"; $env:NEXT_PUBLIC_API_URL="http://127.0.0.1:1337"`.

---

## 5. Puntos encontrados y recomendaciones

Cada punto explica qué se observó, por qué conviene atenderlo y una forma posible de resolverlo. Son recomendaciones:
puede haber otras soluciones igual de válidas.

### 5.1 Lint (detiene la etapa 1)

**Qué se observó.** `npx eslint .` reporta 5 errores (y 9 avisos que no detienen nada):
- en `app/articulos/[slug]/page.tsx:17`, el tipo `ContentBlock` usa `[key: string]: any;`;
- en `components/layout/site-header.tsx:35` y `:55`, se usa `<a href="/">` para volver a la portada.

**Por qué conviene.** Con `any`, TypeScript deja de avisar si Strapi cambia un campo de esos bloques. Un `<a>` interno
recarga la página completa en lugar de usar la navegación de Next.

**Recomendación.** Usar `unknown` o el tipo `ArticleContentBlock` que ya existe en
`components/article/article-content.tsx`, y `<Link href="/">` de `next/link`.

### 5.2 Dependencias con vulnerabilidades (detiene la etapa 1)

El pipeline solo se detiene por vulnerabilidades altas o críticas **que ya tienen una versión corregida**. El detalle
con enlaces está en `calidad/informes/etapa1/resumen.md`.

**Frontend (14).**
- **Qué se observó.** La más relevante está en `next@16.3.3`, con tres fallos críticos de ejecución remota de código.
  Están en la optimización de imágenes SVG, en `use cache` y en `next/og`.
- **Por qué conviene.** Se pueden aprovechar sin iniciar sesión.
- **Recomendación.**
  1. Subir `next` y `eslint-config-next` a la última `16.4.x`.
  2. Ejecutar `npm audit fix` sin `--force`.
  3. Comprobarlo con `npm run build` y la etapa 1.

  El rediseño hizo este mismo cambio (`next@16.4.6`) sin tocar código.

**Backend (68).**
- **Qué se observó.** Casi todas vienen de dependencias internas de Strapi 5.52.2, entre ellas `handlebars`,
  `cross-spawn`, `shell-quote` y `proxy-addr`.
- **Recomendación.**
  1. Actualizar con `npx @strapi/upgrade minor`.
  2. Ejecutar `npm audit fix` sin `--force`.
  3. Probar el panel y la API en local antes de desplegar.

**Copia de pruebas (68).** Son las mismas del backend, porque `pruebas/strapi` lleva sus dependencias exactas para
reflejar lo que corre de verdad. Se resuelven al copiar los archivos del backend actualizado (§1).

### 5.3 Credenciales en `.env` versionado (aceptado temporalmente)

**Qué se observó.** El `.env` de la raíz está en el repositorio:
- contiene `POSTGRES_DB`, `POSTGRES_USER` y `POSTGRES_PASSWORD`;
- aparece en los commits `b3918e3`, `fd3ed19` y `33f1276`;
- su valor no se ha mostrado ni usado durante este trabajo.

**Por qué conviene.** Quien tenga acceso al repositorio o a un clon puede leer esa contraseña. Como queda en el
historial, borrar el archivo no es suficiente.

**Recomendación.**
1. Cambiar la contraseña donde se use.
2. Retirar el archivo con `git rm --cached .env` y añadirlo al `.gitignore` de la raíz.
3. Opcional: limpiar el historial con `git filter-repo`, avisando a quien tenga clones.

**En el pipeline.** Esos commits están en `.gitleaksignore` con su motivo y fecha de revisión **2027-01-15**. La
excepción cubre solo esas líneas: cualquier secreto nuevo se detecta igual.

### 5.4 Accesibilidad (detiene la etapa 2)

**a) Contraste de texto.**

- **Qué se observó.** Varios textos secundarios no llegan al mínimo de **4,5:1** que pide WCAG 2.2 AA:

  | Dónde | Color sobre fondo | Contraste |
  |---|---|---|
  | Tarjetas de portada: categoría y lectura (`.article-card__category`, `.article-card__reading`) | `#7d929e` sobre blanco | 3,24 |
  | Cabecera del artículo: edición, índice y lectura (`.article-header__edition`, `.section-header__index`, `.article-header__reading`) | `#dba12c` / `#7d929e` sobre blanco | 2,29 / 3,24 |
  | Biografía del autor (`.author-card__bio`) | `#7d929e` sobre `#f7f3ed` | 2,93 |
  | `strong` sobre fondo crema | `#dba12c` sobre `#f7f3ed` | 2,07 |
  | Página simple: antetítulo y subtítulo | `#dba12c` / `#7d929e` sobre blanco | 2,29 / 3,24 |

- **Por qué conviene.** Con poca visión, con poco brillo o con el móvil bajo el sol, ese texto cuesta leerlo. Por el
  mismo motivo, Lighthouse da 0,94 de accesibilidad en el artículo, frente al mínimo de 0,95.
- **Recomendación.** Oscurecer los dos colores de texto secundario en `app/globals.css`, sin cambiarlos en filetes,
  iconos ni fondos:
  - el gris `#7d929e` → `#5b6b74` (5,5:1 sobre blanco y 5,0:1 sobre crema);
  - el dorado `#dba12c` → `#8a6411` (5,4:1 y 4,9:1).
- **Para comprobarlo:** `npx playwright test --project=chromium tests/e2e/accesibilidad.spec.ts`.

**b) Botones `A−` y `A+`** (`components/article-tools.tsx:72` y `:75`).

- **Qué se observó.** El `aria-label` («Reducir tamaño de texto») no incluye el texto visible («A−»).
- **Por qué conviene.** Quien usa control por voz nombra lo que ve, y el botón no responde.
- **Recomendación.** Que el nombre empiece por lo visible, por ejemplo `aria-label="A− Reducir tamaño de texto"`.

### 5.5 Cabeceras de seguridad (detiene la etapa 2)

**Qué se observó.**
- El sitio no envía `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` ni
  `Permissions-Policy`.
- Envía `X-Powered-By: Next.js`.

**Por qué conviene.** Sin `X-Frame-Options` (o `frame-ancestors`), otra web podría mostrar la revista dentro de un
marco oculto («clickjacking»). La CSP limita el efecto de un script inyectado.

**Recomendación.**
1. Definirlas con `headers()` en `next.config.ts` y añadir `poweredByHeader: false`.
2. Empezar por las sencillas: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` y
   `Referrer-Policy: strict-origin-when-cross-origin`.
3. Añadir después una CSP que permita tu dominio y el de las imágenes de la API. El rediseño tiene un ejemplo para
   Next 16.

### 5.6 Otros puntos (no detienen el pipeline)

- **DIEGO-01 · Artículo inexistente con estado 200.** `/articulos/<slug-inexistente>` muestra «Artículo no
  encontrado», pero responde 200.
  - *Por qué conviene:* los buscadores pueden indexarla como contenido.
  - *Recomendación:* `notFound()` de `next/navigation`, como ya hace `app/[slug]/page.tsx`.
  - *En el pipeline:* la prueba está marcada como fallo conocido. Al corregirlo, avisará para quitar esa marca en
    `frontend/tests/e2e/sitio.spec.ts`.
- **DIEGO-SEO-01 · Sin `robots.txt`.**
  - *Recomendación:* añadir `app/robots.ts`.
  - *En el pipeline:* cuando exista, su ruta se puede sumar al humo (hay un comentario en `calidad/kit.config.jsonc`).
- **DIEGO-PERF-01 · Imágenes a tamaño completo.**
  - *Qué se observó:* Lighthouse midió 872 KB de imágenes en la portada y 1,25 MB en `/estrategia`. El LCP actual
    está bien (3,3 s).
  - *Recomendación:* `next/image` con `sizes`, o los formatos reducidos que Strapi ya genera.
  - *En el pipeline:* los presupuestos están fijados sobre la medición actual; al optimizar, conviene bajarlos en
    `frontend/lighthouserc.cjs`.
- **DIEGO-BUILD-01 · `backend/dist/` versionado** (367 archivos).
  - *Recomendación:* añadir `dist/` a `backend/.gitignore` y compilar al desplegar.
  - *En el pipeline:* los 22 avisos de Gitleaks en esos archivos se revisaron y son falsos positivos. Están aceptados
    hasta 2027-03-01.

### 5.7 Backend: puntos para revisar

Se comprobaron en el Strapi de pruebas. Que ocurran en producción depende de los permisos configurados en tu base de
datos.

- **BACK-04 · Borradores legibles sin sesión.**
  - *Qué se observó:* con permiso `find`, `?status=draft` devuelve borradores.
  - *Recomendación:* una política o un middleware que lo rechace sin autenticación.
  - *En el pipeline:* marcado como fallo conocido en el contrato.
- **BACK-05 · CORS abierto.**
  - *Recomendación:* una lista de orígenes en `config/middlewares.ts`.
- **BACK-06 · Subidas con extensión engañosa.**
  - *Qué se observó:* el panel acepta un HTML subido como `.png`.
  - *Recomendación:* validar la firma real del archivo, o servir `/uploads` desde otro dominio.
- **BACK-07 · Registro público y cabecera `X-Powered-By: Strapi`.**
  - *Recomendación:* desactivar el registro si no hay cuentas de lectores, y quitar la cabecera.
- **BACK-08 · Recuentos del sistema visibles para el rol Autor.** Apareció en una ejecución local de la etapa 4, que
  se detuvo por ello. En Actions no apareció, porque depende de qué peticiones del panel quedan en la grabación.
  - *Qué se observó:* el Autor no ve artículos ajenos en el gestor (total 0), pero en la portada del panel recibe lo
    mismo que el Editor: el recuento de documentos y el número de administradores, tokens y webhooks.
  - *De dónde viene:* es comportamiento de Strapi 5.52.2, no de tu código.
  - *Recomendación:* comprobar si una versión más reciente lo limita por permisos. Si no, aceptarlo con motivo y fecha
    en `etapa4.centinela.replay.compartidas`.
- **Permisos de producción.**
  - *Recomendación:* confirmar en tu panel que el rol Public solo tenga `find` y `findOne` en `post`, `page`, `author`,
    `edition` y `contributor-type`, que es lo que esperan las pruebas.

---

## 6. Aceptar un punto temporalmente

Si un punto no puede resolverse todavía, se recomienda no desactivar el control y aceptarlo con su motivo y una fecha
de revisión en `calidad/kit.config.jsonc` (listas `aceptados` o `excepciones`; cada sección trae el formato en un
comentario). Al llegar la fecha, el control vuelve a revisarlo. Las excepciones de secretos van en `.gitleaksignore`.

## 7. Límite de seguridad

Las pruebas activas (ZAP completo, Centinela, fuzzing y carga) solo se lanzan contra localhost o contra un entorno de
pruebas incluido en `hosts_permitidos`. **Nunca contra producción ni contra la API de Render.** Las etapas 3 y 5 son
de solo lectura.

## 8. Pendiente fuera del pipeline

- **Lista manual WSTG de la etapa 4:** la firma una persona; el modelo está en el INFORME-CICLO-1 del rediseño.
- **Sentry:** solo diseñado. Necesita una cuenta y su DSN.
- **Prueba con usuarios (UAT):** solo diseñada. La hacen personas.

## 9. Qué se añadió

| Ruta | Qué es |
|---|---|
| `calidad/kit/`, `calidad/kit.config.jsonc` | el kit de calidad y la configuración del proyecto, con comentarios |
| `.github/workflows/calidad-etapa1..5.yml`, `.github/dependabot.yml` | workflows y actualizaciones de dependencias |
| `.gitleaksignore` | excepciones de secretos con motivo y fecha |
| `pruebas/strapi/` | Strapi de pruebas: copia de `backend/` con semilla y datos |
| `frontend/tests/` | contrato con Strapi, recorridos, accesibilidad, regresión visual y grabación del panel |
| `frontend/playwright*.config.ts`, `frontend/lighthouserc.cjs` | configuración de Playwright y Lighthouse |
| `frontend/package.json` | scripts `test:*`, `strapi:pruebas` y `calidad:etapa1`; dependencias de desarrollo `@playwright/test`, `@axe-core/playwright` y `@lhci/cli` |

Al instalar esas dependencias, npm actualizó dos transitivas de desarrollo: `axe-core` (4.13.0 → 4.14.1) y `zod`
(4.5.4 → 4.6.7). `next`, `react` y el resto conservan sus versiones.
