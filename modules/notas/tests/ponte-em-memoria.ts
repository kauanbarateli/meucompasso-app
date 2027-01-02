/** A pasta em memória vista pelas mensagens da ponte (`contracts/ponte-mac/v1/notas.md`). */
import { FalhaDeDados } from "@app/cliente/dados";
import type { pastaEmMemoria } from "./pasta-em-memoria.ts";

const BLOCO = 384 * 1024;

interface Pedido {
  contract: string;
  action: string;
  caminho: string;
  destino: string;
  nome: string;
  novo: string;
  conteudo: string;
  inicio: number;
  soma: string;
}

/** `eventos` faz as vezes da janela, que é quem recebe o aviso de que a pasta mudou. */
export function ponteEmMemoria({ porta }: ReturnType<typeof pastaEmMemoria>, eventos: EventTarget) {
  /** As ações pedidas, na ordem. */
  const acoes: string[] = [];

  async function fazer(pedido: Pedido): Promise<unknown> {
    const { action, caminho, destino, nome, novo, conteudo, inicio, soma } = pedido;
    if (action === "situacao") return porta.situacao();
    if (action === "listar") return { arquivos: await porta.listar(), proxima: null };
    if (action === "pastas") return { pastas: await porta.pastas(), proxima: null };
    if (action === "gravar") {
      return porta.gravar(caminho, Buffer.from(conteudo, "base64").toString("utf8"), soma);
    }
    if (action === "ler") {
      const lido = await porta.ler(caminho);
      const bloco = Buffer.from(lido.texto, "utf8").subarray(inicio, inicio + BLOCO);
      return { soma: lido.soma, bytes: lido.bytes, conteudo: bloco.toString("base64") };
    }
    if (action === "mover") await porta.mover(caminho, destino, soma);
    else if (action === "apagar") await porta.apagar(caminho, soma);
    else if (action === "criarPasta") await porta.criarPasta(nome);
    else if (action === "renomearPasta") await porta.renomearPasta(nome, novo);
    else if (action === "removerPasta") await porta.removerPasta(nome);
    else if (action === "observar") {
      porta.observar(() => eventos.dispatchEvent(new Event("casca:notasAlteradas")));
    } else throw new Error(`ação que a ponte não tem: ${action}`);
    return null;
  }

  return {
    acoes,
    canal: {
      async postMessage(mensagem: unknown) {
        const pedido = mensagem as Pedido;
        const { contract } = pedido;
        acoes.push(pedido.action);
        try {
          return { contract, ok: true, data: await fazer(pedido) };
        } catch (erro) {
          if (!(erro instanceof FalhaDeDados)) throw erro;
          return { contract, ok: false, error: { code: erro.codigo, message: erro.message } };
        }
      },
    },
  };
}
