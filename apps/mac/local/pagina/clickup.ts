/**
 * O ClickUp do app local: os conectores do servidor rodando sobre a porta que o Swift cumpre, e as
 * contas por chave de Conexões (ADR 0153). Sem a porta, não há serviço para conectar.
 */
import type { Instante } from "@app/base/tempo";
import type { PortaDoClickUp, RespostaDaPorta } from "@app/clickup/contrato";
import { montarClickUpNoApp } from "@app/clickup/local";
import {
  criarConectorClickUp,
  lerTarefaClickUp as lerParaAlterar,
  lerPessoasClickUp,
  listarSituacoesClickUp,
} from "@app/conectores/clickup/escrita";
import {
  lerConfiguracaoDaListaClickUp,
  lerPessoasDaTarefaClickUp,
} from "@app/conectores/clickup/publicacao";
import {
  lerContaClickUp,
  lerIdentidadeClickUp,
  lerPaginaClickUp,
  lerTarefaClickUp,
  listarEspacosClickUp,
  listarListasClickUp,
  listarPastasClickUp,
  listarWorkspacesClickUp,
  procurarPaginaClickUp,
} from "@app/conectores/clickup/tarefas";
import {
  APRESENTACAO_DO_CLICKUP,
  FORMATO_DA_CHAVE_DO_CLICKUP,
  montarContasNoMac,
  PERMISSOES_DO_CLICKUP,
  type ProvedorNoMac,
} from "@app/conexoes/local";

export interface ClickUpDoAparelho {
  porta: PortaDoClickUp;
  /** Chama de novo depois do tempo pedido. O teste entrega o dele. */
  agendar?: (milissegundos: number, fazer: () => void) => void;
}

function agendarNaPagina(milissegundos: number, fazer: () => void) {
  const espera: unknown = setTimeout(fazer, milissegundos);
  // Fora da janela, o temporizador não pode segurar o processo aberto.
  (espera as { unref?: () => void }).unref?.();
}

function provedorDoClickUp(porta: PortaDoClickUp): ProvedorNoMac {
  return {
    ...APRESENTACAO_DO_CLICKUP,
    permissoes: PERMISSOES_DO_CLICKUP,
    formato: FORMATO_DA_CHAVE_DO_CLICKUP,
    async conectar(chave) {
      const resposta = await porta
        .conectar(chave)
        .catch((): RespostaDaPorta => ({ situacao: "sem_resposta" }));
      if (resposta.situacao === "sem_internet" || resposta.situacao === "sem_resposta")
        return { situacao: "recusada", codigo: resposta.situacao };
      if (resposta.situacao !== "resposta")
        return { situacao: "recusada", codigo: "servico_indisponivel" };
      const { status, corpo } = resposta;
      // A chave já ficou no aparelho: o que falta é ler, na resposta, de quem ela é.
      const conta = await lerContaClickUp({
        acesso: "-",
        sinal: new AbortController().signal,
        transportar: async () =>
          new Response([204, 205, 304].includes(status) ? null : corpo, { status }),
      }).catch(() => null);
      if (conta?.situacao === "ok")
        return { situacao: "guardada", conta: conta.dados.id, rotulo: conta.dados.rotulo };
      const codigos = {
        revogada: "chave_recusada",
        proibida: "chave_sem_acesso",
        limite: "muitas_tentativas",
      } as const;
      return {
        situacao: "recusada",
        codigo: conta ? codigos[conta.situacao] : "servico_indisponivel",
      };
    },
    desconectar: (conta) => porta.desconectar(conta),
  };
}

export function montarClickUpDoMac({
  aparelho,
  novoId,
  agora,
}: {
  aparelho: ClickUpDoAparelho | undefined;
  novoId: Parameters<typeof montarClickUpNoApp>[0]["novoId"];
  agora: () => Instante;
}) {
  let clickup: ReturnType<typeof montarClickUpNoApp> | undefined;
  const contas = montarContasNoMac({
    provedores: aparelho ? [provedorDoClickUp(aparelho.porta)] : [],
    novoId,
    agora,
    aoDesconectar(escrita, servico, id) {
      if (servico === "clickup") clickup?.desligar(escrita, id);
    },
  });
  if (!aparelho) return { contas, clickup };
  const doClickUp = contas.contasDo("clickup");
  clickup = montarClickUpNoApp({
    porta: aparelho.porta,
    conectores: {
      lerIdentidade: lerIdentidadeClickUp,
      listarWorkspaces: listarWorkspacesClickUp,
      listarEspacos: listarEspacosClickUp,
      listarPastas: listarPastasClickUp,
      listarListas: listarListasClickUp,
      lerPagina: lerPaginaClickUp,
      procurarPagina: procurarPaginaClickUp,
      encontrarTarefa: lerTarefaClickUp,
      lerTarefa: lerParaAlterar,
      lerPessoas: lerPessoasClickUp,
      listarSituacoes: listarSituacoesClickUp,
      lerConfiguracaoDaLista: lerConfiguracaoDaListaClickUp,
      lerPessoasDaTarefa: lerPessoasDaTarefaClickUp,
      criarConector: criarConectorClickUp,
    },
    contas: doClickUp,
    novoId,
    agora,
    agendar: aparelho.agendar ?? agendarNaPagina,
  });
  return { contas, clickup };
}

// Canal separado: a chave colada nunca entra no protocolo do banco ou nos recibos.
export function nativeClickUp(): ClickUpDoAparelho | undefined {
  const bridge = (
    globalThis as {
      webkit?: {
        messageHandlers?: { clickUp?: { postMessage(input: unknown): Promise<RespostaDaPorta> } };
      };
    }
  ).webkit?.messageHandlers?.clickUp;
  if (!bridge) return undefined;
  return {
    porta: {
      conectar: (chave) => bridge.postMessage({ action: "conectar", chave }),
      async desconectar(conta) {
        await bridge.postMessage({ action: "desconectar", conta });
      },
      pedir: (conta, pedido) => bridge.postMessage({ action: "pedir", conta, pedido }),
    },
  };
}
