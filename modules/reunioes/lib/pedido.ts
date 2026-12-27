import { LIMITE_TRANSCRICAO_BYTES, LIMITES_DE_LISTAS } from "../contrato.ts";

export class FalhaDePublicacao extends Error {
  readonly status: number;
  readonly code: string;
  /** Só em `revisao_antiga`: a revisão recebida que a conta tem desta sessão. */
  readonly revisaoAtual: number | undefined;

  constructor(status: number, code: string, revisaoAtual?: number) {
    super(code);
    this.status = status;
    this.code = code;
    this.revisaoAtual = revisaoAtual;
  }
}

type Nivel = Set<string> | { virgulas: number };

/** Limita o trabalho antes de montar a árvore e preserva as chaves que JSON.parse descartaria. */
function conferirEstrutura(texto: string) {
  const niveis: Nivel[] = [];
  const sinais = /[{}[\]",:]/g;
  let chave = "";
  for (let sinal = sinais.exec(texto); sinal !== null; sinal = sinais.exec(texto)) {
    const [caractere] = sinal;
    if (caractere === "{" || caractere === "[") {
      // Objeto principal, lista de falas, fala e lista de marcas.
      if (niveis.length === 4) throw new FalhaDePublicacao(422, "mensagem_invalida");
      niveis.push(caractere === "{" ? new Set() : { virgulas: 0 });
    } else if (caractere === "}" || caractere === "]") {
      niveis.pop();
    } else if (caractere === '"') {
      let fim = sinais.lastIndex;
      while (fim < texto.length && texto[fim] !== '"') {
        fim += texto[fim] === "\\" ? 2 : 1;
      }
      chave = texto.slice(sinal.index, fim + 1);
      sinais.lastIndex = fim + 1;
    } else {
      const nivel = niveis.at(-1);
      if (nivel instanceof Set && caractere === ":") {
        const nome = chave.includes("\\") ? (JSON.parse(chave) as string) : chave.slice(1, -1);
        if (nivel.has(nome)) throw new FalhaDePublicacao(400, "chave_json_duplicada");
        // O objeto da transcrição tem dez campos. Os demais têm menos.
        if (nivel.size === 10) throw new FalhaDePublicacao(422, "campo_desconhecido");
        nivel.add(nome);
      } else if (nivel && !(nivel instanceof Set) && caractere === ",") {
        nivel.virgulas++;
        if (nivel.virgulas >= LIMITES_DE_LISTAS.utterances) {
          throw new FalhaDePublicacao(422, "lista_grande");
        }
      }
    }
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
    const texto = pedacos.join("");
    conferirEstrutura(texto);
    return JSON.parse(texto);
  } catch (erro) {
    // A fonte pode demorar para cancelar. A resposta não depende dela.
    void leitor.cancel().catch(() => {});
    if (erro instanceof FalhaDePublicacao) throw erro;
    throw new FalhaDePublicacao(400, "mensagem_invalida");
  } finally {
    leitor.releaseLock();
  }
}
