/**
 * Alterar uma tarefa no ClickUp (ADR 0109): a fila relê a tarefa e as situações da lista, a pessoa
 * escolhe a mudança sobre o que acabou de ser lido, e a proposta entra na operação externa
 * confirmada. Daí em diante quem confirma, envia e confere é o serviço (ADR 0020).
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivilDe, instante, instanteDaParede, paredeDe } from "@app/base/tempo";
import {
  lerPessoasClickUp,
  lerTarefaClickUp,
  listarSituacoesClickUp,
  type SituacaoDaLista,
  type TarefaAgora,
} from "@app/conectores/clickup/escrita";
import type { TransporteClickUp } from "@app/conectores/clickup/tarefas";
import {
  delegacaoParaRetorno,
  guardarPropostaDeDelegacao,
  propostasDeDelegacao,
} from "@app/projetos/servidor";
import {
  type AcaoProponivel,
  agendar,
  type Campos,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  type Trabalho,
} from "@app/servidor/modulo";
import type { Operacoes } from "@app/servidor/operacoes";
import { sql } from "kysely";
import { z } from "zod";
import { pedidoDaAlteracao, type TarefaRecebida, tarefaRecebida } from "../contrato.ts";
import { agruparSituacao, trocaDeResponsaveis } from "../dominio.ts";
import {
  type AutorizarPersistencia,
  abandonarCarga,
  CONSULTAR_TAREFAS,
  iniciarCargaPersistida,
} from "./persistencia.ts";
import {
  agendarCarga,
  CARREGAR,
  INTERVALO_ENTRE_CARGAS_MS,
  type PortasDaCarga,
} from "./trabalho.ts";

export const CONFERIR = "conferirTarefaClickUp";
/** A permissão que a pessoa dá à conexão para o app propor mudanças. */
export const ALTERAR_TAREFAS = "alterar_tarefas";
export const TIPO_DA_ALTERACAO = "tarefa.alterar";
/** Quanto uma leitura vale para propor sobre ela: o mesmo prazo da confirmação. */
const LEITURA_VALE_MS = 10 * 60_000;

export interface PortasDaAlteracao extends PortasDaCarga {
  /** As conexões ativas que consultam tarefas. */
  autorizadas(contexto: Contexto): Promise<readonly string[]>;
  /** Como a pessoa reconhece a conta. Nulo: a conexão não permite alterar. */
  contaQueAltera(contexto: Contexto, conexao: Id): Promise<string | null>;
  operacoes: Pick<Operacoes, "propor" | "emAberto">;
}

/** A tarefa por uma das conexões dela, de preferência uma que permita alterar. */
async function localizar(contexto: Contexto, portas: PortasDaAlteracao, tarefa: string) {
  const conexoes = await portas.autorizadas(contexto);
  if (!conexoes.length) return null;
  const linhas = await contexto.banco
    .selectFrom("clickup_task_links as l")
    .innerJoin("clickup_task_access as a", (j) =>
      j.onRef("a.owner_id", "=", "l.owner_id").onRef("a.task_id", "=", "l.id"),
    )
    .select([
      "l.id",
      "l.version",
      "l.external_id",
      "l.workspace_id",
      "a.connection_id",
      "a.content",
    ])
    .where("l.owner_id", "=", contexto.titular)
    .where("l.id", "=", tarefa)
    .where("a.connection_id", "in", [...conexoes])
    .orderBy("a.connection_id")
    .execute();
  if (!linhas.length) return null;
  let linha = linhas[0] as (typeof linhas)[number];
  let conta: string | null = null;
  for (const candidata of linhas) {
    conta = await portas.contaQueAltera(contexto, candidata.connection_id as Id);
    if (conta !== null) {
      linha = candidata;
      break;
    }
  }
  return {
    id: linha.id as Id,
    versao: linha.version as number,
    externo: linha.external_id as string,
    espacoDeTrabalho: linha.workspace_id as string,
    conexao: linha.connection_id as Id,
    conta,
    tarefa: tarefaRecebida.parse(linha.content),
  };
}
type Local = NonNullable<Awaited<ReturnType<typeof localizar>>>;

