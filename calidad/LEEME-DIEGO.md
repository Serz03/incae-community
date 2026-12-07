# Pipeline de calidad y seguridad: guía para Diego

Hola, Diego. Esta rama añade a tu repositorio un pipeline que revisa el sitio de forma automática cada vez que subes un
cambio: que compile, que no tenga dependencias vulnerables ni secretos, que las páginas funcionen en varios
navegadores, que sean accesibles y rápidas, y que no tengan fallos de seguridad evidentes.

**No se ha tocado tu código.** Todo lo nuevo está en carpetas aparte (`calidad/`, `.github/workflows/`,
`pruebas/strapi/`, `frontend/tests/`) y en unos pocos archivos de configuración. En `frontend/package.json` solo se
añadieron scripts y tres dependencias de desarrollo para las pruebas.

Al aplicarlo a tu código aparecieron algunos problemas. Aquí no se corrigieron: cada uno se explica más abajo con
**qué pasa, por qué es un problema y una recomendación**. Las recomendaciones son solo eso; la decisión es tuya.

---

## 1. Cómo funciona, en un minuto

El pipeline tiene cinco etapas. Cada una es un workflow de GitHub Actions (`.github/workflows/calidad-etapaN.yml`).

| Etapa | Cuándo corre | Qué revisa |
|---|---|---|
| **1 · Cada cambio** | en cada push y cada PR | lint, tipos, compilación, dependencias vulnerables, licencias, análisis estático de seguridad, secretos en el historial |
| **2 · Alfa** | en cada push y cada PR | el sitio compilado contra un Strapi **de pruebas**: contrato con la API, recorridos en Chromium, Firefox, WebKit y móvil, accesibilidad, regresión visual, Lighthouse y un escaneo pasivo de seguridad (ZAP) |
| **3 · Beta** | tras desplegar a la beta y cada 3 h | prueba de humo de solo lectura contra la beta |
| **4 · Candidata** | a mano o con una etiqueta `rc-*` | escaneo de seguridad completo, permisos por rol (Centinela), carga ligera y una lista manual |
| **5 · Publicado** | tras desplegar a producción y cada día | humo, cabeceras, cookies y certificado de producción, **solo lectura** |

Cada herramienta deja su informe en `calidad/informes/<herramienta>/` (`resumen.md` para leer, `resultado.json` y
`resultado.sarif`). En Actions, el resumen aparece en la página de la ejecución y los informes completos en
«Artifacts».

Regla de lectura rápida: **verde = pasa; rojo = hay algo que bloquea**. El resumen dice qué es y cómo reproducirlo.

### El Strapi de pruebas

Las etapas 2 y 4 nunca tocan tu API real. Levantan dentro del runner una copia de tu backend
(`pruebas/strapi/`, con el mismo esquema que `backend/` en el commit `94d49ab`), con SQLite, secretos aleatorios
generados en el momento y contenido de prueba (`pruebas/strapi/datos-semilla/`). La semilla crea, además:

- un **artículo canario** (`/articulos/canario-pruebas-e2e`) que solo existe ahí: si las pruebas lo ven, el sitio está
  leyendo el Strapi de pruebas;
- un **borrador** sin publicar, para comprobar que no se filtra;
- un usuario de prueba por rol (autenticado, autor, editor y admin) para las pruebas de permisos. Sus contraseñas se
  generan al azar y quedan en `pruebas/strapi/.credenciales-pruebas.json`, fuera de git.

Si cambias el modelo de contenido en `backend/src`, copia de nuevo esos archivos a `pruebas/strapi/src` para que las
pruebas vean el cambio (instrucciones en `pruebas/strapi/LEEME.md`).

---

## 2. Ponerlo en marcha

### En GitHub (una vez)

1. Revisa y fusiona el PR. Desde ese momento, las etapas 1 y 2 corren solas en cada push y en cada PR.
2. Opcional, pero recomendado: en *Settings → Branches*, exige que «Calidad · etapa 1» y «Calidad · etapa 2» pasen
   antes de fusionar a `main`.
