/** Comandos, consultas e dados da conta de tarefas. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante, intervaloDoDia } from "@app/base/tempo";
import {
  CANAIS,
  type Comando,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  definirServidor,
  parteDaContaPorId,
} from "@app/servidor/modulo";
import {
  cancelamentoDeTarefa,
  conclusaoDeTarefa,
  edicaoDeTarefa,
  filtroDeTarefas,
  inicioDeTarefa,
  novaTarefa,
  pausaDeTarefa,
  reaberturaDeTarefa,
  restauracaoDeTarefa,
  semEntrada,
  tarefaPedida,
} from "./contrato.ts";
import {
  type AcaoDaTarefa,
  type LinhasDeHoje,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  recusaDaTarefa,
  SITUACOES,
  type Situacao,
  type Tarefa,
  type TarefaDeOrigem,
  type TarefaDoDia,
  transicaoDaTarefa,
} from "./dominio.ts";
import { tarefa, tarefaParaRestaurar } from "./lib/entidade.ts";
import { inventario } from "./lib/inventario.ts";
import { tarefasComPosicao, tarefasDoTitular } from "./lib/leitura.ts";
import { exportarTarefas, moverTarefa } from "./lib/quadro-servidor.ts";
import { tabelas } from "./lib/tabelas.ts";

/** A origem lê com a própria transação, sem receber a transação das tarefas pessoais. */
export interface OrigemDeTarefas {
  id: string;
  nome: string;
  listar(
    contexto: Pick<Contexto, "titular" | "fuso" | "agora" | "temCapacidade">,
    sinal: AbortSignal,
  ): Promise<readonly { tarefa: Tarefa; situacaoOriginal: string }[]>;
}

/** Um erro ou demora de uma origem não impede a leitura das demais. */
export function criarRegistroDeOrigens(origens: readonly OrigemDeTarefas[], esperaMs = 2000) {
  const entradas = [...origens];
  if (new Set(entradas.map(({ id }) => id)).size !== entradas.length)
    throw new Error("Origem de tarefas repetida.");
  if (!Number.isFinite(esperaMs) || esperaMs <= 0) throw new Error("Espera inválida.");
  return {
    async listar(
      contexto: Contexto,
    ): Promise<{ tarefas: TarefaDeOrigem[]; indisponiveis: string[] }> {
      const { titular, fuso, agora, temCapacidade } = contexto;
      const resultados = await Promise.all(
        entradas.map(async (origem) => {
          const controle = new AbortController();
          let prazo: ReturnType<typeof setTimeout> | undefined;
          try {
            const limite = new Promise<never>((_, recusar) => {
              prazo = setTimeout(() => {
                controle.abort();
                recusar(new Error("Prazo da origem."));
              }, esperaMs);
            });
            const itens = await Promise.race([
              origem.listar(
                { titular, fuso, agora, ...(temCapacidade && { temCapacidade }) },
                controle.signal,
              ),
              limite,
            ]);
            return {
              id: origem.id,
              tarefas: itens.map(({ tarefa, situacaoOriginal }) => ({
                tarefa,
                origem: { id: origem.id, nome: origem.nome, situacaoOriginal },
              })),
              falhou: false,
            };
          } catch {
            return { id: origem.id, tarefas: [], falhou: true };
          } finally {
            if (prazo) clearTimeout(prazo);
          }
        }),
      );
      return {
        tarefas: resultados.flatMap(({ tarefas }) => tarefas),
        indisponiveis: resultados.filter(({ falhou }) => falhou).map(({ id }) => id),
      };
    },
  };
}

const ESCREVER = "tarefas.escrever";
const LER = "tarefas.ler";

const criarTarefa: Comando = {
  operacao: "criar",
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: novaTarefa,
  regra: recusaDaTarefa,
};

const editarTarefa: Comando = {
  operacao: "editar",
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: edicaoDeTarefa,
  regra: recusaDaTarefa,
};

function mudancaDeSituacao(
  acao: AcaoDaTarefa,
  destino: Situacao,
  campos: NonNullable<Comando["campos"]>,
): ComandoComImpedimento {
  return {
    operacao: "editar",
    entidade: tarefa,
    capacidade: ESCREVER,
    campos,
    async impedimento(contexto, id) {
      const atual = await tarefa.ler(contexto, id);
      const situacao = atual?.campos.status as Situacao | undefined;
      if (!situacao || situacao === destino || transicaoDaTarefa(situacao, acao) === destino)
        return null;
      return {
        code: "situacao_invalida",
        message: "Essa mudança de situação não está disponível.",
      };
    },
  };
}
const iniciarTarefa = mudancaDeSituacao("iniciar", "in_progress", inicioDeTarefa);
const pausarTarefa = mudancaDeSituacao("pausar", "paused", pausaDeTarefa);
const cancelarTarefa = mudancaDeSituacao("cancelar", "cancelled", cancelamentoDeTarefa);
const concluirTarefa = mudancaDeSituacao("concluir", "done", conclusaoDeTarefa);
const reabrirTarefa = mudancaDeSituacao("reabrir", "open", reaberturaDeTarefa);
const restaurarTarefa: Comando = {
  operacao: "editar",
  entidade: tarefaParaRestaurar,
  capacidade: ESCREVER,
  campos: restauracaoDeTarefa,
};

