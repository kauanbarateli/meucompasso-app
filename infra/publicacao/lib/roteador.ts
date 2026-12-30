/**
 * O endereço fixo de um ambiente local: cada pedido vai para a porta anotada no arquivo de
 * destino. Trocar o arquivo troca a versão no ar de uma vez, sem janela sem resposta. Sem o
 * arquivo, não há nada no ar. Quem escuta anota o próprio número: se quem o ligou morrer no
 * meio, ele ainda é achado.
 *
 * `node roteador.ts <porta> <arquivo de destino> <arquivo do número>`
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";

const [porta, destino, numero] = process.argv.slice(2);
if (!porta || !destino || !numero) {
  throw new Error("Use: roteador <porta> <arquivo de destino> <arquivo do número>.");
}

createServer((pedido, resposta) => {
  if (!existsSync(destino)) return void resposta.writeHead(503).end("Nada no ar.");
  const adiante = request(
    {
      host: "127.0.0.1",
      port: Number(readFileSync(destino, "utf8")),
      method: pedido.method,
      path: pedido.url,
      headers: pedido.headers,
    },
    (vinda) => {
      resposta.writeHead(vinda.statusCode ?? 502, vinda.headers);
      vinda.pipe(resposta);
    },
  );
  adiante.on("error", () => resposta.writeHead(502).end());
  pedido.pipe(adiante);
}).listen(Number(porta), "127.0.0.1", () => writeFileSync(numero, `${process.pid}`));