async function destinoDe(contexto: Contexto, local: Local) {
  const nomes = await contexto.banco
    .selectFrom("clickup_catalog")
    .select(["kind", "external_id", "name"])
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", local.conexao)
    .where("workspace_id", "=", local.espacoDeTrabalho)
    .execute();
  const nome = (tipo: string, id: string) =>
    nomes.find((item) => item.kind === tipo && item.external_id === id)?.name as string | undefined;
  return [nome("space", local.tarefa.espaco), nome("list", local.tarefa.lista)]
    .filter(Boolean)
    .join(" / ");
}

const lidaHaPouco = (contexto: Contexto, { conferidaEm, falha }: TarefaRecebida) =>
  !falha &&
  !!conferidaEm &&
  Date.parse(contexto.agora) - Date.parse(conferidaEm) <= LEITURA_VALE_MS;

const diaDoPrazo = (contexto: Contexto, prazo: string | null) =>
  prazo === null
    ? null
    : diaCivilDe(instante(new Date(Number(prazo)).toISOString()), contexto.fuso);

/** O novo dia leva a hora que o prazo tinha; sem prazo antes, o meio do dia. */
function prazoNoDia(contexto: Contexto, dia: string, anterior: string | null) {
  const hora =
    anterior === null
      ? "12:00"
      : paredeDe(instante(new Date(Number(anterior)).toISOString()), contexto.fuso).slice(11);
  const momento = instanteDaParede(`${dia}T${hora}`, contexto.fuso);
  return momento === null ? null : String(Date.parse(momento));
}

const alteracao = z.strictObject({
  task_id: z.uuid(),
  status: z.string().min(1).max(200).optional(),
  due_on: z.iso.date().nullable().optional(),
  description: z.string().max(50_000).optional(),
  responsaveis: z.array(z.string().regex(/^\d+$/)).max(100).optional(),
  /** Os que a janela mostrava: só o que a pessoa mudou sobre eles vale. */
  responsaveis_vistos: z.array(z.string().regex(/^\d+$/)).max(100).optional(),
  retorno: z
    .object({
      delegacao: z.uuid(),
      identidade: z.string().regex(/^\d+$/),
      anteriores: z.array(z.string().regex(/^\d+$/)).max(100),
      titulo: z.string().min(1).max(200),
      atualizadaEm: z.string().max(200).nullable(),
    })
    .optional(),
});

