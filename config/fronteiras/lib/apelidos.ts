import { join } from "node:path";
import { opcoesDoTsconfig } from "./typescript.ts";

const CONFIGURACAO = /(^|\/)(ts|js)config[^/]*\.json$/;

/**
 * O verificador não segue `paths` nem `baseUrl`, e o compilador segue: o import
 * apontaria para um arquivo na checagem de tipos e para outro aqui.
 */
export function conferirApelidos(raiz: string, arquivos: string[]) {
  return arquivos
    .filter((arquivo) => CONFIGURACAO.test(arquivo))
    .flatMap((arquivo) => {
      const opcoes = opcoesDoTsconfig(join(raiz, arquivo));
      return ["paths", "baseUrl"]
        .filter((chave) => opcoes[chave] !== undefined)
        .map((alvo) => ({ regra: "alias-de-caminho", arquivo, alvo }));
    });
}
