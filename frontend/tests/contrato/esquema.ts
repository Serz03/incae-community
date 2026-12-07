/*
 * Contrato del consumidor: los campos de Strapi que lee el código del sitio, con su tipo, tomados de los tipos
 * declarados en app/page.tsx, app/articulos/[slug]/page.tsx, app/[slug]/page.tsx, components/article/* y
 * components/layout/site-header.tsx. Validador mínimo propio (sin dependencias): devuelve la lista de errores con
 * su ruta, p. ej. «data[0].authors[0].name: se esperaba texto, llegó null».
 *
 * Reglas: un campo obligatorio que falta o cambia de tipo rompe el contrato; un campo nuevo que el sitio no lee no lo
 * rompe. Un bloque con un `__component` que el sitio no sabe pintar también lo rompe (ArticleContent lo omitiría).
 */

export type Esquema = (valor: unknown, ruta: string, errores: string[]) => void;

const tipo = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "lista" : typeof v);

const primitivo =
  (esperado: "string" | "number" | "boolean", nombre: string): Esquema =>
  (v, ruta, errores) => {
    if (typeof v !== esperado) errores.push(`${ruta}: se esperaba ${nombre}, llegó ${tipo(v)}`);
  };

export const texto = primitivo("string", "texto");
export const numero = primitivo("number", "número");
export const booleano = primitivo("boolean", "booleano");

/** Texto que además no puede venir vacío (identificadores y títulos). */
export const textoNoVacio: Esquema = (v, ruta, errores) => {
  texto(v, ruta, errores);
  if (typeof v === "string" && v.trim() === "") errores.push(`${ruta}: texto vacío`);
};

export const anulable =
  (e: Esquema): Esquema =>
  (v, ruta, errores) => {
    if (v !== null) e(v, ruta, errores);
  };

export const lista =
  (e: Esquema): Esquema =>
  (v, ruta, errores) => {
    if (!Array.isArray(v)) return void errores.push(`${ruta}: se esperaba lista, llegó ${tipo(v)}`);
    v.forEach((x, i) => e(x, `${ruta}[${i}]`, errores));
  };

/** Objeto: `obligatorios` deben estar; `opcionales` pueden faltar (undefined), pero si están deben cumplir. */
export const objeto =
  (obligatorios: Record<string, Esquema>, opcionales: Record<string, Esquema> = {}): Esquema =>
  (v, ruta, errores) => {
    if (tipo(v) !== "object") return void errores.push(`${ruta}: se esperaba objeto, llegó ${tipo(v)}`);
    const o = v as Record<string, unknown>;
    for (const [k, e] of Object.entries(obligatorios)) {
      if (!(k in o) || o[k] === undefined) errores.push(`${ruta}.${k}: falta`);
      else e(o[k], `${ruta}.${k}`, errores);
    }
    for (const [k, e] of Object.entries(opcionales)) if (o[k] !== undefined) e(o[k], `${ruta}.${k}`, errores);
  };

const bloques =
  (variantes: Record<string, Esquema>): Esquema =>
  (v, ruta, errores) => {
    const c = (v as { __component?: unknown })?.__component;
    const e = typeof c === "string" ? variantes[c] : undefined;
    if (!e) return void errores.push(`${ruta}.__component: «${String(c)}» no lo sabe pintar el sitio`);
    e(v, ruta, errores);
  };

export function validar(e: Esquema, valor: unknown, ruta = "respuesta"): string[] {
  const errores: string[] = [];
  e(valor, ruta, errores);
  return errores;
}

/** Respuesta de colección de Strapi 5: { data: [...], meta: { pagination } }. */
export const respuestaDe = (e: Esquema) =>
  objeto({
    data: lista(e),
    meta: objeto({ pagination: objeto({ page: numero, pageSize: numero, total: numero }) }),
  });

// ---- Tipos que lee el sitio ----