async function montarProposta(contexto: Contexto, portas: PortasDaAlteracao, campos: Campos) {
  const pedido = alteracao.parse(campos);
  const recusa = (impedimento: { code: string; message: string }) => ({ impedimento });
  if (pedido.retorno) {
    const volta = pedido.retorno;
    const registro = await delegacaoParaRetorno(
      contexto,
      identificador(volta.delegacao),
      identificador(pedido.task_id),
    );
    const conexao = registro && identificador(registro.connection_id);
    const autorizadas = await portas.autorizadas(contexto);
    const conta =
      conexao && autorizadas.includes(conexao)
        ? await portas.contaQueAltera(contexto, conexao)
        : null;
    const vinculo = await contexto.banco
      .selectFrom("clickup_task_links")
      .select("external_id")
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", pedido.task_id)
      .executeTakeFirst();
    if (!conexao || !conta || !vinculo)
      return recusa({
        code: "sem_permissao",
        message: "A tarefa não está disponível nesta conexão.",
      });
    if (volta.anteriores.includes(volta.identidade))
      return recusa({ code: "nada_mudou", message: "Você já está entre os responsáveis." });
    const abertas = await portas.operacoes.emAberto(contexto, TIPO_DA_ALTERACAO);
    if (abertas.some((item) => item.alvo === vinculo.external_id && item.situacao !== "proposed"))
      return recusa({
        code: "ja_ha_mudanca",
        message: "Já há uma mudança desta tarefa a caminho do ClickUp. Espere o resultado.",
      });
    return {
      conexao,
      delegacao: undefined,
      conteudo: {
        service: "ClickUp",
        title: volta.titulo,
        action: "Trazer de volta",
        account: conta,
        target: vinculo.external_id,
        destination: "ClickUp",
        changes: [
          {
            field: "responsaveis",
            before: JSON.stringify([...new Set(volta.anteriores)].sort()),
            after: JSON.stringify({ add: [volta.identidade], rem: [], retorno: true }),
          },
        ],
        consequence: "A tarefa volta para sua lista depois que o ClickUp confirmar.",
        undoable: true,
        observed_version: volta.atualizadaEm,
      },
    };
  }
  const local = await localizar(contexto, portas, pedido.task_id);
  if (!local || local.conta === null) {
    return recusa({
      code: "sem_permissao",
      message:
        "A sua conexão com o ClickUp não permite alterar esta tarefa. Reconecte e autorize a alteração.",
    });
  }
  const { tarefa } = local;
  if (!lidaHaPouco(contexto, tarefa)) {
    return recusa({
      code: "conferir_antes",
      message: "Confira a tarefa no ClickUp antes de propor a mudança.",
    });
  }
  const abertas = await portas.operacoes.emAberto(contexto, TIPO_DA_ALTERACAO);
  // A que só foi proposta não segura: a pessoa pode ter fechado a janela e querer outra coisa.
  if (abertas.some((item) => item.alvo === local.externo && item.situacao !== "proposed")) {
    return recusa({
      code: "ja_ha_mudanca",
      message: "Já há uma mudança desta tarefa a caminho do ClickUp. Espere o resultado.",
    });
  }
  const mudancas: { field: string; before: string | null; after: string | null }[] = [];
  let concluindo = false;
  if (pedido.status !== undefined && pedido.status !== tarefa.situacao) {
    const escolhida = tarefa.situacoes?.find((item) => item.nome === pedido.status);
    if (!escolhida)
      return recusa({ code: "situacao_invalida", message: "Esta lista não tem essa situação." });
    concluindo = agruparSituacao(escolhida.tipo) === "done";
    mudancas.push({ field: "situacao", before: tarefa.situacao, after: escolhida.nome });
  }
  // O mesmo dia não mexe na hora que o prazo tinha.
  if (pedido.due_on !== undefined && pedido.due_on !== diaDoPrazo(contexto, tarefa.prazo)) {
    const depois =
      pedido.due_on === null ? null : prazoNoDia(contexto, pedido.due_on, tarefa.prazo);
    if (pedido.due_on !== null && depois === null)
      return recusa({ code: "invalido", message: "Prazo inválido." });
    mudancas.push({ field: "prazo", before: tarefa.prazo, after: depois });
  }
  const formatada = tarefa.markdown ?? tarefa.descricao;
  if (pedido.description !== undefined && pedido.description !== formatada) {
    mudancas.push({ field: "descricao", before: formatada, after: pedido.description });
  }
  let delegacao: { tarefa: Id; destinatarios: string[]; saiu: boolean } | undefined;
  if (pedido.responsaveis !== undefined) {
    const participantes = tarefa.participantes;
    const antes = [...new Set(tarefa.responsaveis)].sort();
    // A lista pode ter sido relida por outra aba: o que a pessoa não viu fica como está.
    const vistos = new Set(pedido.responsaveis_vistos ?? antes);
    const pedidos = new Set(pedido.responsaveis);
    const depois = [
      ...new Set([
        ...antes.filter((id) => !vistos.has(id) || pedidos.has(id)),
        ...[...pedidos].filter((id) => !vistos.has(id)),
      ]),
    ].sort();
    if (
      !participantes ||
      !depois.length ||
      depois.some((id) => !antes.includes(id) && !participantes.pessoas.some((p) => p.id === id))
    ) {
      return recusa({
        code: "responsaveis_indisponiveis",
        message: "Confira as pessoas disponíveis no ClickUp antes de delegar.",
      });
    }
    if (!antes.includes(participantes.identidade)) {
      return recusa({
        code: "responsavel_mudou",
        message: "Você não está entre os responsáveis. Confira a tarefa novamente.",
      });
    }
    if (JSON.stringify(antes) !== JSON.stringify(depois)) {
      const troca = trocaDeResponsaveis(antes, depois, participantes.identidade);
      const destinatarios = depois.map(
        (id) => participantes.pessoas.find((p) => p.id === id)?.nome ?? "",
      );
      delegacao = { tarefa: local.id, destinatarios, saiu: !troca.titularContinua };
      mudancas.push({
        field: "responsaveis",
        before: JSON.stringify(antes),
        after: JSON.stringify({ add: troca.entram, rem: troca.saem }),
      });
    }
  }
  if (!mudancas.length) return recusa({ code: "nada_mudou", message: "Nada foi mudado." });
  return {
    conexao: local.conexao,
    delegacao,
    conteudo: {
      service: "ClickUp",
      title: tarefa.titulo,
      action: delegacao
        ? "Alterar responsáveis"
        : concluindo
          ? "Concluir nos dois"
          : "Salvar no ClickUp",
      account: local.conta,
      target: local.externo,
      destination: (await destinoDe(contexto, local)) || "ClickUp",
      changes: mudancas,
      consequence: delegacao?.saiu
        ? "Ela sai da sua lista e do progresso do projeto. Continua no histórico."
        : delegacao
          ? "Os nomes são os exibidos pelo ClickUp. A mudança é feita na origem e aparece aqui."
          : "A mudança é feita no ClickUp e aparece aqui.",
      undoable: true,
      observed_version: tarefa.atualizadaEm ?? null,
    },
  };
}

