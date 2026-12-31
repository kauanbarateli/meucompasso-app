/** A tela do módulo é montada pelo site: sem a marca na primeira linha, a compilação inteira cai. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const TELA = /^modules\/[^/]+\/interface\.tsx$/;
const MARCA = /^\uFEFF?["']use client["'];?\r?(\n|$)/;

export function conferirMarcaDeCliente(raiz: string, arquivos: string[]) {
  return arquivos
    .filter(
      (arquivo) => TELA.test(arquivo) && !MARCA.test(readFileSync(join(raiz, arquivo), "utf8")),
    )
    .map((arquivo) => ({ regra: "interface-sem-marca", arquivo, alvo: "use client" }));
}
