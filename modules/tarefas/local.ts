/**
 * Tarefas no aparelho. As consultas sobre a cópia do titular têm a mesma montagem do servidor, e
 * `areaDeTarefas` grava sem serviço, com o contrato e as regras da área.
 */
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, type Fuso, type Instante, instante } from "@app/base/tempo";
import type {
  AreaLocal,
  CamposDaArea,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  LeituraDaArea,
  Momento,
  Validador,
} from "@app/sync/area";
import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import {
  cancelamentoDeTarefa,
  conclusaoDeTarefa,
  edicaoDeTarefa,
  filtroDeTarefas,
  inicioDeTarefa,
  movimentoDaTarefa,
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
  ajusteDaHora,
  colunaDoQuadro,
  conclusaoDaTarefa,
  conflitoDoMovimento,
  limiteDasExcluidas,
  montarListaDeTarefas,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  type PedidoDeMovimento,
  planejarMovimentoDoQuadro,
  planejarOrdemNoQuadro,
  RECUSA_DO_MOVIMENTO,
  recusaDaRedistribuicao,
  recusaDaRestauracaoEditada,
  recusaDaSituacao,
  recusaDaTarefa,
  SITUACOES,
  type Situacao,
  situacaoAposMovimento,
  type TarefaDoDia,
} from "./dominio.ts";

/** O que a Agenda precisa saber de uma tarefa para pôr a reserva na semana. */
export { SITUACOES_ABERTAS, type Situacao } from "./dominio.ts";

/** Leitura já aberta na cópia do titular. O armazém entrega as linhas decifradas. */
export interface LeituraLocalDeTarefas {
  listar(): Promise<readonly TarefaDoDia[]>;
  procurar(id: Id): Promise<TarefaDoDia | null>;
}

export class TarefasExcluidasPrecisamDeInternet extends Error {
  constructor() {
    super("As tarefas excluídas precisam de internet.");
    this.name = "TarefasExcluidasPrecisamDeInternet";
  }
}

function linhaDaConsulta({
  id,
  version,
  title,
  description,
  due_on,
  due_time,
  status,
  completed_at,
  source,
}: TarefaDoDia): TarefaDoDia {
  return {
    id,
    version,
    title,
    description,
    due_on,
    due_time: due_time ?? null,
    status,
    completed_at,
    ...(source && { source }),
  };
}

export async function listaDeTarefas(
  leitura: LeituraLocalDeTarefas,
  filtro: ReturnType<typeof filtroDeTarefas.parse> = {},
) {
  const { status } = filtroDeTarefas.parse(filtro);
  // A exclusão chega como remoção da cópia, então só o serviço tem a lista de excluídas.
  if (status === "deleted") throw new TarefasExcluidasPrecisamDeInternet();
  const tarefas = (await leitura.listar()).filter(
    (tarefa) => !tarefa.deleted_at && (status === undefined || tarefa.status === status),
  );
  return montarListaDeTarefas(
    tarefas.map((tarefa) => ({
      ...linhaDaConsulta(tarefa),
      ...(tarefa.position ? { position: tarefa.position } : {}),
    })),
  );
}

/** `paradas` são as tarefas com mudança parada neste Mac. */
export async function tarefasDeHoje(
  leitura: LeituraLocalDeTarefas,
  { agora, fuso, paradas }: { agora: Instante; fuso: Fuso; paradas?: Set<string> },
) {
  const tarefas = (await leitura.listar())
    .filter((tarefa) => !tarefa.deleted_at)
    .map(linhaDaConsulta);
  const hoje = diaCivilDe(agora, fuso);
  const bloco = montarTarefasDeHoje({ hoje, fuso, tarefas });
  // A conclusão parada não vale no serviço, onde a tarefa segue atrasada: ela não sai do bloco.
  const presas = tarefas.filter(
    ({ id, status, due_on }) =>
      paradas?.has(id) &&
      status === "done" &&
      due_on &&
      due_on < hoje &&
      !bloco.tarefas.some((tarefa) => tarefa.id === id),
  );
  if (!presas.length) return bloco;
  return {
    ...bloco,
    tarefas: montarListaDeTarefas([
      ...presas.map((tarefa) => ({ ...tarefa, atrasada: false })),
      ...bloco.tarefas,
    ]).tarefas,
    concluidas: bloco.concluidas + presas.length,
  };
}