/** As cargas preservam a cópia enquanto uma delegação espera o resultado. */
export async function alvosDeDelegacoesPendentes(
  contexto: Contexto,
  operacoes: Pick<Operacoes, "emAberto">,
) {
  const abertas = (await operacoes.emAberto(contexto, TIPO_DA_ALTERACAO)).filter(
    (item) => item.situacao !== "proposed",
  );
  const propostas = await propostasDeDelegacao(
    contexto,
    abertas.map((item) => item.id),
  );
  return abertas.filter((item) => propostas.has(item.id)).map((item) => item.alvo);
}

export function comandosDeAlteracao(
  portas: PortasDaAlteracao,
  ids: GeradorDeIds,
): Record<"conferirTarefaClickUp" | "proporAlteracaoClickUp", ComandoComImpedimento> {
  const conferir: ComandoComImpedimento = {
    operacao: "editar",
    soNoAplicativo: true,
    campos: z.strictObject({ check: z.strictObject({ requested: z.literal(true) }) }),
    entidade: {
      tipo: "conferenciaClickUp",
      async ler(contexto, id) {
        const local = await localizar(contexto, portas, id);
        return local
          ? {
              versao: local.versao,
              campos: { check: null },
              alteradoEm: contexto.agora,
              canal: "trabalho",
            }
          : null;
      },
      async atualizar(contexto, id, { versao }) {
        const local = await localizar(contexto, portas, id);
        if (!local) throw new Error("Tarefa externa indisponível.");
        await contexto.banco
          .updateTable("clickup_task_links")
          .set({ version: versao })
          .where("owner_id", "=", contexto.titular)
          .where("id", "=", id)
          .execute();
        await agendar(contexto, {
          id: ids.novo(),
          modulo: "clickup",
          tipo: CONFERIR,
          entidade: id,
          conta: local.conexao,
        });
      },
      async inserir() {
        throw new Error("A carga cria a tarefa externa.");
      },
      async remover() {
        throw new Error("A origem determina as tarefas disponíveis.");
      },
    },
  };

  const propor: ComandoComImpedimento = {
    operacao: "criar",
    soNoAplicativo: true,
    // A proposta do assistente chega a esta operação pelo mesmo comando da janela.
    podeSerJunto: true,
    campos: alteracao,
    sigilosos: ["description", "responsaveis", "responsaveis_vistos", "retorno"],
    async impedimento(contexto, _id, campos) {
      const montada = await montarProposta(contexto, portas, campos);
      return "impedimento" in montada ? montada.impedimento : null;
    },
    entidade: {
      tipo: "alteracaoClickUp",
      // A proposta é da porta das operações: aqui ela só nasce.
      async ler() {
        return null;
      },
      async inserir(contexto, id, { campos }) {
        const montada = await montarProposta(contexto, portas, campos);
        if ("impedimento" in montada) throw new Error("A proposta deixou de valer.");
        if (montada.delegacao) {
          await guardarPropostaDeDelegacao(contexto, {
            id,
            conexao: montada.conexao,
            ...montada.delegacao,
          });
        }
        await portas.operacoes.propor(contexto, {
          id,
          tipo: TIPO_DA_ALTERACAO,
          provedor: "clickup",
          conta: montada.conexao,
          conteudo: montada.conteudo,
        });
      },
      async atualizar() {
        throw new Error("A proposta não é editada.");
      },
      async remover() {
        throw new Error("A proposta não é excluída.");
      },
    },
  };

  return { conferirTarefaClickUp: conferir, proporAlteracaoClickUp: propor };
}

