/* Commit y rama del proyecto para la cabecera de los informes (vacío si no es un repositorio git). */
import { ejecutar } from "./proceso.mjs";

export async function infoGit(raiz) {
  const git = async (...a) => {
    const r = await ejecutar("git", a, { cwd: raiz, tiempoMax: 20_000 });
    return r.codigo === 0 ? r.salida.trim() : "";
  };
  const commit = await git("rev-parse", "--short", "HEAD");
  if (!commit) return {};
  // Sin contar archivos no versionados: los informes y registros que genera la propia ejecución no son «cambios»
  const sucio = await git("status", "--porcelain", "--untracked-files=no");
  // En Actions la copia está en «HEAD desprendido» en los PR: GITHUB_HEAD_REF / GITHUB_REF_NAME dan la rama real
  const rama = process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME || (await git("rev-parse", "--abbrev-ref", "HEAD"));
  return { commit: commit + (sucio ? " (+cambios sin confirmar)" : ""), rama };
}