/** Media: el sitio solo usa `url` (relativa a NEXT_PUBLIC_API_URL o absoluta) y, en páginas, `formats`. */
export const Media = objeto(
  { url: textoNoVacio },
  {
    alternativeText: anulable(texto),
    formats: anulable((v, ruta, errores) => {
      if (tipo(v) !== "object") return void errores.push(`${ruta}: se esperaba objeto, llegó ${tipo(v)}`);
      for (const [k, f] of Object.entries(v as object)) objeto({ url: textoNoVacio })(f, `${ruta}.${k}`, errores);
    }),
  },
);

/** Autor con foto y contributorType (portada y artículo). */
export const Autor = objeto(
  { id: numero, name: textoNoVacio, slug: textoNoVacio, headline: texto },
  {
    honorific: anulable(texto),
    bio: anulable(texto),
    linkedinUrl: anulable(texto),
    photo: anulable(Media),
    contributorType: anulable(objeto({ name: texto }, { slug: anulable(texto) })),
  },
);

const HijoTexto = objeto({ type: texto, text: texto }, { bold: booleano, italic: booleano, underline: booleano });

/** components/article/article-content.tsx: los cinco bloques que sabe pintar. */
export const COMPONENTES = {
  "article.text-block": objeto(
    { id: numero, body: lista(objeto({ type: texto, children: lista(HijoTexto) })) },
    { dropCap: anulable(booleano) },
  ),
  "article.section-header": objeto({ id: numero, index: numero, title: texto }),
  "article.impact-message": objeto({ id: numero, quote: texto, author: texto }, { affiliation: anulable(texto) }),
  // ImageBlock lee block.image.url sin comprobar: sin imagen, la página falla al pintar
  "article.image-block": objeto({ id: numero, image: Media }, { caption: anulable(texto), altText: anulable(texto) }),
  "article.list-block": objeto({ id: numero, items: lista(objeto({ id: numero, title: texto, description: texto })) }),
} satisfies Record<string, Esquema>;

export const Bloque = bloques(COMPONENTES);
export const Referencia = objeto({ citation: texto }, { url: anulable(texto) });

/** Portada (app/page.tsx): tarjetas con heroImage y autores con foto y contributorType. */
export const PostPortada = objeto(
  { id: numero, title: textoNoVacio, slug: textoNoVacio },
  {
    documentId: texto,
    subtitle: anulable(texto),
    summary: anulable(texto),
    readingMinutes: anulable(numero),
    isFeatured: anulable(booleano),
    heroImage: anulable(Media),
    authors: lista(Autor),
  },
);

/**
 * Artículo, consulta base (`populate=*`): título, referencias y bloques de primer nivel. `populate=*` no trae los
 * items de list-block ni la image de image-block: el sitio los toma de la consulta anidada (ver PostAnidado).
 */
const BloqueBase = objeto({ id: numero, __component: textoNoVacio });
export const PostBase = objeto(
  { id: numero, title: textoNoVacio, slug: textoNoVacio, content: lista(BloqueBase), references: lista(Referencia) },
  { subtitle: anulable(texto), summary: anulable(texto), readingMinutes: anulable(numero) },
);

/** Artículo, consulta anidada (`populate[content][on]`): Strapi devuelve SOLO list-block (con items) e image-block (con image). */
export const PostAnidado = objeto({ id: numero, content: lista(Bloque) });

/** Artículo, consulta de edición: «Volumen N». */
export const PostEdicion = objeto({ id: numero, edicion: anulable(objeto({ volume: numero })) });

/** Artículo, consulta de autores. */
export const PostAutores = objeto({ id: numero, authors: lista(Autor) });

/** Página simple (app/[slug]/page.tsx). */
export const Pagina = objeto(
  { id: numero, title: textoNoVacio, slug: textoNoVacio },
  { subtitle: anulable(texto), description: anulable(texto), image: anulable(Media) },
);

/** Menú de la cabecera (components/layout/site-header.tsx). */
export const PaginaMenu = objeto({ id: numero, title: textoNoVacio, slug: textoNoVacio, showInMenu: booleano });