3. Cuando tengas beta y producción, crea en *Settings → Secrets and variables → Actions → Variables*:
   - `KIT_BETA_URL`: la URL de la beta (activa la etapa 3);
   - `KIT_PROD_URL`: la URL de producción (activa la etapa 5).

   Añade también sus hosts a `hosts_permitidos` en `calidad/kit.config.jsonc` (secciones `etapa3` y `etapa5`). Sin
   eso, las herramientas se niegan a conectar: es una protección a propósito.

### En tu equipo

Requisitos: Node 22 o superior y git. Los binarios (Gitleaks, OSV-Scanner, Opengrep) se descargan solos, fijados por
versión y verificados por SHA-256. ZAP necesita Docker; si no lo tienes, ZAP corre solo en Actions.

```bash
# Etapa 1 completa (≈1 min). Las dos variables solo hacen falta para que `next build` no falle
STRAPI_INTERNAL_URL=http://127.0.0.1:1337 NEXT_PUBLIC_API_URL=http://127.0.0.1:1337 node calidad/kit/herramientas/etapa1.mjs

# Etapa 2
cd frontend
npm ci
npx playwright install chromium firefox webkit   # la primera vez
npm run strapi:pruebas                           # prepara y siembra el Strapi de pruebas
npm run test:e2e                                 # contrato, E2E, accesibilidad y visual
npm run test:contrato                            # solo el contrato con Strapi (segundos)
npm run test:lighthouse                          # con el Strapi de pruebas en marcha
```

En PowerShell, las variables se ponen así:
`$env:STRAPI_INTERNAL_URL="http://127.0.0.1:1337"; $env:NEXT_PUBLIC_API_URL="http://127.0.0.1:1337"`.

---

## 3. Estado real (07-12-2026)

Comprobado en local y, donde se indica, en GitHub Actions del fork (`Serz03/incae-community`, rama `calidad/pipeline`).