export async function detalheDaTarefa(leitura: LeituraLocalDeTarefas, { id }: { id: Id }) {
  const tarefa = await leitura.procurar(id);
  if (!tarefa || tarefa.deleted_at) return null;
  const { completed_at, ...campos } = linhaDaConsulta(tarefa);
  return { ...campos, ...(completed_at && { completed_at }) };
}

/** Operações da fila local; editar preserva correções de um envio sem resposta. */
export const catalogoLocalDeTarefas: Catalogo = {
  criarTarefa: { type: "tarefa", acao: "criar", campos: ["title", "description", "due_on"] },
  editarTarefa: {
    type: "tarefa",
    acao: "editar",
    acompanha: { due_time: ["due_on"] },
    limpaAoNulo: { due_on: ["due_time"] },
  },
  iniciarTarefa: { type: "tarefa", acao: "editar" },
  pausarTarefa: { type: "tarefa", acao: "editar" },
  cancelarTarefa: { type: "tarefa", acao: "editar" },
  excluirTarefa: { type: "tarefa", acao: "excluir" },
  moverTarefa: {
    type: "tarefa",
    acao: "editar",
    camposAfetados: ["status"],
    camposEfemeros: ["board_move"],
    aoRefazer: {
      campo: "board_move",
      ajustar(campos, alteracoes) {
        const pedido = movimentoDaTarefa.safeParse({ board_move: alteracoes.board_move?.next });
        const status = campos.status;
        if (
          !pedido.success ||
          (status !== "open" &&
            status !== "in_progress" &&
            status !== "paused" &&
            status !== "done")
        )
          return alteracoes;
        const origem = colunaDoQuadro(status);
        if (!origem) return alteracoes;
        return {
          ...alteracoes,
          board_move: { seen: null, next: { ...pedido.data.board_move, source_column: origem } },
        };
      },
    },
    projetarEfeitos(campos, alteracoes) {
      const pedido = movimentoDaTarefa.safeParse({ board_move: alteracoes.board_move?.next });
      const status = campos.status;
      if (
        !pedido.success ||
        (status !== "open" &&
          status !== "in_progress" &&
          status !== "paused" &&
          status !== "done" &&
          status !== "cancelled")
      )
        return campos;
      const proximo = situacaoAposMovimento(status, pedido.data.board_move);
      return proximo ? { ...campos, status: proximo } : campos;
    },
  },
  concluirTarefa: { type: "tarefa", acao: "editar" },
  reabrirTarefa: { type: "tarefa", acao: "editar" },
};