const conclusaoProposta = z.strictObject({ tarefa: z.uuid() });

/**
 * O que o assistente e os agentes propõem no ClickUp (ADR 0127): concluir uma tarefa. A proposta
 * vira a mesma operação da tela, e a pessoa confirma na janela de sempre.
 */
export function acaoDeConcluir(portas: PortasDaAlteracao): AcaoProponivel {
  return {
    nome: "clickup.concluir",
    risco: "externa",
    capacidadeDeAgente: "externo.propor",
    descricao: "Concluir uma tarefa que está no ClickUp. A pessoa confirma antes de sair.",
    entrada: conclusaoProposta,
    registros: (entrada) => [identificador(conclusaoProposta.parse(entrada).tarefa)],
    async conferir(contexto, entrada) {
      const local = await localizar(contexto, portas, conclusaoProposta.parse(entrada).tarefa);
      if (!local) return { recusa: { code: "nao_encontrado", message: "Tarefa não encontrada." } };
      if (local.conta === null)
        return {
          recusa: {
            code: "sem_permissao",
            message:
              "A sua conexão com o ClickUp não permite alterar esta tarefa. Reconecte e autorize a alteração.",
          },
        };
      const { tarefa } = local;
      const final = tarefa.situacoes?.find((item) => agruparSituacao(item.tipo) === "done");
      if (final && final.nome === tarefa.situacao)
        return { recusa: { code: "ja_concluida", message: "A tarefa já está concluída." } };
      return {
        chave: `clickup.concluir:${local.externo}`,
        resumo: {
          titulo: tarefa.titulo,
          destino: (await destinoDe(contexto, local)) || "ClickUp",
          consequencia: "Conclui a tarefa no ClickUp, depois da sua confirmação na janela.",
          campos: [
            { rotulo: "Conta", texto: local.conta },
            { rotulo: "Situação atual", texto: tarefa.situacao },
            { rotulo: "Nova situação", texto: final?.nome ?? "Concluída" },
          ],
          fonte: { titulo: tarefa.titulo, destino: `/tarefas?tarefa=${local.id}` },
        },
      };
    },
    async comando(contexto, operacao, entrada) {
      const id = conclusaoProposta.parse(entrada).tarefa;
      const local = await localizar(contexto, portas, id);
      const final = local?.tarefa.situacoes?.find((item) => agruparSituacao(item.tipo) === "done");
      // Sem leitura recente, o próprio comando responde que é preciso conferir antes.
      return {
        comando: "proporAlteracaoClickUp",
        entityId: operacao,
        changes: { task_id: { next: id }, status: { next: final?.nome ?? "concluída" } },
      };
    },
  };
}

