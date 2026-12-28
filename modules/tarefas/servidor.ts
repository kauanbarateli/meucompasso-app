/** Comandos, consultas e dados da conta de tarefas. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, type Instante, instante, intervaloDoDia } from "@app/base/tempo";
import { descreverFalha } from "@app/servidor/api";
import {
  CANAIS,
  type Comando,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  definirServidor,
  type FonteDeBusca,
  type FonteDePergunta,
  parteDaContaPorId,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  cancelamentoDeTarefa,
  conclusaoDeTarefa,
  edicaoDeTarefa,
  filtroDeTarefas,
  filtroDeTarefasDoAgente,
  inicioDeTarefa,
  novaTarefa,
  pausaDeTarefa,
  reaberturaDeTarefa,
  restauracaoComEdicao,
  restauracaoDeTarefa,
  semEntrada,
  tarefaPedida,
} from "./contrato.ts";
import {
  type AcaoDaTarefa,
  type LinhasDeHoje,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  recusaDaTarefa,
  SITUACOES,
  type Situacao,
  type Tarefa,
  type TarefaDeOrigem,
  type TarefaDoDia,
  transicaoDaTarefa,
} from "./dominio.ts";
import { criarTarefaProposta } from "./lib/acoes-propostas.ts";
import { tarefa, tarefaParaRestaurar } from "./lib/entidade.ts";
import { inventario } from "./lib/inventario.ts";
import { tarefasComPosicao, tarefasDoTitular } from "./lib/leitura.ts";
import { criarComandoMoverTarefa, exportarTarefas, moverTarefa } from "./lib/quadro-servidor.ts";
import { tabelas } from "./lib/tabelas.ts";

/** Tarefas de fora do módulo. Cada origem lê na própria transação, salvo `naTransacao`. */
export interface OrigemDeTarefas {
  id: string;
  nome: string;
  comandoDeOrdem?: string;
  gravarPosicoes?(
    contexto: Contexto,
    posicoes: readonly { id: Id; position: string }[],
  ): Promise<void>;
  /**
   * A origem que só lê o banco do próprio serviço usa a transação do pedido (`banco`), sem pagar
   * a abertura de outra em cada pintura. O registro não lhe dá prazo, porque desistir deixaria a
   * consulta na mesma conexão: ela se limita com um ponto de volta e um prazo do banco.
   */
  naTransacao?: boolean;
  listar(
    contexto: Pick<Contexto, "titular" | "fuso" | "agora" | "temCapacidade" | "doAplicativo"> &
      Partial<Pick<Contexto, "banco">>,
    sinal: AbortSignal,
  ): Promise<
    readonly {
      tarefa: Tarefa;
      situacaoOriginal: string;
      detalhe?: { space: string; list: string; url: string | null; pending?: boolean };
    }[]
  >;
}

/**
 * Um erro ou demora de uma origem não impede a leitura das demais. A exceção é o erro do banco na
 * origem que usa a transação do pedido: ele a deixa abortada, e só quem abriu o ponto de volta
 * pode desfazê-la.
 */