/** A versão interna de uma tarefa recém-gravada é zero até o primeiro recibo. */
export function leituraDasTarefasDoMotor(visao: Visao): LeituraLocalDeTarefas {
  let tarefas = visao.registros.flatMap(({ entity_id, type, version, fields }) => {
    if (type !== "tarefa" || typeof fields.title !== "string") return [];
    const ultima = visao.pendencias.findLast(
      (pendencia) =>
        pendencia.entityId === entity_id &&
        (pendencia.command === "concluirTarefa" || pendencia.command === "reabrirTarefa"),
    );
    const status = fields.status ?? "open";
    if (
      status !== "open" &&
      status !== "done" &&
      status !== "in_progress" &&
      status !== "paused" &&
      status !== "cancelled"
    )
      return [];
    const conclusao =
      status === "done" && ultima?.command === "concluirTarefa"
        ? ultima.criadaEm
        : fields.completed_at;
    const tarefa: TarefaDoDia = {
      id: identificador(entity_id),
      version: Math.max(1, version),
      title: fields.title,
      description: String(fields.description ?? ""),
      due_on: typeof fields.due_on === "string" ? diaCivil(fields.due_on) : null,
      due_time: typeof fields.due_time === "string" ? fields.due_time : null,
      ...(typeof fields.position === "string" ? { position: fields.position } : {}),
      completed_at: status === "done" && typeof conclusao === "string" ? instante(conclusao) : null,
      status,
    };
    return [tarefa];
  });
  // A cópia do motor já sobrepõe situações, mas não conhece as regras do Quadro. Recua as
  // situações pendentes e reaplica ações e movimentos na ordem em que a pessoa os fez.
  const pendentes = visao.pendencias.filter((pendencia) => {
    if (
      pendencia.estado === "rascunho" ||
      !Object.hasOwn(catalogoLocalDeTarefas, pendencia.command)
    )
      return false;
    const registro = visao.registros.find(
      (item) => item.type === "tarefa" && item.entity_id === pendencia.entityId,
    );
    return !(
      pendencia.estado === "recebido" &&
      pendencia.recibo?.version &&
      registro &&
      registro.version >= pendencia.recibo.version
    );
  });
  const situacao = (valor: unknown): Situacao | null =>
    (SITUACOES as readonly unknown[]).includes(valor) ? (valor as Situacao) : null;
  for (const pendencia of [...pendentes].reverse()) {
    const anterior = situacao(pendencia.changes.status?.seen);
    if (anterior)
      tarefas = tarefas.map((tarefa) =>
        tarefa.id === pendencia.entityId ? { ...tarefa, status: anterior } : tarefa,
      );
  }
  for (const pendencia of pendentes) {
    const proxima = situacao(pendencia.changes.status?.next);
    if (proxima) {
      tarefas = tarefas.map((tarefa) =>
        tarefa.id === pendencia.entityId
          ? {
              ...tarefa,
              status: proxima,
              completed_at: proxima === "done" ? instante(pendencia.criadaEm) : null,
            }
          : tarefa,
      );
    }
    if (pendencia.command !== "moverTarefa") continue;
    const pedido = movimentoDaTarefa.safeParse({ board_move: pendencia.changes.board_move?.next });
    const tarefa = tarefas.find((item) => item.id === pendencia.entityId);
    if (!pedido.success || !tarefa) continue;
    const { source_column, column, before_id } = pedido.data.board_move;
    const status = situacaoAposMovimento(tarefa.status, pedido.data.board_move);
    if (!status) continue;
    const destino = source_column === column ? (colunaDoQuadro(tarefa.status) ?? column) : column;
    const plano = new Map(
      planejarOrdemNoQuadro(tarefas, tarefa.id, {
        coluna: destino,
        antesDe: before_id ? identificador(before_id) : null,
      }).map(({ id, position }) => [id, position]),
    );
    tarefas = tarefas.map((item) => {
      const position = plano.get(item.id);
      return {
        ...item,
        ...(position && { position }),
        ...(item.id === tarefa.id
          ? {
              status,
              completed_at:
                status === "done" ? (item.completed_at ?? instante(pendencia.criadaEm)) : null,
            }
          : {}),
      };
    });
  }
  return {
    listar: async () => tarefas,
    procurar: async (id) => tarefas.find((tarefa) => tarefa.id === id) ?? null,
  };
}

export async function tarefasDoSeuDia(
  leitura: LeituraLocalDeTarefas,
  { agora, fuso }: { agora: Instante; fuso: Fuso },
) {
  return {
    hoje: diaCivilDe(agora, fuso),
    fuso,
    tarefas: montarTarefasDoSeuDia(
      (await leitura.listar()).filter((tarefa) => !tarefa.deleted_at).map(linhaDaConsulta),
      agora,
      fuso,
    ),
  };
}

const TIPO = "tarefa";
/** A ordem do Quadro fica à parte: reorganizar uma coluna não regrava o texto das tarefas. */
const TIPO_DA_POSICAO = "posicao-da-tarefa";

interface TarefaGravada {
  title: string;
  description: string;
  due_on: string | null;
  due_time: string | null;
  status: Situacao;
  completed_at: Instante | null;
  deleted_at: Instante | null;
  created_at: Instante;
  changed_at: Instante;
  changed_channel: string;
}

const gravada = (registro: RegistroLocal) => registro.fields as unknown as TarefaGravada;
const visivel = ({ deleted_at }: TarefaGravada) => deleted_at === null;

/** As tarefas que a busca do app olha: as que não estão excluídas. */
export const tarefasParaBusca = (leitura: LeituraDaArea) =>
  leitura.registros(TIPO).flatMap((registro) => {
    const campos = gravada(registro);
    if (!visivel(campos)) return [];
    return [
      {
        id: registro.entity_id,
        titulo: campos.title,
        texto: campos.description,
        origem: null,
        mudadoEm: campos.changed_at,
      },
    ];
  });

function tarefasGravadas(
  leitura: LeituraDaArea,
  quais: (campos: TarefaGravada) => boolean = visivel,
): TarefaDoDia[] {
  const posicoes = new Map(
    leitura.registros(TIPO_DA_POSICAO).map((r) => [r.entity_id, String(r.fields.position)]),
  );
  return leitura.registros(TIPO).flatMap((registro) => {
    const campos = gravada(registro);
    if (!quais(campos)) return [];
    const position = posicoes.get(registro.entity_id);
    return [
      {
        id: registro.entity_id as Id,
        version: registro.version,
        title: campos.title,
        description: campos.description,
        due_on: campos.due_on as TarefaDoDia["due_on"],
        due_time: campos.due_time,
        status: campos.status,
        completed_at: campos.completed_at,
        ...(position && { position }),
      },
    ];
  });
}

