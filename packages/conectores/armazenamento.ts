/** Porta do armazenamento privado. As chaves são opacas e criadas pelo serviço. */
import { randomBytes } from "node:crypto";
import { AwsV4Signer } from "aws4fetch";
export const LIMITES_DE_ARQUIVOS = {
  imagemBytes: 10_000_000,
  arquivoBytes: 50_000_000,
  imagemPixels: 50_000_000,
  imagemLadoEntrada: 16_384,
  imagemAbertaBytes: 200_000_000,
  imagemAbertaIntegralBytes: 64 * 1024 * 1024,
  imagemMetadadosBytes: 1024 * 1024,
  imagemLado: 4096,
  enviosAbertos: 20,
  envioSegundos: 15 * 60,
  conferenciaSegundos: 2 * 60,
  leituraSegundos: 60,
  orfaoHoras: 24,
  corpoPedidoBytes: 8_192,
} as const;

export interface ArmazenamentoDeArquivos {
  pedirEnvio(entrada: {
    chave: string;
    tamanho: number;
    expiraEm?: Date;
  }): Promise<{ url: string; cabecalhos: Record<string, string> }>;
  remover(chave: string): Promise<void>;
  ler(chave: string): Promise<ReadableStream<Uint8Array> | null>;
  gravar(entrada: {
    chave: string;
    tamanho: number;
    bytes: ReadableStream<Uint8Array>;
  }): Promise<void>;
  enderecoLeitura(entrada: {
    chave: string;
    tipo: string;
    imagemReprocessada: boolean;
  }): Promise<string>;
}

export class ErroDeRemocao extends Error {
  readonly codigo: "remocao_desativada" | "indisponivel";

  constructor(codigo: "remocao_desativada" | "indisponivel") {
    super("Não foi possível remover o arquivo.");
    this.name = "ErroDeRemocao";
    this.codigo = codigo;
  }
}

/** Uma falha da leitura que o consumidor pode distinguir de uma falha da sua própria rodada. */
export class ErroDeLeitura extends Error {
  readonly transitoria: boolean;

  constructor(transitoria: boolean) {
    super("Armazenamento indisponível.");
    this.name = "ErroDeLeitura";
    this.transitoria = transitoria;
  }
}

export interface AcessoS3 {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ConfiguracaoS3 {
  acesso: AcessoS3;
  acessoRemocao?: AcessoS3;
  origem: string;
  regiao: string;
  bucket: string;
  agora: () => Date;
  enviar: (pedido: Request) => Promise<Response>;
  /** Só depois de a origem de leitura garantir o cabeçalho nosniff. */
  cabecalhosSeguros?: boolean;
}

export function criarArmazenamentoS3(configuracao: ConfiguracaoS3) {
  function endereco(chave: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(chave)) throw new Error("Chave inválida.");
    const origem = new URL(configuracao.origem);
    if (origem.protocol !== "https:" || origem.pathname !== "/" || origem.search || origem.hash) {
      throw new Error("Origem inválida.");
    }
    return new URL(`/${encodeURIComponent(configuracao.bucket)}/${chave}`, origem);
  }

  async function assinar(
    chave: string,
    metodo: "GET" | "PUT" | "DELETE",
    segundos: number,
    headers: Record<string, string>,
    consulta: Record<string, string> = {},
    instante: Date = configuracao.agora(),
    acesso: AcessoS3 = configuracao.acesso,
  ) {
    const url = endereco(chave);
    for (const [nome, valor] of Object.entries(consulta)) url.searchParams.set(nome, valor);
    url.searchParams.set("X-Amz-Expires", String(segundos));
    const assinador = new AwsV4Signer({
      url: url.toString(),
      method: metodo,
      headers,
      ...acesso,
      service: "s3",
      region: configuracao.regiao,
      datetime: instante.toISOString().replace(/[:-]|\.\d{3}/g, ""),
      signQuery: true,
      allHeaders: true,
    });
    return assinador.sign();
  }

