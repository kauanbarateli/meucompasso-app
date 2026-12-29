/**
 * Onde um ensaio pode instalar: só em pasta temporária. O destino padrão é o do responsável, com
 * o app e os dados dele, e nenhum teste passa perto.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const dentro = (caminho: string, pasta: string) => `${caminho}${sep}`.startsWith(`${pasta}${sep}`);

export function exigirPastaDeEnsaio(caminho: string): string {
  const inteiro = resolve(caminho);
  // No Mac a pasta temporária tem dois nomes, `/var/…` e `/private/var/…`: a raiz é recusada nos dois.
  const raizes = [resolve(tmpdir()), realpathSync(tmpdir()), "/tmp", "/private/tmp"];
  const temporarias = [...raizes, "/private/var/folders"];
  if (
    dentro(inteiro, join(homedir(), "Applications")) ||
    temporarias.includes(inteiro) ||
    !temporarias.some((pasta) => dentro(inteiro, pasta))
  ) {
    throw new Error(`Ensaio só instala em pasta temporária, e não em ${inteiro}.`);
  }
  return inteiro;
}

/**
 * A pasta de um ensaio, sempre a mesma nesta cópia do repositório: o identificador do app sai do
 * caminho, e um caminho novo a cada vez deixaria no Mac um contêiner a mais por rodada.
 */
export function pastaDoEnsaio(nome: string): string {
  const raiz = fileURLToPath(new URL("../../../", import.meta.url));
  const resumo = createHash("sha256").update(raiz).digest("hex").slice(0, 8);
  return exigirPastaDeEnsaio(join(tmpdir(), `ensaio-${nome}-${resumo}`));
}