const leituraSobre = (linhas: readonly TarefaDoDia[]): LeituraLocalDeTarefas => ({
  listar: async () => linhas,
  procurar: async (id) => linhas.find((tarefa) => tarefa.id === id) ?? null,
});

/**
 * Tarefas que outra área mostra junto das próprias, só para ler. A forma de quem entrega é a da
 * origem do serviço, e a tarefa sai com a mesma `source`.
 */
export interface OrigemNoApp {
  id: string;
  nome: string;
  listar(
    leitura: LeituraDaArea,
    momento: Momento,
  ): readonly {
    tarefa: TarefaDoDia;
    situacaoOriginal: string;
    detalhe?: DetalheDaOrigem;
  }[];
}

/** O que só a origem sabe da tarefa, para quem a mostra. */
export type DetalheDaOrigem = Pick<
  NonNullable<TarefaDoDia["source"]>,
  "pending" | "outdated" | "space" | "list" | "url"
>;

type LinhasComOrigens = TarefaDoDia[] & { indisponiveis?: string[] };

/** A falha de uma origem não impede a leitura das próprias nem das outras. */
function comOrigens(
  origens: readonly OrigemNoApp[],
  leitura: LeituraDaArea,
  momento: Momento,
): LinhasComOrigens {
  const linhas: LinhasComOrigens = tarefasGravadas(leitura);
  const ids = new Set<string>(linhas.map(({ id }) => id));
  const indisponiveis: string[] = [];
  for (const origem of origens)
    try {
      for (const { tarefa, situacaoOriginal, detalhe } of origem.listar(leitura, momento)) {
        if (ids.has(tarefa.id)) continue;
        ids.add(tarefa.id);
        linhas.push({
          ...tarefa,
          source: {
            ...detalhe,
            id: origem.id,
            name: origem.nome,
            original_status: situacaoOriginal,
          },
        });
      }
    } catch {
      indisponiveis.push(origem.id);
    }
  if (indisponiveis.length) linhas.indisponiveis = indisponiveis;
  return linhas;
}

/** Diz se a tarefa excluída já não conta: nem aparece, nem volta. */
type Vencida = (excluidaEm: Instante, agora: Instante) => boolean;

const consultaDaLista = (
  vencida: Vencida,
  origens: readonly OrigemNoApp[],
): ConsultaLocal<ReturnType<typeof filtroDeTarefas.parse>, LinhasComOrigens> => ({
  entrada: filtroDeTarefas,
  carregar(leitura, { status }, momento) {
    if (status !== "deleted") return comOrigens(origens, leitura, momento);
    return tarefasGravadas(
      leitura,
      ({ deleted_at }) => !!deleted_at && !vencida(deleted_at, momento.agora),
    );
  },
  async montar(linhas, { status }) {
    const filtro = status && status !== "deleted" ? { status } : {};
    const lista = await listaDeTarefas(leituraSobre(linhas), filtro);
    if (!origens.length) return lista;
    const { indisponiveis } = linhas;
    return {
      ...lista,
      sources: origens.map(({ id, nome }) => ({ id, name: nome })),
      ...(indisponiveis?.length && { indisponiveis }),
    };
  },
});

const consultaDeHoje = (
  origens: readonly OrigemNoApp[],
): ConsultaLocal<object, LinhasComOrigens> => ({
  entrada: semEntrada,
  carregar: (leitura, _entrada, momento) => comOrigens(origens, leitura, momento),
  async montar(linhas, _entrada, momento) {
    const bloco = await tarefasDeHoje(leituraSobre(linhas), momento);
    const { indisponiveis } = linhas;
    return { ...bloco, ...(indisponiveis?.length && { indisponiveis }) };
  },
});

const consultaDoSeuDia = (
  origens: readonly OrigemNoApp[],
): ConsultaLocal<object, LinhasComOrigens> => ({
  entrada: semEntrada,
  carregar: (leitura, _entrada, momento) => comOrigens(origens, leitura, momento),
  montar: (linhas, _entrada, momento) => tarefasDoSeuDia(leituraSobre(linhas), momento),
});

const consultaDoDetalhe: ConsultaLocal<{ id: string }, TarefaDoDia[]> = {
  entrada: tarefaPedida,
  carregar: (leitura, { id }) => tarefasGravadas(leitura).filter((tarefa) => tarefa.id === id),
  montar: (linhas, { id }) => detalheDaTarefa(leituraSobre(linhas), { id: id as Id }),
};

