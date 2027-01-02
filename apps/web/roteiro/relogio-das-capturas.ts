/**
 * As capturas param o relógio em 18/03/2026, no serviço de ensaio e no navegador. O roteiro que
 * não precisa de data fixa escreve `--data-de-hoje` na linha `// capturas:`. O serviço é um só
 * por rodada: ele só anda no dia de hoje quando todos os roteiros pedidos escreveram isso.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Ligada pela configuração e herdada pelos trabalhadores, para servidor e tela concordarem. */
export const COM_DATA_DE_HOJE = "CAPTURAS_COM_DATA_DE_HOJE";

function dispensaDataFixa(texto: string) {
  const cabecalho = texto.split("\n").slice(0, 10).join("\n");
  return /^\/\/ capturas: \S.*\s--data-de-hoje(\s|$)/m.test(cabecalho);
}

/** `argumentos` são os da linha de comando; os filtros de roteiro são expressões sobre o caminho. */
export function rodadaComDataDeHoje(
  argumentos: readonly string[],
  roteiros: ReadonlyMap<string, string>,
) {
  const filtros = argumentos
    .filter((um) => !um.startsWith("-") && um.includes("spec"))
    .map((um) => new RegExp(um.replace(/(:\d+){1,2}$/, "")));
  const pedidos = [...roteiros].filter(([caminho]) => filtros.some((um) => um.test(caminho)));
  return pedidos.length > 0 && pedidos.every(([, texto]) => dispensaDataFixa(texto));
}

export function roteirosDaPasta(pasta: string) {
  return new Map(
    readdirSync(pasta)
      .filter((nome) => nome.endsWith(".spec.ts"))
      .map((nome) => [join(pasta, nome), readFileSync(join(pasta, nome), "utf8")]),
  );
}