export function consultaDaAlteracao(
  portas: PortasDaAlteracao,
): Consulta<{ tarefa: string }, object | null> {
  return {
    soNoAplicativo: true,
    entrada: pedidoDaAlteracao,
    async carregar(contexto, { tarefa: id }) {
      const local = await localizar(contexto, portas, id);
      if (!local) return null;
      const { tarefa } = local;
      const agrupadas = await contexto.banco
        .selectFrom("clickup_status_groups")
        .select(["original_status", "local_group"])
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", local.conexao)
        .where("workspace_id", "=", local.espacoDeTrabalho)
        .execute();
      const abertas = await portas.operacoes.emAberto(contexto, TIPO_DA_ALTERACAO);
      const aberta = abertas.find((item) => item.alvo === local.externo);
      return {
        id: local.id,
        version: local.versao,
        titulo: tarefa.titulo,
        situacao: tarefa.situacao,
        // A coluna do Quadro de cada uma, como a pessoa agrupou.
        situacoes: (tarefa.situacoes ?? []).map((situacao) => ({
          ...situacao,
          grupo:
            (agrupadas.find((item) => item.original_status === situacao.nome)?.local_group as
              | "open"
              | "in_progress"
              | "done"
              | undefined) ?? agruparSituacao(situacao.tipo),
        })),
        prazo: diaDoPrazo(contexto, tarefa.prazo),
        descricao: tarefa.markdown ?? tarefa.descricao,
        conferidaEm: tarefa.conferidaEm ?? null,
        lida: lidaHaPouco(contexto, tarefa),
        falha: tarefa.falha ?? null,
        responsaveis: tarefa.responsaveis,
        participantes: tarefa.participantes ?? null,
        podeAlterar: local.conta !== null,
        fuso: contexto.fuso,
        operacao: aberta ? { id: aberta.id, situacao: aberta.situacao } : null,
      };
    },
    montar: (dados) => dados,
  };
}

type Preparo =
  | { situacao: "ignorar" }
  | { situacao: "falhou"; conexao: Id; falha: "sem_acesso" | "limite" }
  | {
      situacao: "lida";
      conexao: Id;
      geracao: number;
      tarefa: TarefaAgora;
      situacoes: SituacaoDaLista[];
      participantes: TarefaRecebida["participantes"];
    };