  return {
    async pedirEnvio({
      chave,
      tamanho,
      expiraEm,
    }: {
      chave: string;
      tamanho: number;
      expiraEm?: Date;
    }) {
      if (
        !Number.isSafeInteger(tamanho) ||
        tamanho <= 0 ||
        tamanho > LIMITES_DE_ARQUIVOS.arquivoBytes
      ) {
        throw new Error("Tamanho inválido.");
      }
      const instante = configuracao.agora();
      const segundos = expiraEm
        ? Math.min(
            LIMITES_DE_ARQUIVOS.envioSegundos,
            Math.floor((expiraEm.getTime() - instante.getTime()) / 1000),
          )
        : LIMITES_DE_ARQUIVOS.envioSegundos;
      if (!Number.isFinite(segundos) || segundos < 1) throw new Error("Envio vencido.");
      const cabecalhos = { "content-length": String(tamanho), "if-none-match": "*" };
      const pedido = await assinar(chave, "PUT", segundos, cabecalhos, {}, instante);
      return { url: pedido.url.toString(), cabecalhos };
    },
    async enderecoLeitura({
      chave,
      tipo,
      imagemReprocessada,
    }: {
      chave: string;
      tipo: string;
      imagemReprocessada: boolean;
    }): Promise<string> {
      if (!configuracao.cabecalhosSeguros)
        throw new Error("Origem de leitura sem cabeçalhos de segurança.");
      const imagem = tipo === "image/jpeg" || tipo === "image/png";
      const comuns = ["application/pdf", "application/zip", "application/octet-stream"];
      if ((!imagem && !comuns.includes(tipo)) || imagem !== imagemReprocessada) {
        throw new Error("Tipo de leitura inválido.");
      }
      const assinado = await assinar(
        chave,
        "GET",
        LIMITES_DE_ARQUIVOS.leituraSegundos,
        {},
        {
          "response-content-type": tipo,
          "response-content-disposition": imagem
            ? "inline"
            : tipo === "application/pdf"
              ? "attachment; filename=documento.pdf"
              : "attachment; filename=arquivo",
        },
      );
      return assinado.url.toString();
    },
    async gravar({
      chave,
      tamanho,
      bytes,
    }: {
      chave: string;
      tamanho: number;
      bytes: ReadableStream<Uint8Array>;
    }): Promise<void> {
      if (
        !Number.isSafeInteger(tamanho) ||
        tamanho < 1 ||
        tamanho > LIMITES_DE_ARQUIVOS.arquivoBytes
      ) {
        throw new Error("Tamanho inválido.");
      }
      const cabecalhos = { "content-length": String(tamanho), "if-none-match": "*" };
      const assinado = await assinar(chave, "PUT", LIMITES_DE_ARQUIVOS.envioSegundos, cabecalhos);
      let recebidos = 0;
      const verificado = bytes.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(parte, controle) {
            recebidos += parte.byteLength;
            if (recebidos > tamanho) throw new Error("Tamanho inválido.");
            controle.enqueue(parte);
          },
          flush() {
            if (recebidos !== tamanho) throw new Error("Tamanho inválido.");
          },
        }),
      );
      const pedido = new Request(assinado.url, {
        method: "PUT",
        headers: cabecalhos,
        body: verificado,
        duplex: "half",
      } as RequestInit);
      const resposta = await configuracao.enviar(pedido);
      if (!resposta.ok) throw new Error("Armazenamento indisponível.");
    },
    async remover(chave: string): Promise<void> {
      const acesso = configuracao.acessoRemocao;
      if (!acesso || acesso.accessKeyId === configuracao.acesso.accessKeyId) {
        throw new ErroDeRemocao("remocao_desativada");
      }
      try {
        const assinado = await assinar(chave, "DELETE", 60, {}, {}, configuracao.agora(), acesso);
        const resposta = await configuracao.enviar(
          new Request(assinado.url, { method: "DELETE", signal: AbortSignal.timeout(15_000) }),
        );
        if (resposta.ok || resposta.status === 404) return;
      } catch {
        throw new ErroDeRemocao("indisponivel");
      }
      throw new ErroDeRemocao("indisponivel");
    },
    async ler(chave: string): Promise<ReadableStream<Uint8Array> | null> {
      const pedido = await assinar(chave, "GET", LIMITES_DE_ARQUIVOS.leituraSegundos, {});
      let resposta: Response;
      const cancelamento = new AbortController();
      let expirou = false;
      let prazo: ReturnType<typeof setTimeout> | undefined;
      const espera = new Promise<never>((_, rejeitar) => {
        prazo = setTimeout(() => {
          expirou = true;
          cancelamento.abort();
          rejeitar(new ErroDeLeitura(true));
        }, 15_000);
      });
      try {
        resposta = await Promise.race([
          configuracao.enviar(new Request(pedido.url, { signal: cancelamento.signal })),
          espera,
        ]);
      } catch (erro) {
        if (
          expirou ||
          erro instanceof TypeError ||
          (erro instanceof DOMException && erro.name === "TimeoutError")
        ) {
          throw new ErroDeLeitura(true);
        }
        throw erro;
      } finally {
        clearTimeout(prazo);
      }
      const { status } = resposta;
      if (status === 404) return null;
      if (!resposta.ok) {
        throw new ErroDeLeitura(
          status === 408 || status === 429 || (status >= 500 && status !== 501 && status !== 505),
        );
      }
      if (!resposta.body) return null;
      const leitor = resposta.body.getReader();
      return new ReadableStream<Uint8Array>({
        async pull(controle) {
          let expirou = false;
          let prazo: ReturnType<typeof setTimeout> | undefined;
          const espera = new Promise<never>((_, rejeitar) => {
            prazo = setTimeout(() => {
              expirou = true;
              cancelamento.abort();
              rejeitar(new ErroDeLeitura(true));
            }, 15_000);
          });
          try {
            const parte = await Promise.race([leitor.read(), espera]);
            if (parte.done) controle.close();
            else controle.enqueue(parte.value);
          } catch (erro) {
            controle.error(expirou ? new ErroDeLeitura(true) : erro);
          } finally {
            clearTimeout(prazo);
          }
        },
        async cancel() {
          cancelamento.abort();
          await leitor.cancel().catch(() => {});
        },
      });
    },
  };
}