const excluirTarefa: Comando = { operacao: "excluir", entidade: tarefa, capacidade: ESCREVER };

const listaDeTarefas: Consulta<{ status?: string | undefined }, Tarefa[]> = {
  capacidade: LER,
  entrada: filtroDeTarefas,
  carregar: async (contexto, { status }) => {
    let consulta = tarefasComPosicao(contexto, status === "deleted" ? "excluidas" : "visiveis");
    if (status && status !== "deleted")
      consulta = consulta.where("status", "=", status as Situacao);
    const linhas = await consulta.select("completed_at").execute();
    return linhas.map(({ position, ...linha }) => ({
      ...linha,
      ...(position && { position }),
      completed_at: linha.completed_at && instante(new Date(linha.completed_at).toISOString()),
    })) as Tarefa[];
  },
  montar: montarListaDeTarefas,
};

const tarefasDeHoje: Consulta<object, LinhasDeHoje> = {
  capacidade: LER,
  entrada: semEntrada,
  async carregar(contexto) {
    const hoje = diaCivilDe(contexto.agora, contexto.fuso);
    const { inicio } = intervaloDoDia(hoje, contexto.fuso);
    const linhas = await tarefasDoTitular(contexto)
      .select("completed_at")
      .where("status", "!=", "cancelled")
      .where((e) =>
        e.or([
          e("due_on", "=", hoje),
          e.and([
            e("due_on", "<", hoje),
            e.or([e("status", "!=", "done"), e("completed_at", ">=", inicio)]),
          ]),
        ]),
      )
      .execute();
    const tarefas = linhas.map((linha) => ({
      ...linha,
      completed_at: linha.completed_at && instante(new Date(linha.completed_at).toISOString()),
    })) as TarefaDoDia[];
    return { hoje, fuso: contexto.fuso, tarefas };
  },
  montar: montarTarefasDeHoje,
};

const detalheDaTarefa: Consulta<{ id: string }, Tarefa | undefined> = {
  capacidade: LER,
  entrada: tarefaPedida,
  async carregar(contexto, { id }) {
    const linha = await tarefasDoTitular(contexto)
      .select("completed_at")
      .where("id", "=", id as Id)
      .executeTakeFirst();
    if (!linha) return;
    const { completed_at, ...campos } = linha;
    return {
      ...campos,
      ...(completed_at && { completed_at: instante(new Date(completed_at).toISOString()) }),
    } as Tarefa;
  },
  montar: (linha) => linha ?? null,
};

const PRAZO_DAS_EXCLUIDAS = 30;

const projetarTarefasNaCopia = (contexto: Contexto) =>
  tarefasDoTitular(contexto, "todas").select([
    "completed_at",
    "created_at",
    "changed_at",
    "changed_channel",
    "deleted_at",
  ]);

const tarefasNaCopia = parteDaContaPorId(
  "tarefas",
  (contexto) => {
    const corte = new Date(
      Date.parse(contexto.agora) - PRAZO_DAS_EXCLUIDAS * 24 * 60 * 60 * 1000,
    ).toISOString();
    return projetarTarefasNaCopia(contexto).where((e) =>
      e.or([e("deleted_at", "is", null), e("deleted_at", ">", corte)]),
    );
  },
  "id",
  {
    data: "created_at",
    leitura: {
      titulo: "Tarefas",
      arquivo: "tarefas",
      campos: {
        title: { rotulo: "Título" },
        description: { rotulo: "Descrição" },
        status: {
          rotulo: "Situação",
          codigos: SITUACOES,
          valores: {
            open: "Em aberto",
            in_progress: "Em andamento",
            paused: "Pausada",
            cancelled: "Cancelada",
            done: "Concluída",
          },
        },
        due_on: { rotulo: "Dia do prazo", formato: "dia" },
        due_time: { rotulo: "Hora do prazo" },
        created_at: { rotulo: "Criada em", formato: "instante" },
        changed_at: { rotulo: "Alterada em", formato: "instante" },
        changed_channel: {
          rotulo: "Canal da alteração",
          codigos: CANAIS,
          valores: {
            web: "Navegador",
            mac: "App do Mac",
            timbro: "Timbro",
            assistente: "Assistente",
            agente: "Agente",
            trabalho: "Trabalho em segundo plano",
          },
        },
        completed_at: { rotulo: "Concluída em", formato: "instante" },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
      },
    },
  },
);

