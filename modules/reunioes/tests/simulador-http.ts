/** Proxy local para o cliente instalado ensaiar falhas sem mudar o serviço. */
import { createServer, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { comFalhasProgramadas, type FalhaSimulada } from "../servidor.ts";

const [portaDoServico, portaDoProxy, ...eventos] = process.argv.slice(2);
const falhas = new Set<string>(["limite", "indisponivel", "sessao_expirada", "resposta_perdida"]);
const portaValida = (valor: string | undefined) =>
  valor && /^\d{1,5}$/.test(valor) && Number(valor) > 0 && Number(valor) <= 65535;
if (
  !portaValida(portaDoServico) ||
  !portaValida(portaDoProxy) ||
  portaDoProxy === portaDoServico ||
  eventos.some((evento) => !falhas.has(evento))
) {
  throw new Error("Informe as portas do serviço e do proxy, seguidas dos eventos da simulação.");
}

const origem = `http://127.0.0.1:${portaDoServico}`;
const cabecalhos = (entrada: IncomingMessage) => {
  const headers = new Headers();
  for (const nome of ["authorization", "content-type", "idempotency-key", "content-length"]) {
    const valor = entrada.headers[nome];
    if (typeof valor === "string") headers.set(nome, valor);
  }
  return headers;
};
const tratar = comFalhasProgramadas(
  (pedido) => fetch(pedido, { redirect: "manual" }),
  eventos as FalhaSimulada[],
);

createServer(async (entrada, saida) => {
  try {
    const caminho = entrada.url ?? "";
    if (!/^\/api\/v1\/timbro\/(publications|transcripts)\/[a-f0-9-]+$/.test(caminho)) {
      saida.writeHead(404).end();
      return;
    }
    const metodo = entrada.method ?? "GET";
    const pedido = new Request(`${origem}${caminho}`, {
      method: metodo,
      headers: cabecalhos(entrada),
      ...(metodo === "PUT" ? { body: Readable.toWeb(entrada) as BodyInit, duplex: "half" } : {}),
    });
    const resposta = await tratar(pedido);
    saida.writeHead(resposta.status, Object.fromEntries(resposta.headers));
    saida.end(Buffer.from(await resposta.arrayBuffer()));
  } catch {
    saida.destroy();
  }
}).listen(Number(portaDoProxy), "127.0.0.1", () => {
  console.info(`Simulador em http://127.0.0.1:${portaDoProxy}`);
});
