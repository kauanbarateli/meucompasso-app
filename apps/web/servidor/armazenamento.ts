import { createServer } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
  type ArmazenamentoDeArquivos,
  criarArmazenamentoEmMemoria,
  criarArmazenamentoS3,
} from "@app/conectores/armazenamento";

import {
  type AmbienteDoArmazenamento,
  verificarArmazenamentoReal,
} from "./configuracao-do-armazenamento.ts";
import { arquivosSimulados, objetosNoDisco, usoLocal } from "./uso-local.ts";

export interface ArmazenamentoDaWeb {
  porta: ArmazenamentoDeArquivos;
  simulador: boolean;
}

function simuladorLocal(
  origemDaPagina: string,
  agora: () => Date,
  objetos?: ReturnType<typeof objetosNoDisco>,
): ArmazenamentoDaWeb {
  const memoria = criarArmazenamentoEmMemoria({ agora, ...(objetos && { objetos }) });
  let endereco: Promise<string> | undefined;

  function ligar() {
    return new Promise<string>((resolver, rejeitar) => {
      const servidor = createServer({ requestTimeout: 120_000 }, async (entrada, saida) => {
        try {
          const origem = entrada.headers.origin;
          saida.setHeader("cache-control", "no-store");
          saida.setHeader("x-content-type-options", "nosniff");
          saida.setHeader("vary", "Origin");
          if (origem !== origemDaPagina) {
            saida.writeHead(403).end();
            return;
          }
          saida.setHeader("access-control-allow-origin", origem);
          if (entrada.method === "OPTIONS") {
            saida.setHeader("access-control-allow-methods", "GET, PUT");
            saida.setHeader("access-control-allow-headers", "content-type, if-none-match");
            saida.writeHead(204).end();
            return;
          }
          if (entrada.method !== "GET" && entrada.method !== "PUT") {
            saida.writeHead(405).end();
            return;
          }
          const url = new URL(entrada.url ?? "/", "https://memoria.invalid");
          if (url.origin !== "https://memoria.invalid") {
            saida.writeHead(403).end();
            return;
          }
          const resposta = await memoria.atender(
            new Request(url, {
              method: entrada.method,
              ...(entrada.method === "PUT" && { body: Readable.toWeb(entrada), duplex: "half" }),
            } as RequestInit),
          );
          for (const [nome, valor] of resposta.headers) saida.setHeader(nome, valor);
          saida.writeHead(resposta.status);
          saida.end(resposta.body ? Buffer.from(await resposta.arrayBuffer()) : undefined);
        } catch {
          if (saida.headersSent) saida.destroy();
          else saida.writeHead(503).end();
        }
      });
      servidor.once("error", rejeitar);
      servidor.listen(0, "127.0.0.1", () => {
        const porta = servidor.address();
        if (porta && typeof porta !== "string") resolver(`http://127.0.0.1:${porta.port}`);
        else rejeitar(new Error("Armazenamento de desenvolvimento indisponível."));
      });
      servidor.unref();
    });
  }

  async function enderecoLocal(url: string) {
    endereco ??= ligar().catch((erro) => {
      endereco = undefined;
      throw erro;
    });
    return new URL(new URL(url).pathname, await endereco).href;
  }

  return {
    simulador: true,
    porta: {
      ler: memoria.ler,
      gravar: memoria.gravar,
      remover: memoria.remover,
      async pedirEnvio(entrada) {
        const envio = await memoria.pedirEnvio(entrada);
        return { ...envio, url: await enderecoLocal(envio.url) };
      },
      async enderecoLeitura(entrada) {
        return enderecoLocal(await memoria.enderecoLeitura(entrada));
      },
    },
  };
}

function ehLocal(origem: string): boolean {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origem).hostname);
  } catch {
    return false;
  }
}

const globalDosSimuladores = globalThis as typeof globalThis & {
  armazenamentoLocalDaWeb?: Map<string, ArmazenamentoDaWeb>;
};

export function criarArmazenamentoDaWeb(
  ambiente: AmbienteDoArmazenamento,
  origemDaPagina: string,
  agora: () => Date,
): ArmazenamentoDaWeb | undefined {
  const verificacao = verificarArmazenamentoReal(ambiente, origemDaPagina);
  if (verificacao.situacao === "completa") {
    const { origem, valores } = verificacao;
    return {
      simulador: false,
      porta: criarArmazenamentoS3({
        acesso: {
          accessKeyId: valores.ARMAZENAMENTO_CHAVE,
          secretAccessKey: valores.ARMAZENAMENTO_SEGREDO,
        },
        acessoRemocao: {
          accessKeyId: valores.ARMAZENAMENTO_REMOCAO_CHAVE,
          secretAccessKey: valores.ARMAZENAMENTO_REMOCAO_SEGREDO,
        },
        origem,
        regiao: valores.ARMAZENAMENTO_REGIAO,
        bucket: valores.ARMAZENAMENTO_BUCKET,
        agora,
        enviar: (pedido) => fetch(pedido, { redirect: "error" }),
        cabecalhosSeguros: true,
      }),
    };
  }
  const emUso = usoLocal(ambiente, origemDaPagina);
  if (
    (ambiente.NODE_ENV === "test" ||
      ambiente.NODE_ENV === "development" ||
      arquivosSimulados(ambiente, origemDaPagina)) &&
    ehLocal(origemDaPagina)
  ) {
    globalDosSimuladores.armazenamentoLocalDaWeb ??= new Map();
    const simuladores = globalDosSimuladores.armazenamentoLocalDaWeb;
    const atual =
      simuladores.get(origemDaPagina) ??
      simuladorLocal(
        origemDaPagina,
        agora,
        emUso && ambiente.USO_PASTA
          ? objetosNoDisco(join(ambiente.USO_PASTA, "arquivos"))
          : undefined,
      );
    simuladores.set(origemDaPagina, atual);
    return atual;
  }
  return undefined;
}