/** Títulos de tarefas visíveis do titular. A ordem de entrada define quais entram no teto. */
export async function lerTitulosDeTarefas(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlyMap<Id, string>> {
  const unicos = new Set<Id>();
  for (const id of ids) {
    unicos.add(id);
    if (unicos.size === 500) break;
  }
  if (!unicos.size) return new Map();
  const linhas = await tarefasDoTitular(contexto)
    .clearSelect()
    .select(["id", "title"])
    .where("id", "in", [...unicos])
    .execute();
  return new Map(linhas.map(({ id, title }) => [id as Id, title]));
}

const tarefasBase = definirServidor({
  id: "tarefas",
  inventario,
  rotulosDeCapacidade: { [LER]: "Ler tarefas", [ESCREVER]: "Criar e alterar tarefas" },
  comandos: {
    criarTarefa,
    editarTarefa,
    iniciarTarefa,
    pausarTarefa,
    cancelarTarefa,
    concluirTarefa,
    reabrirTarefa,
    excluirTarefa,
    restaurarTarefa,
    moverTarefa,
  },
  consultas: { listaDeTarefas, detalheDaTarefa, tarefasDeHoje },
  excluidos: {
    prazoEmDias: PRAZO_DAS_EXCLUIDAS,
    async apagarAnteriores(contexto, limite) {
      const banco = tabelas(contexto);
      const antigas = banco
        .selectFrom("tasks")
        .select("id")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", limite);
      await banco
        .deleteFrom("task_positions")
        .where("owner_id", "=", contexto.titular)
        .where("task_id", "in", antigas)
        .execute();
      await banco
        .deleteFrom("tasks")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", limite)
        .execute();
    },
  },
  dadosDaConta: {
    partesAdicionais: [tarefasNaCopia],
    leitura: {
      posicoes: {
        titulo: "Ordem do Quadro",
        arquivo: "ordem-do-quadro",
        campos: {
          task_id: { rotulo: "Tarefa" },
          order: { rotulo: "Posição na coluna" },
        },
      },
    },
    async exportar(contexto) {
      const { posicoes = [] } = await exportarTarefas(contexto);
      return { posicoes };
    },
    async excluir(contexto) {
      const banco = tabelas(contexto);
      await banco.deleteFrom("task_positions").where("owner_id", "=", contexto.titular).execute();
      await banco.deleteFrom("tasks").where("owner_id", "=", contexto.titular).execute();
    },
  },
});

export function criarTarefasNoServidor(origens: readonly OrigemDeTarefas[] = []) {
  const registro = criarRegistroDeOrigens(origens);
  const listaComOrigens: typeof listaDeTarefas = {
    ...listaDeTarefas,
    montar(linhas) {
      const resultado = montarListaDeTarefas(linhas);
      return origens.length
        ? { ...resultado, sources: origens.map(({ id, nome }) => ({ id, name: nome })) }
        : resultado;
    },
    async carregar(contexto, filtro) {
      const proprias = await listaDeTarefas.carregar(contexto, filtro);
      if (!origens.length || filtro.status === "deleted" || filtro.status === "cancelled")
        return proprias;
      const externas = await registro.listar(contexto);
      const ids = new Set(proprias.map(({ id }) => id));
      return [
        ...proprias,
        ...externas.tarefas
          .filter(({ tarefa }) => {
            if (ids.has(tarefa.id) || (filtro.status && tarefa.status !== filtro.status))
              return false;
            ids.add(tarefa.id);
            return true;
          })
          .map(({ tarefa, origem }) => ({
            ...tarefa,
            source: { id: origem.id, name: origem.nome, original_status: origem.situacaoOriginal },
          })),
      ];
    },
  };
  const hojeComOrigens: typeof tarefasDeHoje = {
    ...tarefasDeHoje,
    async carregar(contexto, entrada) {
      const proprias = await tarefasDeHoje.carregar(contexto, entrada);
      if (!origens.length) return proprias;
      const externas = await registro.listar(contexto);
      const ids = new Set(proprias.tarefas.map(({ id }) => id));
      const unicas = externas.tarefas.filter(({ tarefa }) => {
        if (ids.has(tarefa.id)) return false;
        ids.add(tarefa.id);
        return true;
      });
      return {
        ...proprias,
        tarefas: [
          ...proprias.tarefas,
          ...unicas.map(({ tarefa, origem }) => ({
            ...tarefa,
            completed_at: tarefa.completed_at ?? null,
            source: { id: origem.id, name: origem.nome, original_status: origem.situacaoOriginal },
          })),
        ],
      };
    },
  };
  return {
    ...tarefasBase,
    consultas: { listaDeTarefas: listaComOrigens, detalheDaTarefa, tarefasDeHoje: hojeComOrigens },
  };
}

export const tarefasNoServidor = tarefasBase;
