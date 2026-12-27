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

/** O JSON já foi analisado. Aqui só conferimos nomes repetidos que o parse descartaria. */
function temChaveDuplicada(texto: string): boolean {
  const objetos: Set<string>[] = [];
  const sinais = /[{}":]/g;
  let chave = "";
  for (let sinal = sinais.exec(texto); sinal !== null; sinal = sinais.exec(texto)) {
    const [caractere] = sinal;
    if (caractere === "{") {
      objetos.push(new Set());
    } else if (caractere === "}") {
      objetos.pop();
    } else if (caractere === '"') {
      let fim = sinais.lastIndex;
      while (fim < texto.length && texto[fim] !== '"') {
        fim += texto[fim] === "\\" ? 2 : 1;
      }
      chave = texto.slice(sinal.index, fim + 1);
      sinais.lastIndex = fim + 1;
    } else {
      const atual = objetos.at(-1);
      const nome = chave.includes("\\") ? (JSON.parse(chave) as string) : chave.slice(1, -1);
      if (atual?.has(nome)) return true;
      atual?.add(nome);
    }
  }
  return false;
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
    const texto = pedacos.join("");
    const dados: unknown = JSON.parse(texto);
    if (temChaveDuplicada(texto)) throw new FalhaDePublicacao(400, "chave_json_duplicada");
    return dados;
  } catch (erro) {
    // A fonte pode demorar para cancelar. A resposta não depende dela.
    void leitor.cancel().catch(() => {});
    if (erro instanceof FalhaDePublicacao) throw erro;
    throw new FalhaDePublicacao(400, "mensagem_invalida");
  } finally {
    leitor.releaseLock();
  }
}