/** Adaptador apenas para ensaios locais: os bytes vivem enquanto o processo vive. */
export function criarArmazenamentoEmMemoria({
  agora,
  objetos = new Map<string, Uint8Array>(),
}: {
  agora: () => Date;
  /** Onde os bytes ficam. Sem isto, só na memória do processo. */
  objetos?: {
    get(chave: string): Uint8Array | undefined;
    has(chave: string): boolean;
    set(chave: string, bytes: Uint8Array): unknown;
    delete(chave: string): unknown;
  };
}) {
  const envios = new Map<string, { chave: string; tamanho: number; expira: number }>();
  const leituras = new Map<
    string,
    { chave: string; tipo: string; disposicao: string; expira: number }
  >();
  const token = () => randomBytes(32).toString("hex");
  function expurgar() {
    const instante = agora().getTime();
    for (const [id, registro] of envios) if (instante >= registro.expira) envios.delete(id);
    for (const [id, registro] of leituras) if (instante >= registro.expira) leituras.delete(id);
  }
  let falhaNaRemocao: "antes" | "depois" | undefined;
  const memoria = {
    falharProximaRemocao(etapa: "antes" | "depois") {
      falhaNaRemocao = etapa;
    },
    async remover(chave: string): Promise<void> {
      const falha = falhaNaRemocao;
      falhaNaRemocao = undefined;
      if (falha === "antes") throw new ErroDeRemocao("indisponivel");
      objetos.delete(chave);
      if (falha === "depois") throw new ErroDeRemocao("indisponivel");
    },
    async pedirEnvio({
      chave,
      tamanho,
      expiraEm,
    }: {
      chave: string;
      tamanho: number;
      expiraEm?: Date;
    }) {
      if (
        !/^[A-Za-z0-9_-]+$/.test(chave) ||
        !Number.isSafeInteger(tamanho) ||
        tamanho < 1 ||
        tamanho > LIMITES_DE_ARQUIVOS.arquivoBytes
      )
        throw new Error("Pedido de armazenamento inválido.");
      expurgar();
      const instante = agora().getTime();
      const expira = Math.min(
        instante + LIMITES_DE_ARQUIVOS.envioSegundos * 1000,
        expiraEm?.getTime() ?? Infinity,
      );
      if (!Number.isFinite(expira) || expira <= instante) throw new Error("Envio vencido.");
      const id = token();
      envios.set(id, { chave, tamanho, expira });
      return { url: `https://memoria.invalid/envio/${id}`, cabecalhos: {} };
    },
    async enderecoLeitura({
      chave,
      tipo,
      imagemReprocessada,
    }: {
      chave: string;
      tipo: string;
      imagemReprocessada: boolean;
    }): Promise<string> {
      const imagem = tipo === "image/jpeg" || tipo === "image/png";
      const comuns = ["application/pdf", "application/zip", "application/octet-stream"];
      if ((!imagem && !comuns.includes(tipo)) || imagem !== imagemReprocessada)
        throw new Error("Tipo de leitura inválido.");
      expurgar();
      const id = token();
      leituras.set(id, {
        chave,
        tipo,
        disposicao: imagem
          ? "inline"
          : tipo === "application/pdf"
            ? "attachment; filename=documento.pdf"
            : "attachment; filename=arquivo",
        expira: agora().getTime() + LIMITES_DE_ARQUIVOS.leituraSegundos * 1000,
      });
      return `https://memoria.invalid/leitura/${id}`;
    },
    async gravar({
      chave,
      tamanho,
      bytes,
    }: {
      chave: string;
      tamanho: number;
      bytes: ReadableStream<Uint8Array>;
    }): Promise<void> {
      const envio = await memoria.pedirEnvio({ chave, tamanho });
      const pedido = new Request(envio.url, {
        method: "PUT",
        body: bytes,
        duplex: "half",
      } as RequestInit);
      if (!(await memoria.atender(pedido)).ok) throw new Error("Armazenamento indisponível.");
    },
    async atender(pedido: Request): Promise<Response> {
      const url = new URL(pedido.url);
      const achado = /^\/(envio|leitura)\/([a-f0-9]{64})$/.exec(url.pathname);
      const operacao = achado?.[1];
      const id = achado?.[2];
      if (url.origin !== "https://memoria.invalid" || url.search || !id)
        return new Response(null, { status: 403 });
      if (operacao === "leitura" && pedido.method === "GET") {
        const autorizacao = leituras.get(id);
        if (!autorizacao || agora().getTime() >= autorizacao.expira) {
          leituras.delete(id);
          return new Response(null, { status: 403 });
        }
        const bytes = objetos.get(autorizacao.chave);
        if (!bytes) return new Response(null, { status: 404 });
        return new Response(bytes.slice(), {
          headers: {
            "content-type": autorizacao.tipo,
            "content-disposition": autorizacao.disposicao,
            "x-content-type-options": "nosniff",
          },
        });
      }
      if (operacao !== "envio" || pedido.method !== "PUT")
        return new Response(null, { status: 403 });
      const autorizacao = envios.get(id);
      if (!autorizacao) return new Response(null, { status: 403 });
      envios.delete(id);
      if (agora().getTime() >= autorizacao.expira) return new Response(null, { status: 403 });
      if (objetos.has(autorizacao.chave)) return new Response(null, { status: 412 });
      if (!pedido.body) return new Response(null, { status: 400 });
      const leitor = pedido.body.getReader();
      const partes: Uint8Array[] = [];
      let tamanho = 0;
      try {
        while (true) {
          const parte = await leitor.read();
          if (parte.done) break;
          tamanho += parte.value.byteLength;
          if (tamanho > autorizacao.tamanho) {
            await leitor.cancel();
            return new Response(null, { status: 400 });
          }
          partes.push(parte.value);
        }
      } finally {
        leitor.releaseLock();
      }
      if (tamanho !== autorizacao.tamanho) return new Response(null, { status: 400 });
      if (objetos.has(autorizacao.chave)) return new Response(null, { status: 412 });
      const bytes = new Uint8Array(tamanho);
      let posicao = 0;
      for (const parte of partes) {
        bytes.set(parte, posicao);
        posicao += parte.byteLength;
      }
      objetos.set(autorizacao.chave, bytes);
      return new Response(null, { status: 200 });
    },
    async ler(chave: string): Promise<ReadableStream<Uint8Array> | null> {
      const bytes = objetos.get(chave);
      if (!bytes) return null;
      return new ReadableStream({
        start(controle) {
          controle.enqueue(bytes.slice());
          controle.close();
        },
      });
    },
  };
  return memoria;
}