| Etapa | Estado | Qué falta |
|---|---|---|
| 1 | **Roja**, igual en local y en Actions ([ejecución 47932642986](https://github.com/Serz03/incae-community/actions/runs/47932642986), 1 min). Pasan tipos, compilación, licencias, análisis estático, secretos y Actions fijadas. Bloquean el lint y las dependencias vulnerables: §4.1 y §4.2 | decidir §4.1 y §4.2 |
| 2 | **Roja**. Pasa el contrato con Strapi (22 pruebas, una es el fallo conocido BACK-04) y los recorridos en Chromium, WebKit y móvil (Firefox no se pudo probar en el equipo donde se preparó). Bloquea la accesibilidad: §4.4 | decidir §4.4; generar las capturas de Linux (§5); calibrar Lighthouse con la primera ejecución en Actions |
| 3 | Configurada, inactiva | `KIT_BETA_URL` |
| 4 | **Roja en local** solo por BACK-08 (§4.6). Carga ligera en verde. Centinela: matriz de 20 casos × 5 roles sin desviaciones; fuzzing, cabeceras y repetición del panel con los hallazgos conocidos BACK-04 a BACK-07, que no bloquean. ZAP completo solo corre en Actions | decidir BACK-08; firmar la lista WSTG |
| 5 | Configurada, inactiva | `KIT_PROD_URL` |
| Sentry y prueba con usuarios (UAT) | Solo diseñados | cuenta, DSN y personas |

---

## 4. Problemas encontrados: qué pasa, por qué importa y qué se recomienda

### 4.1 Cinco errores de lint (bloquea la etapa 1)

**Qué pasa.** `npx eslint .` termina con 5 errores (además de 9 avisos que no bloquean):

- `app/articulos/[slug]/page.tsx`, línea 17: `[key: string]: any;` en el tipo `ContentBlock`.
- `components/layout/site-header.tsx`, líneas 35 y 55: `<a href="/">` para volver a la portada (cada una cuenta
  doble).

**Por qué es un problema.** `any` desactiva la comprobación de tipos justo en los bloques que llegan de Strapi: si el
CMS cambia un campo, TypeScript no avisa. Un `<a>` interno recarga la página entera en vez de usar la navegación de
Next, así que es más lento y se pierde el estado.

**Recomendación.**
- Cambiar `any` por `unknown`, o mejor, reutilizar el tipo `ArticleContentBlock` de
  `components/article/article-content.tsx`.
- Usar `<Link href="/">` de `next/link`.

Los avisos de `<img>` (sugiere `next/image`) no bloquean. Conviene revisarlos por el rendimiento (§4.5).

### 4.2 Dependencias con vulnerabilidades conocidas (bloquea la etapa 1)

La etapa 1 solo bloquea vulnerabilidades **altas o críticas que ya tienen versión corregida**. Lo que no se puede
arreglar todavía se informa, pero no bloquea. La lista completa, con enlaces, está en
`calidad/informes/etapa1/resumen.md`.

**Frontend (14 que bloquean).** Lo más grave es **`next@16.3.3`, con tres fallos críticos de ejecución remota de
código**: en la optimización de imágenes con SVG, en funciones `use cache` y en `next/og`. Se corrigen en `16.3.6` y
`16.4.1`.
- **Por qué importa:** son fallos que se aprovechan sin iniciar sesión, en el servidor que sirve la revista.
- **Recomendación:** subir `next` y `eslint-config-next` a la última `16.4.x`. Después, `npm audit fix`, sin
  `--force`, para las dependencias transitivas (`cross-spawn`, `brace-expansion`, `sharp`, `source-map-js`).
- **Cómo comprobarlo:** `npm run build`, revisar el sitio y repetir la etapa 1.
- **Referencia:** el rediseño hizo esto mismo con `next@16.4.6` sin cambios de código.

**Backend (68 que bloquean).** Casi todas son dependencias internas de Strapi 5.52.2. Las críticas son `handlebars`
(inyección de JavaScript), `cross-spawn` y `shell-quote` (inyección de comandos) y `proxy-addr` (suplantación de IP).
- **Por qué importa:** corren en el servidor del CMS.
- **Recomendación:**
  1. Actualizar Strapi a la última 5.x con su herramienta (`npx @strapi/upgrade minor`).
  2. Después, `npm audit fix` sin `--force`.
  3. Probar el panel y la API en local antes de desplegar.

**Copia de pruebas (`pruebas/strapi`, 68).** Son las mismas que las del backend, porque es una copia exacta de sus
dependencias. Se dejaron iguales a propósito: así las pruebas reflejan lo que de verdad corre. Cuando actualices el
backend, copia también su `package.json` y su `package-lock.json` a `pruebas/strapi/`.

Si alguna no se puede corregir todavía, se puede aceptar temporalmente (§6).

### 4.3 Credenciales de PostgreSQL versionadas (aceptado temporalmente; hay que actuar)

**Qué pasa.** El archivo `.env` de la raíz del repositorio está versionado. Contiene `POSTGRES_DB`, `POSTGRES_USER` y
`POSTGRES_PASSWORD`, y aparece en los commits `b3918e3`, `fd3ed19` y `33f1276`. Nadie ha mostrado ni usado el valor.

**Por qué es un problema.** Cualquiera con acceso al repositorio, o a un clon antiguo, tiene la contraseña de la
base de datos. Borrar el archivo no basta: sigue en el historial.

**Recomendación.**
1. Cambiar esa contraseña en todos los sitios donde se use. Esto es lo urgente.
2. Retirar `.env` del repositorio (`git rm --cached .env`) y añadirlo a `.gitignore`. Hoy el `.gitignore` de la raíz
   no lo incluye.
3. Si queréis limpiar el historial, usar `git filter-repo` y avisar a quien tenga clones.

**Cómo está en el pipeline.** Para que el historial ya publicado no bloquee todo mientras actúas, esos tres commits
están en `.gitleaksignore`, con motivo y fecha de revisión (**2027-01-15**). La excepción solo cubre esos commits y
esas líneas exactas: cualquier secreto nuevo vuelve a bloquear. El kit no hace caducar estas excepciones; la fecha hay
que revisarla a mano.

### 4.4 Accesibilidad: contraste insuficiente y botones mal etiquetados (bloquea la etapa 2)

axe (WCAG 2.2 AA) encuentra dos tipos de fallo grave.

**a) Contraste de texto por debajo del mínimo.** WCAG pide un contraste de **4,5:1** para texto normal (3:1 para texto
grande).

| Dónde | Color sobre fondo | Contraste |
|---|---|---|
| Tarjetas de la portada: categoría y minutos de lectura (`.article-card__category`, `.article-card__reading`) | `#7d929e` sobre blanco | 3,24 |
| Cabecera del artículo: edición (`.article-header__edition`) e índice de sección (`.section-header__index`) | `#dba12c` sobre blanco | 2,29 |
| Cabecera del artículo: minutos de lectura (`.article-header__reading`) | `#7d929e` sobre blanco | 3,24 |
| Biografía del autor (`.author-card__bio`) | `#7d929e` sobre `#f7f3ed` | 2,93 |
| Texto destacado sobre fondo crema (`strong`) | `#dba12c` sobre `#f7f3ed` | 2,07 |
| Página simple: antetítulo y subtítulo (`.simple-page__eyebrow`, `.simple-page__subtitle`) | `#dba12c` / `#7d929e` sobre blanco | 2,29 / 3,24 |

- **Por qué importa:** con poca vista, con el brillo bajo o con luz de día en el móvil, ese texto no se lee. Además,
  axe mide parte de este texto entre 5,5 y 7 pt, que ya es muy pequeño.
- **Recomendación:** oscurecer los dos colores de texto secundario en `app/globals.css`. Por ejemplo, el gris
  `#7d929e` → `#5b6b74` (5,5:1 sobre blanco y 5,0:1 sobre el crema `#f7f3ed`) y el dorado `#dba12c` → `#8a6411`
  (5,4:1 y 4,9:1). El dorado puede seguir
  igual en filetes, iconos y fondos, que no son texto.
- **Cómo comprobarlo:** `npx playwright test --project=chromium tests/e2e/accesibilidad.spec.ts`. El informe HTML
  (`calidad/informes/e2e/html`) adjunta el detalle de axe en cada prueba.

**b) Botones `A−` y `A+` del artículo estático** (`components/article-tools.tsx`, líneas 72 y 75). Su `aria-label`
(«Reducir tamaño de texto») no contiene el texto visible («A−»).
- **Por qué importa:** quien usa control por voz dice lo que ve («pulsa A más») y el botón no responde, porque su
  nombre accesible es otro.
