import { LIMITE_TRANSCRICAO_BYTES } from "../contrato.ts";

export class FalhaDePublicacao extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export async function lerPedido(
  pedido: Request,
  contar: (bytes: number) => void,
): Promise<unknown> {
  const tipo = pedido.headers.get("content-type");
  if (tipo?.split(";")[0]?.trim().toLowerCase() !== "application/json" || !pedido.body) {
    throw new FalhaDePublicacao(400, "mensagem_invalida");
  }
  const leitor = pedido.body.getReader();
  const decodificador = new TextDecoder("utf-8", { fatal: true });
  const pedacos: string[] = [];
  let total = 0;
  try {
    const declarado = pedido.headers.get("content-length");
    if (
      declarado !== null &&
      /^\d+$/.test(declarado) &&
      Number(declarado) > LIMITE_TRANSCRICAO_BYTES
    ) {
      throw new FalhaDePublicacao(413, "tamanho_excedido");
    }
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.byteLength;
      contar(total);
      if (total > LIMITE_TRANSCRICAO_BYTES) {
        throw new FalhaDePublicacao(413, "tamanho_excedido");
      }
      pedacos.push(decodificador.decode(value, { stream: true }));
    }
    pedacos.push(decodificador.decode());
    return JSON.parse(pedacos.join(""));
  } catch (erro) {
    // A fonte pode demorar para cancelar. A resposta não depende dela.
    void leitor.cancel().catch(() => {});
    if (erro instanceof FalhaDePublicacao) throw erro;
    throw new FalhaDePublicacao(400, "mensagem_invalida");
  } finally {
    leitor.releaseLock();
  }
}