export function criarRegistroDeOrigens(origens: readonly OrigemDeTarefas[], esperaMs = 2000) {
  const entradas = [...origens];
  if (new Set(entradas.map(({ id }) => id)).size !== entradas.length)
    throw new Error("Origem de tarefas repetida.");
  if (!Number.isFinite(esperaMs) || esperaMs <= 0) throw new Error("Espera inválida.");
  return {
    async listar(
      contexto: Contexto,
    ): Promise<{ tarefas: TarefaDeOrigem[]; indisponiveis: string[] }> {
      const { banco, titular, fuso, agora, temCapacidade, doAplicativo } = contexto;
      // As origens da mesma transação vão uma de cada vez: o ponto de volta de uma não pode
      // ter a consulta de outra no meio.
      let fila: Promise<unknown> = Promise.resolve();
      const ler = async (origem: OrigemDeTarefas) => {
        const controle = new AbortController();
        let prazo: ReturnType<typeof setTimeout> | undefined;
        try {
          const limite = new Promise<never>((_, recusar) => {
            // Na transação do pedido não se desiste: a consulta seguiria na mesma conexão.
            if (origem.naTransacao) return;
            prazo = setTimeout(() => {
              controle.abort();
              recusar(new Error("Prazo da origem."));
            }, esperaMs);
          });
          const itens = await Promise.race([
            origem.listar(
              {
                titular,
                fuso,
                agora,
                ...(temCapacidade && { temCapacidade }),
                ...(doAplicativo && { doAplicativo }),
                ...(origem.naTransacao && { banco }),
              },
              controle.signal,
            ),
            limite,
          ]);
          return {
            id: origem.id,
            tarefas: itens.map(({ tarefa, situacaoOriginal, detalhe }) => ({
              tarefa,
              origem: {
                id: origem.id,
                nome: origem.nome,
                situacaoOriginal,
                ...(origem.comandoDeOrdem && { comandoDeOrdem: origem.comandoDeOrdem }),
                ...(detalhe && { detalhe }),
              },
            })),
            falhou: false,
          };
        } catch (erro) {
          // Engolido aqui, o lote releria nada: todas as consultas depois desta cairiam.
          if (origem.naTransacao && descreverFalha(erro).tipo === "DatabaseError") throw erro;
          return { id: origem.id, tarefas: [], falhou: true };
        } finally {
          if (prazo) clearTimeout(prazo);
        }
      };
      const resultados = await Promise.all(
        entradas.map((origem) => {
          if (!origem.naTransacao) return ler(origem);
          const daVez = fila.then(() => ler(origem));
          fila = daVez.catch(() => {});
          return daVez;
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
  acaoUtil: true,
  entidade: tarefa,
  capacidade: ESCREVER,
  campos: novaTarefa,
  regra: recusaDaTarefa,
};

const editarTarefa: Comando = {
  operacao: "editar",
  acaoUtil: true,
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
const concluirTarefa = {
  ...mudancaDeSituacao("concluir", "done", conclusaoDeTarefa),
  acaoUtil: true as const,
};
const reabrirTarefa = {
  ...mudancaDeSituacao("reabrir", "open", reaberturaDeTarefa),
  acaoUtil: true as const,
};
const restaurarTarefa: Comando = {
  operacao: "editar",
  entidade: tarefaParaRestaurar,
  capacidade: ESCREVER,
  campos: restauracaoDeTarefa,
};

const restaurarTarefaEditada: ComandoComImpedimento = {
  operacao: "editar",
  entidade: tarefaParaRestaurar,
  soNoAplicativo: true,
  capacidadeDoAplicativo: ESCREVER,
  podeSerJunto: true,
  semJuncao: true,
  campos: restauracaoComEdicao,
  async impedimento(contexto, id) {
    const atual = await tarefaParaRestaurar.ler(contexto, id);
    return atual?.campos.deleted === true
      ? null
      : { code: "versao_antiga", message: "A tarefa mudou. Confira novamente." };
  },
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

const tarefasDoSeuDia: Consulta<
  object,
  { agora: Contexto["agora"]; fuso: Contexto["fuso"]; tarefas: TarefaDoDia[] }
> = {
  capacidade: LER,
  entrada: semEntrada,
  async carregar(contexto) {
    const linhas = await tarefasDoTitular(contexto)
      .select("completed_at")
      .where("due_on", "is not", null)
      .where("status", "in", ["open", "in_progress", "paused"])
      .execute();
    return {
      agora: contexto.agora,
      fuso: contexto.fuso,
      tarefas: linhas.map((linha) => ({
        ...linha,
        completed_at: linha.completed_at && instante(new Date(linha.completed_at).toISOString()),
      })) as TarefaDoDia[],
    };
  },
  montar: ({ tarefas, agora, fuso }) => ({
    hoje: diaCivilDe(agora, fuso),
    fuso,
    tarefas: montarTarefasDoSeuDia(tarefas, agora, fuso),
  }),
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
    sql<number | null>`tasks.position`.as("position"),
    sql<string | null>`color`.as("color"),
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
        position: { rotulo: "Posição" },
        color: { rotulo: "Cor" },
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

export interface ResumoDaTarefa {
  id: Id;
  version: number;
  title: string;
  status: Situacao;
  due_on: string | null;
  due_time: string | null;
}

const resumos = (contexto: Contexto) =>
  tarefasDoTitular(contexto)
    .clearSelect()
    .select([
      "id",
      "tasks.version",
      "title",
      "status",
      sql<string | null>`due_on::text`.as("due_on"),
      sql<string | null>`to_char(due_time, 'HH24:MI')`.as("due_time"),
    ]);

/** As tarefas que a limpeza vai apagar de vez com este corte, para quem guarda algo preso a elas. */
export async function lerTarefasVencidas(contexto: Contexto, limite: Instante): Promise<Id[]> {
  const linhas = await tabelas(contexto)
    .selectFrom("tasks")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "<", limite)
    .execute();
  return linhas.map(({ id }) => id as Id);
}

/**
 * Tarefas visíveis do titular, para Projetos: as pedidas ou, sem pedido, até 500 em aberto pela
 * ordem do prazo. A excluída e a de outra conta não vêm.
 */
export async function lerResumosDeTarefas(
  contexto: Contexto,
  ids?: readonly Id[],
): Promise<ResumoDaTarefa[]> {
  if (!ids) {
    const linhas = await resumos(contexto)
      .where("status", "in", ["open", "in_progress", "paused"])
      .orderBy("due_on")
      .orderBy("id")
      .limit(500)
      .execute();
    return linhas as ResumoDaTarefa[];
  }
  const lidas: ResumoDaTarefa[] = [];
  for (let inicio = 0; inicio < ids.length; inicio += 500) {
    const linhas = await resumos(contexto)
      .where("id", "in", ids.slice(inicio, inicio + 500))
      .execute();
    lidas.push(...(linhas as ResumoDaTarefa[]));
  }
  return lidas;
}

/** Identificadores de tarefas abertas do titular, para reservas em Seu dia. */
export async function lerTarefasAbertas(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlySet<Id>> {
  const abertas = new Set<Id>();
  for (let inicio = 0; inicio < ids.length; inicio += 500) {
    const lote = ids.slice(inicio, inicio + 500);
    if (!lote.length) continue;
    const linhas = await tarefasDoTitular(contexto)
      .clearSelect()
      .select("id")
      .where("id", "in", [...lote])
      .where("status", "in", ["open", "in_progress", "paused"])
      .execute();
    for (const linha of linhas) abertas.add(linha.id as Id);
  }
  return abertas;
}

/** O que a busca acha: o título e a descrição das tarefas que não foram excluídas. */
const naBusca: FonteDeBusca = {
  capacidade: LER,
  tipo: "tarefa",
  grupo: "Tarefas",
  ordem: 1,
  destino: { tela: "/tarefas", parametro: "tarefa" },
  async ler(contexto, ids) {
    if (!ids.length) return [];
    const linhas = await tarefasDoTitular(contexto)
      .select("changed_at")
      .where("tasks.id", "in", ids)
      .execute();
    return linhas.map((linha) => ({
      id: linha.id as Id,
      titulo: linha.title,
      texto: linha.description,
      origem: null,
      mudadoEm: instante(new Date(linha.changed_at).toISOString()),
    }));
  },
  async listar(contexto, depois, limite) {
    let consulta = tarefasDoTitular(contexto);
    if (depois) consulta = consulta.where("tasks.id", ">", depois);
    const linhas = await consulta.orderBy("tasks.id").limit(limite).execute();
    return linhas.map((linha) => linha.id as Id);
  },
};

/** A resposta usa exatamente o cálculo e as linhas do bloco de hoje. */
function fonteDasTarefas(consulta: typeof tarefasDeHoje): FonteDePergunta {
  return {
    tipo: "hoje",
    titulo: "Tarefas",
    capacidade: LER,
    async ler(contexto) {
      const hoje = montarTarefasDeHoje(await consulta.carregar(contexto, {}));
      return {
        total: hoje.abertas,
        registros: hoje.tarefas
          .filter((tarefa) => tarefa.status !== "done")
          .map((tarefa) => ({
            id: tarefa.id,
            titulo: tarefa.title,
            destino: `/tarefas?tarefa=${encodeURIComponent(tarefa.id)}`,
            hora: tarefa.due_time ?? null,
            atrasada: tarefa.atrasada,
            ...(tarefa.source && { origem: tarefa.source.name }),
          })),
      };
    },
  };
}

const tarefasBase = definirServidor({
  perguntas: [fonteDasTarefas(tarefasDeHoje)],
  acoes: [criarTarefaProposta],
  busca: { fontes: [naBusca] },
  id: "tarefas",
  desativacao: {
    desativavel: false,
    motivo: "Tarefas sustenta o Painel e não pode ser desativada.",
  },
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
    restaurarTarefaEditada,
    moverTarefa,
  },
  consultas: { listaDeTarefas, detalheDaTarefa, tarefasDeHoje, tarefasDoSeuDia },
  ferramentas: [
    {
      nome: "tarefas_listar",
      descricao:
        "Lista as tarefas da pessoa. Sem status, vêm todas; com status, só as dessa situação.",
      consulta: "listaDeTarefas",
      entrada: filtroDeTarefasDoAgente,
    },
    {
      nome: "tarefas_de_hoje",
      descricao: "As tarefas de hoje e as atrasadas, no fuso da conta.",
      consulta: "tarefasDeHoje",
    },
    {
      nome: "tarefas_abrir",
      descricao: "Uma tarefa, pelo identificador que veio em uma lista.",
      consulta: "detalheDaTarefa",
    },
  ],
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
    async excluirDoTitular(contexto) {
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
      const { indisponiveis } = linhas as Tarefa[] & { indisponiveis?: string[] };
      return origens.length
        ? {
            ...resultado,
            sources: origens.map(({ id, nome }) => ({ id, name: nome })),
            ...(indisponiveis?.length && { indisponiveis }),
          }
        : resultado;
    },
    async carregar(contexto, filtro) {
      const proprias = await listaDeTarefas.carregar(contexto, filtro);
      if (!origens.length || filtro.status === "deleted" || filtro.status === "cancelled")
        return proprias;
      const externas = await registro.listar(contexto);
      const ids = new Set(proprias.map(({ id }) => id));
      const todas = [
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
            source: {
              id: origem.id,
              name: origem.nome,
              original_status: origem.situacaoOriginal,
              ...(origem.comandoDeOrdem && { move_command: origem.comandoDeOrdem }),
              ...origem.detalhe,
            },
          })),
      ];
      return Object.assign(todas, { indisponiveis: externas.indisponiveis });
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
        indisponiveis: externas.indisponiveis,
        tarefas: [
          ...proprias.tarefas,
          ...unicas.map(({ tarefa, origem }) => ({
            ...tarefa,
            completed_at: tarefa.completed_at ?? null,
            source: {
              id: origem.id,
              name: origem.nome,
              original_status: origem.situacaoOriginal,
              ...(origem.comandoDeOrdem && { move_command: origem.comandoDeOrdem }),
              ...origem.detalhe,
            },
          })),
        ],
      };
    },
  };
  const seuDiaComOrigens: typeof tarefasDoSeuDia = {
    ...tarefasDoSeuDia,
    async carregar(contexto, entrada) {
      const proprias = await tarefasDoSeuDia.carregar(contexto, entrada);
      if (!origens.length) return proprias;
      const externas = await registro.listar(contexto);
      const ids = new Set(proprias.tarefas.map(({ id }) => id));
      const tarefas = externas.tarefas
        .filter(({ tarefa }) => {
          if (
            ids.has(tarefa.id) ||
            !tarefa.due_on ||
            tarefa.status === "done" ||
            tarefa.status === "cancelled"
          )
            return false;
          ids.add(tarefa.id);
          return true;
        })
        .map(({ tarefa, origem }) => ({
          ...tarefa,
          completed_at: tarefa.completed_at ?? null,
          source: {
            id: origem.id,
            name: origem.nome,
            original_status: origem.situacaoOriginal,
            ...(origem.comandoDeOrdem && { move_command: origem.comandoDeOrdem }),
            ...origem.detalhe,
          },
        }));
      return { ...proprias, tarefas: [...proprias.tarefas, ...tarefas] };
    },
  };
  return {
    ...tarefasBase,
    perguntas: [fonteDasTarefas(hojeComOrigens)],
    comandos: {
      ...tarefasBase.comandos,
      moverTarefa: origens.length
        ? criarComandoMoverTarefa({
            async ler(contexto) {
              const resultado = await registro.listar(contexto);
              return {
                tarefas: resultado.tarefas.map(({ tarefa }) => tarefa),
                indisponiveis: resultado.indisponiveis.length > 0,
              };
            },
            async gravar(contexto, posicoes) {
              const atuais = (await registro.listar(contexto)).tarefas;
              const gravados = new Set<Id>();
              for (const origem of origens) {
                const ids = new Set(
                  atuais
                    .filter((item) => item.origem.id === origem.id)
                    .map((item) => item.tarefa.id),
                );
                const selecionadas = posicoes.filter((item) => ids.has(item.id));
                if (!selecionadas.length) continue;
                if (!origem.gravarPosicoes) throw new Error("Origem indisponível para ordenar.");
                await origem.gravarPosicoes(contexto, selecionadas);
                for (const item of selecionadas) gravados.add(item.id);
              }
              if (posicoes.some((item) => !gravados.has(item.id)))
                throw new Error("Origem indisponível para ordenar.");
            },
          })
        : moverTarefa,
    },
    consultas: {
      ...tarefasBase.consultas,
      listaDeTarefas: listaComOrigens,
      detalheDaTarefa,
      tarefasDeHoje: hojeComOrigens,
      tarefasDoSeuDia: seuDiaComOrigens,
    },
  };
}

export const tarefasNoServidor = tarefasBase;

/** A composição usa a mesma ordenação das tarefas próprias ao posicionar outra origem. */
export { planejarOrdemNoQuadro } from "./dominio.ts";
export {
  criarTarefaDeRegra,
  retirarTarefaDeRegra,
  type SeguidoresDeTarefas,
} from "./lib/de-regra.ts";
export { LIMITE_DA_REDISTRIBUICAO, planejarMovimentoDoQuadro } from "./lib/quadro-servidor.ts";
export async function lerQuadroPessoal(contexto: Contexto) {
  const linhas = await tarefasComPosicao(contexto)
    .clearSelect()
    .select(["tasks.id", "tasks.status", "tasks.version", "task_positions.position"])
    .execute();
  return linhas.map((linha) => ({ ...linha, id: linha.id as Id }));
}
export async function gravarPosicoesDoQuadro(
  contexto: Contexto,
  posicoes: readonly { id: Id; position: string }[],
) {
  if (!posicoes.length) return;
  await tabelas(contexto)
    .insertInto("task_positions")
    .values(
      posicoes.map(({ id, position }) => ({ owner_id: contexto.titular, task_id: id, position })),
    )
    .onConflict((conflito) =>
      conflito.columns(["owner_id", "task_id"]).doUpdateSet((e) => ({
        position: e.ref("excluded.position"),
        version: e("task_positions.version", "+", 1),
      })),
    )
    .execute();
}