- **Recomendación:** que el nombre empiece por lo visible, p. ej. `aria-label="A− Reducir tamaño de texto"`. Otra
  opción: quitar el `aria-label` y añadir el texto explicativo con `title` o con un texto oculto.

### 4.5 Otros hallazgos que no bloquean

- **DIEGO-01 · Un artículo inexistente responde 200, no 404.** `/articulos/<slug-que-no-existe>` pinta «Artículo no
  encontrado» con estado 200.
  - *Por qué importa:* los buscadores indexan esas páginas como contenido real, y los monitores no detectan enlaces
    rotos.
  - *Recomendación:* llamar a `notFound()` de `next/navigation` cuando no haya `post`, como ya hace `app/[slug]/page.tsx`.
  - *En el pipeline:* la prueba está marcada como fallo conocido (`test.fail`). Cuando lo corrijas, se pondrá en rojo
    para avisarte: entonces hay que quitar esa marca en `frontend/tests/e2e/sitio.spec.ts`.
- **DIEGO-SEO-01 · No hay `robots.txt`.** Recomendación: `app/robots.ts` (Next lo genera). Cuando exista, añade su
  ruta al humo en `calidad/kit.config.jsonc` (está indicado en un comentario).
- **DIEGO-BUILD-01 · `backend/dist/` está versionado** (367 archivos del panel compilado).
  - *Por qué importa:* ensucia los diffs, puede quedar desfasado respecto al código y dispara falsos positivos de
    secretos.
  - *Recomendación:* añadir `dist/` a `backend/.gitignore` y compilar al desplegar.
  - Los 22 avisos de Gitleaks en esos archivos se revisaron sin mostrar valores: son nombres de archivos del build y
    la constante pública del sistema EME ClearKey del W3C, no claves. Están aceptados en `.gitleaksignore` hasta el
    2027-03-01.