function existente(leitura: LeituraDaArea, id: string) {
  const registro = leitura.registro(TIPO, id);
  if (!registro) throw new Error("Tarefa indisponível durante a gravação.");
  return registro;
}

const entidadeDaTarefa: EntidadeLocal = {
  tipo: TIPO,
  ler(leitura, id) {
    const registro = leitura.registro(TIPO, id);
    if (!registro || !visivel(gravada(registro))) return null;
    const { title, description, due_on, due_time, status, changed_at, changed_channel } =
      gravada(registro);
    return {
      versao: registro.version,
      campos: { title, description, due_on, due_time, status },
      alteradoEm: changed_at,
      canal: changed_channel,
    };
  },
  inserir(escrita, id, { versao, campos, agora, canal }) {
    escrita.gravar({
      type: TIPO,
      entity_id: id,
      version: versao,
      fields: {
        ...(campos as Campos),
        due_time: (campos.due_time as string | null | undefined) ?? null,
        status: "open",
        completed_at: null,
        deleted_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      },
    });
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    const registro = existente(escrita, id);
    const status = campos.status as Situacao | undefined;
    escrita.gravar({
      ...registro,
      version: versao,
      fields: {
        ...registro.fields,
        ...(campos as Campos),
        ...ajusteDaHora(campos),
        ...(status && {
          completed_at: conclusaoDaTarefa(gravada(registro).completed_at, status, agora),
        }),
        changed_at: agora,
        changed_channel: canal,
      },
    });
  },
  remover(escrita, id, { versao, agora }) {
    const registro = existente(escrita, id);
    escrita.gravar({
      ...registro,
      version: versao,
      fields: { ...registro.fields, deleted_at: agora },
    });
  },
};

/** Para o desfazer, enxerga tanto a excluída que ainda volta quanto a já restaurada. */
const tarefaParaRestaurar = (vencida: Vencida): EntidadeLocal => ({
  ...entidadeDaTarefa,
  ler(leitura, id, { agora }) {
    const registro = leitura.registro(TIPO, id);
    if (!registro) return null;
    const { deleted_at, changed_at, changed_channel } = gravada(registro);
    if (deleted_at && vencida(deleted_at, agora)) return null;
    return {
      versao: registro.version,
      campos: { deleted: deleted_at !== null },
      alteradoEm: changed_at,
      canal: changed_channel,
    };
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    const registro = existente(escrita, id);
    const { deleted: _deleted, ...edicao } = campos;
    escrita.gravar({
      ...registro,
      version: versao,
      fields: {
        ...registro.fields,
        ...(edicao as Campos),
        deleted_at: null,
        changed_at: agora,
        changed_channel: canal,
      },
    });
  },
});

/** Cada uma são duas linhas na mensagem, e a ponte aceita 1 MiB por vez. */
const TAREFAS_POR_LOTE = 2000;

/** Apaga de verdade, sem volta, só o que já está excluído, com a posição que tinha no Quadro. */
const esvaziarTarefasExcluidas: ComandoLocal = {
  operacao: "esvaziar",
  entidade: entidadeDaTarefa,
  esvaziar(escrita, { agora }) {
    const excluidas = escrita.registros(TIPO).filter((registro) => {
      const { deleted_at } = gravada(registro);
      return deleted_at !== null && deleted_at <= agora;
    });
    for (const registro of excluidas.slice(0, TAREFAS_POR_LOTE)) {
      escrita.apagar(TIPO, registro.entity_id);
      escrita.apagar(TIPO_DA_POSICAO, registro.entity_id);
    }
    return excluidas.length > TAREFAS_POR_LOTE;
  },
};

const criarTarefa: ComandoLocal = {
  operacao: "criar",
  entidade: entidadeDaTarefa,
  campos: novaTarefa,
  regra: recusaDaTarefa,
};
const editarTarefa: ComandoLocal = {
  operacao: "editar",
  entidade: entidadeDaTarefa,
  campos: edicaoDeTarefa,
  regra: recusaDaTarefa,
};

function mudancaDeSituacao(
  acao: AcaoDaTarefa,
  destino: Situacao,
  campos: Validador<CamposDaArea>,
): ComandoLocal {
  return {
    operacao: "editar",
    entidade: entidadeDaTarefa,
    campos,
    impedimento(leitura, id, _campos, momento) {
      const atual = entidadeDaTarefa.ler(leitura, id, momento);
      return recusaDaSituacao(atual?.campos.status as Situacao | undefined, acao, destino);
    },
  };
}