export function trabalhoDaConferencia(
  portas: PortasDaAlteracao,
  transportar: TransporteClickUp,
): Trabalho<Preparo> {
  return {
    async preparar({ id }, ler) {
      const local = await ler((contexto) => localizar(contexto, portas, id));
      if (!local) return { situacao: "ignorar" };
      const { conexao, externo } = local;
      const resposta: { valor: Preparo } = {
        valor: { situacao: "falhou", conexao, falha: "sem_acesso" },
      };
      await portas.comAcessoDoConector(
        ler,
        { conexao, permissao: CONSULTAR_TAREFAS },
        async (acesso, geracao) => {
          const chamada = { acesso, transportar, sinal: AbortSignal.timeout(10_000) };
          const tarefa = await lerTarefaClickUp({ ...chamada, tarefa: externo });
          if (tarefa.situacao !== "ok") {
            if (tarefa.situacao === "limite") {
              resposta.valor = { situacao: "falhou", conexao, falha: "limite" };
            }
            return;
          }
          const situacoes = await listarSituacoesClickUp({ ...chamada, lista: tarefa.dados.lista });
          if (situacoes.situacao !== "ok") {
            if (situacoes.situacao === "limite") {
              resposta.valor = { situacao: "falhou", conexao, falha: "limite" };
            }
            return;
          }
          const participantes = await lerPessoasClickUp({
            ...chamada,
            workspace: local.espacoDeTrabalho,
          }).catch(() => null);
          const pessoas = participantes?.situacao === "ok" ? participantes.dados : undefined;
          resposta.valor = {
            situacao: "lida",
            conexao,
            geracao,
            tarefa: tarefa.dados,
            situacoes: situacoes.dados,
            participantes: pessoas
              ? {
                  ...pessoas,
                  pessoas: [
                    ...pessoas.pessoas,
                    ...tarefa.dados.responsaveis
                      .filter((id) => !pessoas.pessoas.some((pessoa) => pessoa.id === id))
                      .map((id) => ({ id, nome: `Pessoa ${id}` })),
                  ],
                }
              : undefined,
          };
        },
      );
      return resposta.valor;
    },
    async gravar(contexto, alvo, _acoes, preparado) {
      if (preparado.situacao === "ignorar") return;
      const local = await localizar(contexto, portas, alvo.id);
      if (!local) return;
      const gravar = async (mudado: Partial<TarefaRecebida>) => {
        const conteudo = { ...local.tarefa, falha: undefined, ...mudado };
        await contexto.banco
          .updateTable("clickup_task_access")
          .set({ content: sql`${JSON.stringify(conteudo)}::jsonb` })
          .where("owner_id", "=", contexto.titular)
          .where("task_id", "=", alvo.id)
          .where("connection_id", "=", preparado.conexao)
          .execute();
      };
      if (preparado.situacao === "falhou") {
        await gravar({ falha: preparado.falha, conferidaEm: contexto.agora });
        return;
      }
      const { tarefa, situacoes, conexao, geracao, participantes } = preparado;
      // O que passa dos limites da cópia não entra: a tarefa se altera na origem.
      const cabe = tarefaRecebida.safeParse({
        ...local.tarefa,
        titulo: tarefa.titulo,
        descricao: tarefa.descricao,
        // Se o que veio agora cabe inteiro, a marca da carga deixa de valer.
        cortada: undefined,
        markdown: tarefa.markdown,
        lista: tarefa.lista,
        situacao: tarefa.situacao,
        tipo: tarefa.tipo,
        prazo: tarefa.prazo,
        fechadaEm: tarefa.fechadaEm,
        responsaveis: tarefa.responsaveis,
        participantes,
        atualizadaEm: tarefa.atualizadaEm,
        situacoes,
        conferidaEm: contexto.agora,
        falha: undefined,
      });
      if (!cabe.success) {
        await gravar({ falha: "grande", conferidaEm: contexto.agora });
        return;
      }
      await portas.publicarConteudo(
        contexto,
        { conexao, permissao: CONSULTAR_TAREFAS, geracao },
        () => gravar(cabe.data),
      );
    },
  };
}

/** Retira só a atribuição da conexão que confirmou a saída; outras conexões continuam. */
export async function retirarAcessoDelegado(
  contexto: Contexto,
  ids: GeradorDeIds,
  tarefa: Id,
  conexao: Id,
) {
  const vinculo = await contexto.banco
    .selectFrom("clickup_task_links")
    .select("workspace_id")
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", tarefa)
    .executeTakeFirst();
  if (vinculo) {
    const carga = await contexto.banco
      .selectFrom("clickup_loads")
      .selectAll()
      .where("owner_id", "=", contexto.titular)
      .where("connection_id", "=", conexao)
      .where("workspace_id", "=", vinculo.workspace_id)
      .executeTakeFirst();
    if (carga) {
      await abandonarCarga(contexto, carga.id as Id);
      const nova = ids.novo();
      await contexto.banco
        .insertInto("clickup_loads")
        .values({
          owner_id: contexto.titular,
          id: nova,
          connection_id: conexao,
          workspace_id: carga.workspace_id,
          generation: carga.generation,
          assignee_id: carga.assignee_id,
          next_page: 0,
          selected_lists: sql`${JSON.stringify(carga.selected_lists)}::jsonb`,
          closed_since: carga.closed_since,
          started_at: contexto.agora,
        })
        .execute();
      await agendarCarga(contexto, ids, nova, conexao);
    }
  }
  await contexto.banco
    .deleteFrom("clickup_task_access")
    .where("owner_id", "=", contexto.titular)
    .where("task_id", "=", tarefa)
    .where("connection_id", "=", conexao)
    .execute();
}