- **Rendimiento de imágenes.** Los `<img>` sin `next/image` y la imagen de portada de prueba (2,5 MB) pueden subir el
  LCP. Lighthouse lo medirá en Actions con un umbral de LCP de 4 s, que es el límite de «necesita mejorar»; el objetivo
  «bueno» es 2,5 s.

### 4.6 Del backend: decisiones pendientes (de la revisión del rediseño)

Se verificaron en el Strapi de pruebas, que tiene tu mismo código. Que ocurran en producción depende de los permisos
que tengas en tu base de datos, que no están en el código.

- **BACK-04 (media) · Borradores legibles sin sesión.**
  - *Qué pasa:* en Strapi 5, quien tiene permiso `find` puede pedir `?status=draft` y recibe los borradores.
  - *Por qué importa:* se lee contenido antes de publicarlo.
  - *Recomendación:* un middleware o una política que rechace `status=draft` sin autenticación.
  - *En el pipeline:* marcado como fallo conocido en `tests/contrato`.
- **BACK-05 (media) · CORS abierto.**
  - *Qué pasa:* el CORS por defecto acepta cualquier origen con credenciales.
  - *Recomendación:* lista de orígenes (sitio y panel) en `config/middlewares.ts`.
- **BACK-06 (media) · Subidas disfrazadas.**
  - *Qué pasa:* el panel acepta un HTML subido como `.png`.
  - *Recomendación:* comprobar la firma real del archivo, o servir `/uploads` desde otro dominio.
- **BACK-07 (baja) · Registro público abierto.**
  - *Qué pasa:* `POST /api/auth/local/register` está abierto, y todas las respuestas llevan la cabecera
    `X-Powered-By: Strapi`.
  - *Recomendación:* si la revista no necesita cuentas de lectores, desactivar el registro; quitar la cabecera.
- **BACK-08 (baja; el kit lo marca alto y bloquea la etapa 4) · La portada del panel muestra datos de todo el
  sistema a cualquier usuario del panel.**
  - *Qué pasa:* el rol Autor no ve ningún artículo ajeno en el gestor de contenido (total 0). Sin embargo, en la
    portada del panel recibe lo mismo que el Editor:
    - el recuento de todos los documentos (`/content-manager/homepage/count-documents`);
    - las estadísticas de administración, como el número de administradores, de tokens de API y de webhooks
      (`/admin/homepage/key-statistics`).

    Lo detectó Centinela al repetir con el autor las peticiones que hizo el editor. Es comportamiento del propio
    Strapi 5.52.2, no de tu código.
  - *Por qué importa:* son solo recuentos, no contenido; pero dan a cualquier cuenta del panel información sobre la
    configuración (cuántos administradores y tokens hay) que su rol no debería ver.
  - *Recomendación:* comprobar si una versión más reciente de Strapi limita esos widgets por permisos. Si no, aceptarlo
    con motivo y fecha en `etapa4.centinela.replay.compartidas` (§6) o desactivar esos widgets.
  - *Nota:* `/admin/homepage/layout`, que también salía, es un falso positivo. Es la disposición de widgets de cada
    usuario, vacía en la semilla, y está aceptada en `compartidas` con su motivo.
- **Permisos de producción.** Conviene comprobar en tu panel que el rol Public solo tenga `find` y `findOne` en
  `post`, `page`, `author`, `edition` y `contributor-type`. Es lo que esperan las pruebas.

---

## 5. Lo que queda por terminar en el pipeline

1. **Capturas de referencia de la regresión visual.**
   - *Por qué hay que generarlas:* dependen de las fuentes del sistema, así que solo valen las de Linux.
   - *Cómo:*
     1. En Actions, ejecuta a mano «Calidad · etapa 2 (alfa)» con la opción *Regenerar las capturas*.
     2. Descarga el artefacto `calidad-etapa2-capturas-linux`.
     3. Revisa las imágenes y súbelas a `frontend/tests/visual/__capturas__/linux/`.
   - Repite estos pasos cada vez que cambies el diseño a propósito.
