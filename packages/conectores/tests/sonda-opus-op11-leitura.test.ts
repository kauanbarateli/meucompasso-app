/**
 * Sonda da revisão do OP-11 (4f9fdefc). Destino: packages/conectores/tests/
 * pnpm vitest run --project unidade --reporter=verbose packages/conectores/tests/sonda-opus-op11-leitura.test.ts
 * Servidor só em 127.0.0.1. Verde = o defeito não existe.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { criarArmazenamentoS3 } from "../armazenamento.ts";

it("F um arquivo que chega devagar, sem parar, é lido inteiro depois de 15 s", async () => {
  const parte = Buffer.alloc(64 * 1024, 1);
  const partes = 18;
  const servidor = createServer((_pedido, resposta) => {
    resposta.writeHead(200, { "content-length": String(parte.length * partes) });
    let enviadas = 0;
    const relogio = setInterval(() => {
      resposta.write(parte);
      if (++enviadas === partes) {
        clearInterval(relogio);
        resposta.end();
      }
    }, 1_000);
    resposta.on("close", () => clearInterval(relogio));
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  const { port } = servidor.address() as AddressInfo;
  try {
    const armazenamento = criarArmazenamentoS3({
      acesso: { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" },
      origem: "https://armazenamento.exemplo.invalid",
      regiao: "local",
      bucket: "privado",
      agora: () => new Date(),
      // O mesmo que apps/web/servidor/armazenamento.ts faz: `fetch` com o sinal do pedido.
      enviar: (pedido) => fetch(`http://127.0.0.1:${port}/`, { signal: pedido.signal }),
    });
    const inicio = performance.now();
    const lido = await armazenamento
      .ler("chave-sintetica")
      .then((corpo) => new Response(corpo).arrayBuffer())
      .then(
        (bytes) => `${bytes.byteLength} bytes`,
        (erro: Error) => `cortado: ${erro.name}`,
      );
    console.log("F", lido, "em", Math.round(performance.now() - inicio), "ms");
    expect(lido).toBe(`${parte.length * partes} bytes`);
  } finally {
    servidor.closeAllConnections();
    await new Promise((pronto) => servidor.close(pronto));
  }
}, 40_000);
