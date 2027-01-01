import { FalhaDeDados } from "@app/cliente/dados";
import { type CanalDaPonte, canalDoApp, recusaDoPedido } from "@app/cliente/mac";
import type { LinhaDoArmazem, PortaDoArmazem } from "@app/sync/armazem";

interface Page {
  revisao: string;
  linhas: LinhaDoArmazem[];
  proxima: string | null;
}

interface Reply<T> {
  contract: string;
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

export type LocalIssue = "chave_perdida" | "versao_mais_nova" | "banco_ilegivel";

// A ponte comum continua disponível para gravações e versões sem o transporte em texto.
function localChannel(): CanalDaPonte {
  const { webkit } = globalThis as {
    webkit?: { messageHandlers?: { paginas?: CanalDaPonte } };
  };
  const pages = webkit?.messageHandlers?.paginas;
  const bridge = canalDoApp();
  if (!pages) return bridge;
  return {
    async postMessage(message) {
      if (
        !message ||
        typeof message !== "object" ||
        !("action" in message) ||
        message.action !== "motorLer"
      ) {
        return bridge.postMessage(message);
      }
      const reply = await pages.postMessage(message);
      return typeof reply === "string" ? JSON.parse(reply) : reply;
    },
  };
}

/** Porta do executor local. Não mantém uma cópia em memória depois de uma falha de escrita. */
export function localStore(
  channel: CanalDaPonte = localChannel(),
  onIssue?: (issue: LocalIssue) => void,
): PortaDoArmazem {
  async function request<T>(action: "motorLer" | "motorGravar", fields: Record<string, unknown>) {
    const message = { contract: "ponte-mac/v1", type: "copia", action, ...fields };
    const refused = recusaDoPedido(message);
    if (refused) throw new FalhaDeDados(refused, "Não foi possível preparar o pedido.");
    const reply = (await channel.postMessage(message).catch(() => null)) as Reply<T> | null;
    if (reply?.contract === message.contract) {
      if (reply.ok && reply.data !== undefined) return reply.data;
      if (reply.error) {
        const { code, message } = reply.error;
        // Antes de o executor converter a falha de abertura em uma falha genérica de disco.
        if (code === "chave_perdida" || code === "versao_mais_nova" || code === "banco_ilegivel")
          onIssue?.(code);
        throw new FalhaDeDados(code, message);
      }
    }
    throw new FalhaDeDados("sem_resposta", "O Mac não confirmou a operação. Leia de novo.");
  }

  return {
    async carregar() {
      performance.mark("t-start");
      const rows: LinhaDoArmazem[] = [];
      let after: string | null = null;
      let revision: string | null = null;
      do {
        const page: Page = await request<Page>("motorLer", { depois: after, revisao: revision });
        if (revision !== null && revision !== page.revisao) {
          throw new FalhaDeDados("copia_mudou", "Os dados mudaram. Leia de novo.");
        }
        rows.push(...page.linhas);
        revision = page.revisao;
        after = page.proxima;
      } while (after !== null);
      performance.mark("t-loaded");
      return { linhas: rows, revisao: revision };
    },
    async gravar(revisao, mudancas) {
      const result = await request<{ revisao: string }>("motorGravar", { revisao, mudancas });
      return result.revisao;
    },
  };
}