const pedidoDe = (campos: CamposDaArea) => campos.board_move as PedidoDeMovimento;

const moverTarefa: ComandoLocal = {
  operacao: "editar",
  campos: movimentoDaTarefa,
  conflitosAdicionais: (atual, campos) =>
    conflitoDoMovimento(atual.campos.status, pedidoDe(campos))
      ? [{ field: "board_move", current: null }]
      : [],
  impedimento(leitura, id, campos) {
    const registro = leitura.registro(TIPO, id);
    if (registro && gravada(registro).status === "cancelled") return RECUSA_DO_MOVIMENTO;
    return recusaDaRedistribuicao(
      planejarMovimentoDoQuadro(tarefasGravadas(leitura), id as Id, pedidoDe(campos)),
    );
  },
  entidade: {
    ...entidadeDaTarefa,
    ler(leitura, id, momento) {
      const atual = entidadeDaTarefa.ler(leitura, id, momento);
      return atual && { ...atual, campos: { ...atual.campos, board_move: null } };
    },
    atualizar(escrita, id, alteracao) {
      const pedido = pedidoDe(alteracao.campos);
      const linhas = tarefasGravadas(escrita);
      const atual = linhas.find((tarefa) => tarefa.id === id);
      const situacao = atual && situacaoAposMovimento(atual.status, pedido);
      const posicoes = planejarMovimentoDoQuadro(linhas, id as Id, pedido);
      if (!atual || !situacao || !posicoes)
        throw new Error("Tarefa indisponível durante o movimento.");
      const anteriores = new Map(
        escrita.registros(TIPO_DA_POSICAO).map((r) => [r.entity_id, r.version]),
      );
      for (const posicao of posicoes) {
        escrita.gravar({
          type: TIPO_DA_POSICAO,
          entity_id: posicao.id,
          version: (anteriores.get(posicao.id) ?? 0) + 1,
          fields: { position: posicao.position },
        });
      }
      if (situacao !== atual.status) {
        entidadeDaTarefa.atualizar(escrita, id, { ...alteracao, campos: { status: situacao } });
      } else {
        escrita.gravar({ ...existente(escrita, id), version: alteracao.versao });
      }
    },
  },
};

/**
 * O que o executor do aparelho recebe desta área. Sem prazo, a excluída fica até a pessoa esvaziar.
 */
export function montarAreaDeTarefas({
  excluidasVencem,
  origens = [],
}: {
  /** Ligado, vale o prazo do serviço. */
  excluidasVencem: boolean;
  origens?: readonly OrigemNoApp[];
}): AreaLocal {
  const vencida: Vencida = (excluidaEm, agora) =>
    excluidasVencem && excluidaEm <= limiteDasExcluidas(agora);
  const restaurar = tarefaParaRestaurar(vencida);
  return {
    consultas: {
      listaDeTarefas: consultaDaLista(vencida, origens),
      detalheDaTarefa: consultaDoDetalhe,
      tarefasDeHoje: consultaDeHoje(origens),
      tarefasDoSeuDia: consultaDoSeuDia(origens),
    },
    comandos: {
      criarTarefa,
      editarTarefa,
      iniciarTarefa: mudancaDeSituacao("iniciar", "in_progress", inicioDeTarefa),
      pausarTarefa: mudancaDeSituacao("pausar", "paused", pausaDeTarefa),
      cancelarTarefa: mudancaDeSituacao("cancelar", "cancelled", cancelamentoDeTarefa),
      concluirTarefa: mudancaDeSituacao("concluir", "done", conclusaoDeTarefa),
      reabrirTarefa: mudancaDeSituacao("reabrir", "open", reaberturaDeTarefa),
      excluirTarefa: { operacao: "excluir", entidade: entidadeDaTarefa },
      restaurarTarefa: { operacao: "editar", entidade: restaurar, campos: restauracaoDeTarefa },
      restaurarTarefaEditada: {
        operacao: "editar",
        entidade: restaurar,
        semJuncao: true,
        campos: restauracaoComEdicao,
        impedimento(leitura, id, _campos, momento) {
          const atual = restaurar.ler(leitura, id, momento);
          return recusaDaRestauracaoEditada(atual?.campos.deleted === true);
        },
      },
      moverTarefa,
      esvaziarTarefasExcluidas,
    },
  };
}

/** Com o prazo do serviço. */
export const areaDeTarefas = montarAreaDeTarefas({ excluidasVencem: true });
