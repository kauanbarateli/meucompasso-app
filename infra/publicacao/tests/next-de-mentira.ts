/** Uma cópia do repositório reduzida ao que uma hospedagem liga: um `next` de mentira. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Anota o ambiente que recebeu e responde como o serviço: a versão, a saúde do banco só com o
 * segredo certo, e a versão em qualquer outro caminho.
 */
const NEXT = `
  const porta = Number(process.argv.at(-1));
  require("node:fs").writeFileSync("ambiente.json", JSON.stringify(process.env));
  require("node:http")
    .createServer((pedido, resposta) => {
      const { APP_VERSAO, APP_IMPLANTACAO, SAUDE_SEGREDO } = process.env;
      if (pedido.url === "/api/saude/banco") {
        const entra = pedido.headers.authorization === "Bearer " + SAUDE_SEGREDO;
        const quem = entra ? { implantacao: APP_IMPLANTACAO } : {};
        return resposta.writeHead(entra ? 200 : 401).end(JSON.stringify(quem));
      }
      if (pedido.url === "/api/saude") return resposta.end(JSON.stringify({ versao: APP_VERSAO }));
      resposta.end(APP_VERSAO);
    })
    .listen(porta, "127.0.0.1");
`;

export function instalarNext(copia: string): void {
  const bin = join(copia, "apps/web/node_modules/next/dist/bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "next"), NEXT);
  // O que o servidor anota tem segredo: fica fora da cópia que a publicação vasculha.
  writeFileSync(join(copia, "apps/web/.gitignore"), "ambiente.json\n");
}

export function copiaCompilada(pasta: string): string {
  const copia = join(pasta, "copia");
  instalarNext(copia);
  return copia;
}