/** Depois de a origem confirmar, a cópia é relida para mostrar o que ficou lá. */
export async function reconferirTarefa(
  contexto: Contexto,
  ids: GeradorDeIds,
  conexao: Id,
  externo: string,
  portasDaCarga?: AutorizarPersistencia,
) {
  const linha = await contexto.banco
    .selectFrom("clickup_task_links as l")
    .innerJoin("clickup_task_access as a", (j) =>
      j.onRef("a.owner_id", "=", "l.owner_id").onRef("a.task_id", "=", "l.id"),
    )
    .select("l.id")
    .where("l.owner_id", "=", contexto.titular)
    .where("l.external_id", "=", externo)
    .where("a.connection_id", "=", conexao)
    .executeTakeFirst();
  if (!linha) {
    if (!portasDaCarga) return;
    const { banco, titular, agora } = contexto;
    const vinculo = await banco
      .selectFrom("clickup_task_links")
      .select("workspace_id")
      .where("owner_id", "=", titular)
      .where("external_id", "=", externo)
      .executeTakeFirst();
    if (!vinculo || !(await portasDaCarga.servicoValido(contexto, conexao))) return;
    const geracao = await portasDaCarga.geracaoDoConteudo(contexto, {
      conexao,
      permissao: CONSULTAR_TAREFAS,
    });
    if (geracao === null) return;
    const listas = await banco
      .selectFrom("clickup_catalog")
      .select("external_id")
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao)
      .where("workspace_id", "=", vinculo.workspace_id)
      .where("kind", "=", "list")
      .where("selected", "=", true)
      .execute();
    if (!listas.length) return;
    const publicadas = await banco
      .selectFrom("clickup_catalog")
      .select("loaded_at")
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao)
      .where("kind", "=", "workspace")
      .where("loaded_at", "is not", null)
      .execute();
    const emCurso = await banco
      .selectFrom("clickup_loads")
      .select("started_at")
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao)
      .execute();
    const ultima = Math.max(
      0,
      ...publicadas.map((item) => new Date(item.loaded_at as Date).getTime()),
      ...emCurso.map((item) => new Date(item.started_at).getTime()),
    );
    const para = instante(
      new Date(Math.max(Date.parse(agora), ultima + INTERVALO_ENTRE_CARGAS_MS)).toISOString(),
    );
    const carga = ids.novo();
    const iniciada = await iniciarCargaPersistida(
      contexto,
      portasDaCarga,
      { conexao, geracao, workspace: vinculo.workspace_id },
      {
        id: carga,
        responsavel: "",
        listas: listas.map((item) => item.external_id),
        fechadasDesde: instante(new Date(Date.parse(agora) - 30 * 86_400_000).toISOString()),
      },
    );
    if (iniciada)
      await agendar(contexto, {
        id: ids.novo(),
        modulo: "clickup",
        tipo: CARREGAR,
        entidade: carga,
        conta: conexao,
        para,
      });
    return;
  }
  await agendar(contexto, {
    id: ids.novo(),
    modulo: "clickup",
    tipo: CONFERIR,
    entidade: linha.id as Id,
    conta: conexao,
  });
}
