// Casos de prueba de reglas/opengrep/web.yml (anotaciones de «opengrep test»): «ruleid» marca la línea
// siguiente como hallazgo esperado y «ok» como línea que no debe dar hallazgo.
import { exec, execFile } from "node:child_process";
import { NextResponse, type NextRequest } from "next/server";

export function A({ post, html, data }: { post: object; html: string; data: object }) {
  return (
    <>
      {/* ruleid: kit.json-ld-sin-escapar */}
      <script dangerouslySetInnerHTML={{ __html: JSON.stringify(post) }} />
      {/* ok: kit.json-ld-sin-escapar */}
      <script dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
      {/* ruleid: kit.dangerously-set-inner-html-variable */}
      <div dangerouslySetInnerHTML={{ __html: html }} />
      {/* ok: kit.dangerously-set-inner-html-variable */}
      <div dangerouslySetInnerHTML={{ __html: "<b>fijo</b>" }} />
    </>
  );
}

export function b(el: HTMLElement, value: string) {
  // ruleid: kit.inner-html-dinamico
  el.innerHTML = value;
  // ok: kit.inner-html-dinamico
  el.innerHTML = "";
  // ruleid: kit.eval-o-function
  eval(value);
  // ruleid: kit.eval-o-function
  const f = new Function("a", value);
  return f;
}

export function c(name: string, db: { raw: (q: string) => void }) {
  // ruleid: kit.comando-con-interpolacion
  exec(`git log ${name}`);
  // ok: kit.comando-con-interpolacion
  execFile("git", ["log", name]);
  // ruleid: kit.sql-crudo-interpolado
  db.raw(`select * from posts where slug = '${name}'`);
  // ok: kit.sql-crudo-interpolado
  db.raw("select 1");
}

export function d(req: NextRequest) {
  // ruleid: kit.secreto-en-variable-publica
  const s = process.env.NEXT_PUBLIC_STRAPI_TOKEN;
  // ok: kit.secreto-en-variable-publica
  const u = process.env.NEXT_PUBLIC_API_URL;
  // ruleid: kit.fetch-http-en-claro
  fetch("http://api.ejemplo.com/datos");
  // ok: kit.fetch-http-en-claro
  fetch("http://localhost:1337/api/posts");
  // ruleid: kit.redireccion-abierta
  return NextResponse.redirect(req.nextUrl.searchParams.get("volver")!, 302) ?? s ?? u;
}

export const config = {
  images: {
    // ruleid: kit.next-imagenes-svg-o-comodin
    remotePatterns: [{ hostname: "**" }],
  },
};

export const ruta = {
  // ruleid: kit.strapi-ruta-sin-auth
  routes: [{ method: "GET", path: "/x", handler: "x.find", config: { auth: false } }],
};