2. **Calibrar Lighthouse** (`frontend/lighthouserc.cjs`) con la primera ejecución en Actions. Los presupuestos de peso
   son un punto de partida; ajústalos a lo que se mida, con algo de margen, para que bloqueen las regresiones y no el
   estado actual.
3. **Etapa 4.**
   - **Ya está adaptada y activa:** Strapi de pruebas con usuarios por rol, sitio compilado, carga, grabación del panel
     con el editor (`frontend/tests/centinela/`), Centinela y ZAP completo. La matriz de roles está en
     `etapa4.centinela`: es la de ABR, porque el backend es el mismo.
   - **Cuándo corre:** a mano, con una etiqueta `rc-*` o cuando cambian sus herramientas o su configuración. Tarda unos
     40 minutos.
   - **Si cambias los permisos de un rol,** cambia también la matriz: es la política que se comprueba.
   - **Falta firmar la lista manual WSTG.** Es una revisión que hace una persona; el modelo está en el INFORME-CICLO-1
     del rediseño.
4. **Etapas 3 y 5:** crear `KIT_BETA_URL` y `KIT_PROD_URL` (§2).
5. **Sentry y UAT:** solo diseñados. Sentry necesita una cuenta y su DSN; la UAT la hacen personas.

---

## 6. Si algo bloquea y no se puede arreglar ya

No desactives el control. Acéptalo **con motivo y fecha de revisión** en `calidad/kit.config.jsonc`, en la lista
`aceptados` o `excepciones` del control correspondiente (cada sección trae un comentario con el formato). Al vencer la
fecha, vuelve a bloquear. Así, una excepción no se convierte en permanente sin que nadie lo decida. Las excepciones de
secretos van en `.gitleaksignore`, como en §4.3.

## 7. Límite de seguridad

Las pruebas activas (ZAP completo, Centinela, fuzzing y carga) **solo se lanzan contra localhost** o contra un entorno
de pruebas que nombres en `hosts_permitidos`. **Nunca contra producción ni contra la API de Render.** Las
herramientas rechazan cualquier otro host sin conectar. Las etapas 3 y 5 contra la beta y producción son de **solo
lectura** (peticiones GET).

## 8. Qué se añadió

| Ruta | Qué es |
|---|---|
| `calidad/kit/` | el kit de calidad (herramientas, reglas y plantillas) |
| `calidad/kit.config.jsonc` | la configuración de tu proyecto, con comentarios |
| `calidad/LEEME-DIEGO.md` | esta guía |
| `.github/workflows/calidad-etapa1..5.yml`, `.github/dependabot.yml` | los workflows y las actualizaciones automáticas de dependencias |
| `.gitleaksignore` | excepciones de secretos con motivo y fecha |
| `pruebas/strapi/` | Strapi de pruebas: copia de `backend/` + `crear-env.mjs`, `semilla.mjs` y `datos-semilla/` |
| `frontend/tests/contrato/` | contrato con Strapi: tus consultas exactas y los campos que lee tu código |
| `frontend/tests/e2e/` | recorridos de portada, artículo, páginas y menú, y accesibilidad con axe |
| `frontend/tests/centinela/`, `frontend/playwright.centinela.config.ts` | grabación del panel con el editor (HAR, fuera de git) para que Centinela la repita con roles menores |
| `frontend/tests/visual/` | regresión visual (las capturas de Linux se añaden según §5) |
| `frontend/playwright.config.ts`, `frontend/lighthouserc.cjs` | configuración de Playwright y de Lighthouse CI |
| `frontend/package.json` | scripts `test:*`, `strapi:pruebas` y `calidad:etapa1`; dependencias de desarrollo `@playwright/test`, `@axe-core/playwright` y `@lhci/cli` |
| `.gitignore`, `.gitattributes` | informes, caché y capturas locales fuera de git |

Al instalar esas tres dependencias de desarrollo, npm actualizó dos dependencias transitivas de desarrollo:
`axe-core` (4.13.0 → 4.14.1) y `zod` (4.5.4 → 4.6.7). `next`, `react` y el resto siguen en sus versiones.
