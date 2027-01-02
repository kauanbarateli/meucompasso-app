/**
 * Os avisos no app sem conta: quem tem prazo, ligado à área de avisos, e a conferência que grava o
 * que mudou. Não há relógio próprio: o macOS agenda a lista, e aqui a conta é feita antes e depois
 * de cada pedido e antes de ler os avisos. Abrir o app, só, não grava: quem liga pede a lista.
 */
import { compromissoProprioNoAparelho, compromissosParaAvisosNoAparelho } from "@app/agenda/local";
import {
  type CompromissosNoAparelho,
  type FonteNoAparelho,
  montarAreaDeAvisos,
} from "@app/avisos/local";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { diaCivil } from "@app/base/tempo";
import { criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { contasParaAvisosNoAparelho } from "@app/financas/local";
import { areaDeTarefas, type OrigemNoApp } from "@app/tarefas/local";

const tarefa = areaDeTarefas.comandos.editarTarefa?.entidade;

const tarefas: FonteNoAparelho = {
  tipo: "tarefa",
  rotulo: "Tarefas",
  ler(leitura, ids, momento) {
    return new Map(
      ids.flatMap((id) => {
        const lida = tarefa?.ler(leitura, id, momento);
        if (!lida) return [];
        const { title, due_on, due_time, status } = lida.campos as {
          title: string;
          due_on: string | null;
          due_time: string | null;
          status: string;
        };
        const item = {
          prazo: due_on ? diaCivil(due_on) : null,
          hora: due_time,
          // Concluída, cancelada ou pausada não avisa.
          ativo: status === "open" || status === "in_progress",
          mudadoEm: lida.alteradoEm,
          titulo: title,
        };
        return [[id, item] as const];
      }),
    );
  },
};

/** A hora do aviso é um campo da própria conta a pagar. */
const contas: FonteNoAparelho = {
  tipo: "contaapagar",
  rotulo: "Contas a pagar",
  horaNoItem: true,
  vencimento: true,
  ler(leitura, ids) {
    const pedidas = new Set(ids);
    return new Map(
      contasParaAvisosNoAparelho(leitura)
        .contas.filter(({ id }) => pedidas.has(id))
        .map((conta) => [
          conta.id,
          {
            prazo: conta.vencimento,
            hora: conta.horaDoAviso,
            ativo: conta.ativa,
            mudadoEm: conta.mudadaEm,
            titulo: conta.excluida ? null : conta.nome,
            escolha: {
              antecedencia: conta.horaDoAviso ? ("na_hora" as const) : null,
              hora: conta.horaDoAviso,
              definidaEm: conta.mudadaEm,
            },
          },
        ]),
    );
  },
  comAviso: (leitura) =>
    contasParaAvisosNoAparelho(leitura).contas.flatMap(({ id, ativa, horaDoAviso }) =>
      ativa && horaDoAviso ? [id] : [],
    ),
  valoresAVista: (leitura) => contasParaAvisosNoAparelho(leitura).valoresAVista,
};

const compromissos: CompromissosNoAparelho = {
  tipo: "compromisso",
  rotulo: "Compromissos",
  entre: (leitura, desde, ate, momento) =>
    compromissosParaAvisosNoAparelho(leitura, desde, ate, momento).map(
      ({ evento, original, inicio, titulo }) => ({
        chave: JSON.stringify(["agenda", evento, original]),
        inicio,
        titulo,
        proprio: identificador(evento),
      }),
    ),
  eventoProprio: compromissoProprioNoAparelho,
};

export const montarAreaDeAvisosNoApp = (externa?: OrigemNoApp) => {
  const source: FonteNoAparelho = !externa
    ? tarefas
    : {
        ...tarefas,
        ler(leitura, ids, momento) {
          const found = new Map(tarefas.ler(leitura, ids, momento));
          const missing = new Set(ids.filter((id) => !found.has(id)));
          if (missing.size)
            for (const { tarefa: item } of externa.listar(leitura, momento)) {
              if (!missing.has(item.id)) continue;
              found.set(item.id, {
                prazo: item.due_on,
                hora: item.due_time ?? null,
                ativo: item.status === "open" || item.status === "in_progress",
                titulo: item.title,
                mudadoEm: item.completed_at ?? momento.agora,
              });
            }
          return found;
        },
      };
  return montarAreaDeAvisos({ fontes: [source, contas], compromissos });
};

/** As consultas que leem os avisos gravados: esperam a conferência. */
const LEEM_AVISOS = new Set([
  "proximasNotificacoes",
  "centralDeAvisos",
  "avisoDoItem",
  "preferenciasDeAvisos",
  "previaDosAvisos",
]);

interface Ambiente {
  ids: GeradorDeIds;
  relogio: Relogio;
  /** A conta deste Mac. */
  titular: string;
}

export function comAvisos(porta: PortaDeDados, { ids, relogio, titular }: Ambiente): PortaDeDados {
  let andando = Promise.resolve();

  async function gravar() {
    const { pendente } = (await porta.consultar("avisosPendentes")) as { pendente: boolean };
    if (!pendente) return;
    await porta.enviar(
      criarOperacao(
        { command: "conferirAvisos", entity_id: titular, observed_version: null, changes: {} },
        { ids, relogio },
      ),
    );
  }

  /** Um de cada vez. Falhando, o pedido da pessoa segue e a próxima leitura tenta de novo. */
  const conferir = () => {
    andando = andando.then(gravar).catch(() => {});
    return andando;
  };

  return {
    ...porta,
    async consultar(nome, parametros, opcoes) {
      if (LEEM_AVISOS.has(nome)) await conferir();
      return porta.consultar(nome, parametros, opcoes);
    },
    async enviar(operacao) {
      // O que venceu até aqui fica registrado antes de o pedido mudar o item.
      await conferir();
      const recibo = await porta.enviar(operacao);
      if (recibo.result === "applied") void conferir();
      return recibo;
    },
  };
}
