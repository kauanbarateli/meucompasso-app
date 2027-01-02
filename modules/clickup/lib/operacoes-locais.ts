/**
 * O envio com confirmação neste Mac, com as regras de `packages/servidor/operacoes.ts`: a pessoa
 * vê o que muda, confirma sobre o resumo que viu, e o que saiu sem resposta clara é conferido na
 * origem antes de qualquer coisa. Nada é chamado duas vezes por conta própria.
 *
 * Duas coisas são próprias do app local. Só é enviada a operação confirmada com o app aberto: a
 * que sobrou de antes (ou veio de uma cópia restaurada) volta para ser confirmada de novo. E o
 * que ficou "enviando" quando o app fechou vira dúvida, e não um segundo envio.
 */
import type { Instante } from "@app/base/tempo";
import { instante } from "@app/base/tempo";
import type {
  AcessoDaArea,
  AlteracaoDaArea,
  ComandoLocal,
  ConsultaLocal,
  EscritaDaArea,
  LeituraDaArea,
} from "@app/sync/area";
import { z } from "zod";
import type { Conferencia, PedidoExterno, RespostaExterna } from "./conectores.ts";
import {
  ALTERAR_TAREFAS,
  type DependenciasDoClickUp,
  gravar,
  ler,
  TIPOS,
  todos,
} from "./registros.ts";
import { type Desfecho, type Fonte, type Uso, usavel } from "./sincronia.ts";

/** Os prazos são os de `LIMITES_DE_OPERACAO`, no servidor. */
const VALIDADE_MS = 10 * 60_000;
const ESPERAS_DA_CONFERENCIA_MS = [1, 5, 15, 60].map((minutos) => minutos * 60_000);

export type TipoDeOperacao = "tarefa.alterar" | "comentario.criar" | "tarefa.criar";

export interface MudancaDaOperacao {
  field: string;
  before: string | null;
  after: string | null;
  previous?: string | null;
}

export interface ConteudoDaOperacao {
  service: string;
  title: string;
  action: string;
  account: string;
  target: string;
  destination: string;
  changes: MudancaDaOperacao[];
  consequence: string;
  undoable: boolean;
  observed_version: string | null;
}

type Situacao =
  | "proposed"
  | "confirmed"
  | "executing"
  | "uncertain"
  | "done"
  | "canceled"
  | "refused"
  | "manual_review";

export interface OperacaoNoMac {
  kind: TipoDeOperacao;
  connection_id: string;
  status: Situacao;
  reason: string | null;
  content: ConteudoDaOperacao | null;
  /** Cresce quando o que seria confirmado muda: o resumo antigo deixa de valer. */
  revision: number;
  channel: string | null;
  changed_channel: string;
  changed_at: Instante;
  proposed_at: Instante;
  confirmed_at: Instante | null;
  called_at: Instante | null;
  uncertain_at: Instante | null;
  next_check_at: Instante | null;
  checks: number;
  finished_at: Instante | null;
}

const TERMINAIS: readonly Situacao[] = ["done", "canceled", "refused"];
const publica = (tipo: TipoDeOperacao) => tipo !== "tarefa.alterar";
const venceu = (op: OperacaoNoMac, agora: Instante) =>
  Date.parse(agora) - Date.parse(op.proposed_at) > VALIDADE_MS;

const dentro = (texto: string, maximo: number) => texto.length > 0 && texto.length <= maximo;

/** Os limites de conteúdo do serviço: fora deles a proposta não é gravada. */
export const conteudoCabe = (conteudo: ConteudoDaOperacao) =>
  dentro(conteudo.title, 500) &&
  dentro(conteudo.account, 200) &&
  dentro(conteudo.target, 500) &&
  dentro(conteudo.destination, 500) &&
  conteudo.changes.length >= 1 &&
  conteudo.changes.length <= 20 &&
  conteudo.changes.every((m) =>
    [m.before, m.after].every((valor) => valor === null || valor.length <= 50_000),
  );

/** O resumo do que a pessoa viu. Não é segredo nem assinatura: só acusa mudança. */
function resumir(texto: string) {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (let indice = 0; indice < texto.length; indice += 1) {
    const codigo = texto.charCodeAt(indice);
    a = Math.imul(a ^ codigo, 0x01000193);
    b = Math.imul(b ^ codigo, 0x85ebca6b);
  }
  return [a, b].map((parte) => (parte >>> 0).toString(16).padStart(8, "0")).join("");
}

const selo = (id: string, op: OperacaoNoMac) =>
  resumir(JSON.stringify([id, op.revision, op.kind, op.connection_id, op.content]));

const pedidoDe = (id: string, op: OperacaoNoMac): PedidoExterno => ({
  chave: resumir(JSON.stringify([op.connection_id, op.content?.target, id, op.revision])),
  tipo: op.kind,
  titular: "mac",
  conta: op.connection_id,
  alvo: op.content?.target ?? "",
  mudancas: (op.content?.changes ?? []).map(({ field, before, after }) => ({
    campo: field,
    antes: before,
    depois: after,
  })),
  versaoObservada: op.content?.observed_version ?? null,
  chamadoEm: op.called_at,
});

/** Grava a passagem de estado, com o que o banco do serviço garante por conta própria. */
function mudar(
  escrita: EscritaDaArea,
  id: string,
  anterior: OperacaoNoMac,
  mudanca: Partial<OperacaoNoMac>,
  agora: Instante,
  onde: { canal?: string; versao?: number } = {},
): OperacaoNoMac {
  const novo: OperacaoNoMac = {
    ...anterior,
    ...mudanca,
    changed_at: agora,
    changed_channel: onde.canal ?? "trabalho",
  };
  if (novo.status === "proposed") {
    novo.confirmed_at = null;
    novo.channel = null;
    novo.called_at = null;
    novo.uncertain_at = null;
    novo.next_check_at = null;
    novo.checks = 0;
  }
  const outroConteudo = JSON.stringify(novo.content) !== JSON.stringify(anterior.content);
  const outraProposta =
    novo.status === "proposed" &&
    (anterior.status !== "proposed" || novo.proposed_at !== anterior.proposed_at);
  if (outroConteudo || outraProposta) novo.revision = anterior.revision + 1;
  if (TERMINAIS.includes(novo.status)) novo.content = null;
  gravar(escrita, TIPOS.operacao, id, novo, onde.versao);
  return novo;
}

/** O que a conta desligada não pode mais mostrar. */
function semNomes(op: OperacaoNoMac): ConteudoDaOperacao | null {
  const conteudo = op.content;
  if (!conteudo) return null;
  if (op.kind === "tarefa.alterar")
    return {
      ...conteudo,
      title: "Tarefa indisponível",
      account: "Conta desligada",
      target: "",
      destination: "",
      changes: [],
      consequence: "A conta foi desligada antes de confirmarmos.",
      observed_version: null,
    };
  return {
    ...conteudo,
    changes: conteudo.changes.map((mudanca) => {
      const sem =
        mudanca.field === "avisados"
          ? { before: null, after: '{"responsaveis":null,"acompanhantes":null}' }
          : mudanca.field === "rotulos"
            ? { after: "[]" }
            : null;
      return sem
        ? { ...mudanca, ...sem, ...(mudanca.previous !== undefined && { previous: null }) }
        : mudanca;
    }),
  };
}

export interface GanchosDasOperacoes {
  /** Há conferência marcada para mais tarde: chame quando for a hora. */
  acordar: () => void;
  /** A origem confirmou: a cópia do que mudou tem de ser lida de novo. */
  aoConcluir: (escrita: EscritaDaArea, operacao: OperacaoNoMac) => void;
}

export function criarOperacoesLocais(deps: DependenciasDoClickUp, ganchos: GanchosDasOperacoes) {
  const emVoo = new Set<string>();
  const conferindo = new Set<string>();
  /** Confirmadas desde que o app abriu e ainda não enviadas. */
  const confirmadas = new Set<string>();
  const marcadas = new Set<string>();

  const conta = (leitura: LeituraDaArea, conexao: string) =>
    deps.contas.listar(leitura).find((c) => c.id === conexao && usavel(c));
  const podeAlterar = (leitura: LeituraDaArea, conexao: string) =>
    Boolean(conta(leitura, conexao)?.permissoes.includes(ALTERAR_TAREFAS));
  const operacao = (leitura: LeituraDaArea, id: string) =>
    ler<OperacaoNoMac>(leitura, TIPOS.operacao, id);

  /** O que a pessoa vê, que não é sempre o que está gravado. */
  function vista(leitura: LeituraDaArea, id: string, op: OperacaoNoMac, agora: Instante) {
    const velha = venceu(op, agora);
    const devolvida = op.status === "confirmed" && velha && !emVoo.has(id);
    const status: Situacao = devolvida
      ? "proposed"
      : op.status === "executing" && !emVoo.has(id)
        ? "uncertain"
        : op.status;
    const relendo =
      op.status === "proposed" &&
      op.reason === "rechecking" &&
      publica(op.kind) &&
      Boolean(conta(leitura, op.connection_id));
    const gravada = status === "proposed" && !devolvida;
    return {
      status,
      devolvida,
      relendo,
      seal: gravada && !relendo ? selo(id, op) : null,
      expired: relendo || devolvida || ((status === "proposed" || status === "confirmed") && velha),
    };
  }

  const detalheDaOperacao: ConsultaLocal<{ id: string }, unknown> = {
    entrada: z.strictObject({ id: z.uuid() }),
    carregar(leitura, { id }, { agora }) {
      const registro = operacao(leitura, id);
      if (!registro) return null;
      const op = registro.campos;
      const { status, devolvida, relendo, seal, expired } = vista(leitura, id, op, agora);
      return {
        id,
        kind: op.kind,
        provider: "clickup",
        channel: devolvida ? null : op.channel,
        status,
        proposed_at: op.proposed_at,
        confirmed_at: devolvida ? null : op.confirmed_at,
        finished_at: op.finished_at,
        version: registro.versao,
        reason: devolvida
          ? "not_applied"
          : op.reason === "rechecking" && !relendo
            ? null
            : op.reason,
        connection: op.connection_id,
        content: op.content,
        seal,
        expired,
        checking: relendo || (status === "uncertain" && conferindo.has(id)),
        can_repropose: false,
        repropose_from: null,
        expires_at: seal ? new Date(Date.parse(op.proposed_at) + VALIDADE_MS).toISOString() : null,
      };
    },
    montar: (dados) => dados,
  };

  const semUso = () => {
    throw new Error("A operação nasce de uma proposta.");
  };

  interface Regras<Campos> {
    campos: z.ZodType<Campos>;
    jaCumprido?: ComandoLocal["jaCumprido"];
    impedimento: (
      campos: Campos,
      vendo: ReturnType<typeof vista>,
      op: OperacaoNoMac,
    ) => { code: string; message: string } | null;
    atualizar: (
      escrita: EscritaDaArea,
      id: string,
      op: OperacaoNoMac,
      alteracao: AlteracaoDaArea,
    ) => void;
  }

  function comando<Campos>(regras: Regras<Campos>): ComandoLocal {
    return {
      operacao: "editar",
      campos: regras.campos as NonNullable<ComandoLocal["campos"]>,
      ...(regras.jaCumprido && { jaCumprido: regras.jaCumprido }),
      impedimento(leitura, id, campos, { agora }) {
        const op = operacao(leitura, id)?.campos;
        if (!op) return { code: "nao_encontrado", message: "Essa ação não existe mais." };
        return regras.impedimento(regras.campos.parse(campos), vista(leitura, id, op, agora), op);
      },
      entidade: {
        tipo: TIPOS.operacao,
        ler(leitura, id, { agora }) {
          const registro = operacao(leitura, id);
          if (!registro) return null;
          const { status, seal, expired, relendo } = vista(leitura, id, registro.campos, agora);
          return {
            versao: registro.versao,
            campos: { status, seal, expired, relendo },
            alteradoEm: registro.campos.changed_at,
            canal: registro.campos.changed_channel,
          };
        },
        atualizar(escrita, id, alteracao) {
          const op = operacao(escrita, id)?.campos;
          if (op) regras.atualizar(escrita, id, op, alteracao);
        },
        inserir: semUso,
        remover: semUso,
      },
    };
  }

  const invalido = (message: string) => ({ code: "invalido", message });

  const comandos = {
    confirmarOperacao: comando({
      campos: z.strictObject({
        status: z.literal("confirmed"),
        seal: z.string().max(100),
        expired: z.literal(false),
      }),
      impedimento: ({ seal }, vendo) =>
        vendo.status === "proposed" && !vendo.expired && vendo.seal === seal
          ? null
          : invalido("Confira de novo antes de confirmar."),
      atualizar(escrita, id, op, { agora, canal, versao }) {
        confirmadas.add(id);
        deps.agendar(0, ganchos.acordar);
        const mudanca = { status: "confirmed", confirmed_at: agora, channel: canal } as const;
        mudar(escrita, id, op, { ...mudanca, reason: null }, agora, { canal, versao });
      },
    }),
    cancelarOperacao: comando({
      campos: z.strictObject({ status: z.literal("canceled") }),
      jaCumprido: (atual) => atual.campos.status === "canceled",
      impedimento: (_campos, vendo) =>
        vendo.status === "proposed" ? null : invalido("Essa ação não pode mais ser cancelada."),
      atualizar(escrita, id, op, { agora, canal, versao }) {
        const mudanca = { status: "canceled", finished_at: agora, reason: null } as const;
        mudar(escrita, id, op, mudanca, agora, { canal, versao });
      },
    }),
    encerrarOperacao: comando({
      campos: z.strictObject({ status: z.literal("done") }),
      jaCumprido: (atual) => atual.campos.status === "done",
      impedimento: (_campos, vendo) =>
        vendo.status === "manual_review" ? null : invalido("Essa ação não está em revisão."),
      atualizar(escrita, id, op, { agora, canal, versao }) {
        const mudanca = { status: "done", finished_at: agora, next_check_at: null } as const;
        mudar(escrita, id, op, { ...mudanca, reason: "closed_by_person" }, agora, {
          canal,
          versao,
        });
      },
    }),
    // O ClickUp não diz até quando um pedido sem resposta ainda grava: propor de novo nunca vale.
    reproporOperacao: comando({
      campos: z.strictObject({ status: z.literal("proposed") }),
      jaCumprido: (atual) => atual.campos.status === "proposed",
      impedimento: (_campos, vendo, op) =>
        vendo.status !== "manual_review"
          ? invalido("Essa ação não está em revisão.")
          : op.reason === "account_disconnected"
            ? { code: "sem_permissao", message: "A conta foi desligada antes de confirmarmos." }
            : { code: "ainda_pode_concluir", message: "O ClickUp ainda pode concluir esta ação." },
      atualizar: semUso,
    }),
    conferirOperacaoDeNovo: comando({
      campos: z.strictObject({ expired: z.literal(false) }),
      // Já está relendo: pedir outra vez não recomeça.
      jaCumprido: (atual) => atual.campos.relendo === true,
      impedimento: () => null,
      atualizar(escrita, id, op, { agora, canal, versao }) {
        const devolver = op.status === "confirmed" && venceu(op, agora);
        const proposta = devolver || op.status === "proposed";
        let mudanca: Partial<OperacaoNoMac> = {};
        if (devolver) {
          confirmadas.delete(id);
          mudanca = { status: "proposed", reason: "confirmation_expired", proposed_at: agora };
        }
        // A publicação é relida na origem antes de a confirmação voltar a valer.
        if (proposta && publica(op.kind)) mudanca = { ...mudanca, reason: "rechecking" };
        else if (proposta) mudanca = { ...mudanca, proposed_at: agora };
        mudar(escrita, id, op, mudanca, agora, { canal, versao });
        deps.agendar(0, ganchos.acordar);
      },
    }),
  };

  const conectorDe = (uso: Uso, permitido: boolean) =>
    deps.conectores.criarConector({
      transportar: uso.chamada.transportar,
      async comAcesso(_titular, _conexao, usar) {
        if (!permitido) return false;
        // Quem acrescenta a chave ao pedido é o Swift: aqui vai só um lugar marcado.
        await usar("-");
        return true;
      },
    });

  function concluir(escrita: EscritaDaArea, id: string, op: OperacaoNoMac, agora: Instante) {
    const mudanca = { status: "done", finished_at: agora, next_check_at: null } as const;
    mudar(escrita, id, op, { ...mudanca, reason: null }, agora);
    ganchos.aoConcluir(escrita, op);
  }

  const duvida = (agora: Instante) =>
    ({ status: "uncertain", uncertain_at: agora, next_check_at: agora }) as const;

  /** `naoSaiu`: nada que grava deixou este Mac, e a pessoa pode confirmar de novo. */
  function registrarResposta(
    escrita: EscritaDaArea,
    id: string,
    op: OperacaoNoMac,
    resposta: RespostaExterna | null,
    naoSaiu: "sem_chave" | "sem_resposta" | null,
  ) {
    const agora = deps.agora();
    const enviando = op.status === "executing";
    const propor = (reason: string, content = op.content) =>
      mudar(escrita, id, op, { status: "proposed", reason, content }, agora);
    const recusar = (reason: string) =>
      mudar(escrita, id, op, { status: "refused", reason, finished_at: agora }, agora);
    if (naoSaiu === "sem_chave") return void recusar("no_permission");
    if (naoSaiu) return void propor("no_response");
    if (!resposta) return void mudar(escrita, id, op, duvida(agora), agora);
    switch (resposta.situacao) {
      case "feito":
        return concluir(escrita, id, op, agora);
      case "versao_mudou": {
        const content = op.content && {
          ...op.content,
          observed_version: resposta.versao,
          changes: op.content.changes.map((mudanca) => {
            if (!(mudanca.field in resposta.atual)) return mudanca;
            const atual = resposta.atual[mudanca.field] ?? null;
            return publica(op.kind)
              ? { ...mudanca, after: atual, previous: mudanca.after }
              : { ...mudanca, before: atual, previous: mudanca.before };
          }),
        };
        return void propor("version_changed", content);
      }
      case "limite_de_uso":
        return void propor(resposta.semResposta ? "no_response" : "rate_limited");
      case "recusado":
        return void (enviando ? recusar(resposta.motivo) : propor(resposta.motivo));
      case "nao_enviado":
        return void recusar("rejected");
      case "sem_permissao":
        return void (enviando ? recusar("no_permission") : propor("no_permission"));
    }
  }

  async function executar(acesso: AcessoDaArea, uso: Uso, id: string): Promise<Desfecho> {
    try {
      const preparado = await acesso.transacao((escrita) => {
        const op = operacao(escrita, id)?.campos;
        if (op?.status !== "confirmed") return null;
        const agora = deps.agora();
        if (!confirmadas.delete(id) || venceu(op, agora)) {
          const volta = { status: "proposed", reason: "confirmation_expired" } as const;
          mudar(escrita, id, op, volta, agora);
          return null;
        }
        emVoo.add(id);
        // Fica gravado antes da chamada: se o app fechar agora, isto vira dúvida, não reenvio.
        const chamado = { status: "executing", called_at: agora } as const;
        return {
          op: mudar(escrita, id, op, chamado, agora),
          permitido: podeAlterar(escrita, op.connection_id),
        };
      });
      if (!preparado) return { situacao: "seguir" };
      const { op, permitido } = preparado;
      let resposta: RespostaExterna | null = null;
      try {
        resposta = await conectorDe(uso, permitido).executar(pedidoDe(id, op), uso.pedido.sinal);
      } catch {
        // A exceção não traz o motivo; a porta guardou o que se sabe.
      }
      const { falha, podeTerGravado } = uso.chamada;
      const naoSaiu =
        !podeTerGravado && (falha || !resposta)
          ? falha === "sem_chave"
            ? "sem_chave"
            : "sem_resposta"
          : null;
      await acesso.transacao((escrita) => {
        const atual = operacao(escrita, id)?.campos;
        const emAndamento = atual?.status === "executing" || atual?.status === "uncertain";
        if (atual && emAndamento && atual.revision === op.revision)
          registrarResposta(escrita, id, atual, resposta, naoSaiu);
      });
      if (falha) return { situacao: falha === "sem_chave" ? "sem_chave" : "sem_resposta" };
      if (resposta?.situacao === "limite_de_uso")
        return resposta.semResposta
          ? { situacao: "sem_resposta" }
          : { situacao: "aguardar", segundos: resposta.esperarSegundos };
      if (resposta?.situacao === "sem_permissao" && permitido) {
        const identidade = await deps.conectores.lerIdentidade(uso.pedido);
        if (identidade.situacao === "revogada") return { situacao: "revogada" };
      }
      return { situacao: "seguir" };
    } finally {
      emVoo.delete(id);
    }
  }

  async function conferir(acesso: AcessoDaArea, uso: Uso, id: string): Promise<Desfecho> {
    try {
      const preparado = await acesso.transacao((leitura) => {
        const op = operacao(leitura, id)?.campos;
        if (op?.status !== "uncertain") return null;
        conferindo.add(id);
        return { op, permitido: Boolean(conta(leitura, op.connection_id)) };
      });
      if (!preparado) return { situacao: "seguir" };
      const { op, permitido } = preparado;
      let conferencia: Conferencia | null = null;
      try {
        conferencia = await conectorDe(uso, permitido).conferir(pedidoDe(id, op), uso.pedido.sinal);
      } catch {
        // Conferência que falhou não prova nada.
      }
      // Sem rede ou sem chave, a conferência não conta: ela nem chegou ao ClickUp.
      const { falha } = uso.chamada;
      if (falha) return { situacao: falha === "sem_chave" ? "sem_chave" : "sem_resposta" };
      await acesso.transacao((escrita) => {
        const atual = operacao(escrita, id)?.campos;
        if (atual?.status !== "uncertain" || atual.revision !== op.revision) return;
        const agora = deps.agora();
        if (conferencia?.situacao === "encontrado") return concluir(escrita, id, atual, agora);
        const checks = atual.checks + 1;
        const espera = ESPERAS_DA_CONFERENCIA_MS[checks - 1];
        mudar(
          escrita,
          id,
          atual,
          espera === undefined
            ? { status: "manual_review", checks, next_check_at: null }
            : {
                checks,
                next_check_at: instante(new Date(Date.parse(agora) + espera).toISOString()),
              },
          agora,
        );
      });
      return { situacao: "seguir" };
    } finally {
      conferindo.delete(id);
    }
  }

  async function reler(acesso: AcessoDaArea, uso: Uso, id: string): Promise<Desfecho> {
    const preparado = await acesso.transacao((leitura) => {
      const op = operacao(leitura, id)?.campos;
      if (op?.status !== "proposed" || op.reason !== "rechecking") return null;
      return { op, permitido: podeAlterar(leitura, op.connection_id) };
    });
    if (!preparado) return { situacao: "seguir" };
    const { op, permitido } = preparado;
    let resposta: RespostaExterna | null = null;
    try {
      const conector = conectorDe(uso, permitido);
      resposta = (await conector.revalidar?.(pedidoDe(id, op), uso.pedido.sinal)) ?? null;
    } catch {
      // Sem releitura não há o que confirmar.
    }
    await acesso.transacao((escrita) => {
      const atual = operacao(escrita, id)?.campos;
      if (atual?.status !== "proposed" || atual.revision !== op.revision) return;
      const agora = deps.agora();
      if (resposta?.situacao === "feito")
        mudar(escrita, id, atual, { reason: null, proposed_at: agora }, agora);
      else if (resposta?.situacao === "versao_mudou") {
        const { atual: naOrigem, versao } = resposta;
        const content = atual.content && {
          ...atual.content,
          observed_version: versao,
          changes: atual.content.changes.map((mudanca) =>
            mudanca.field in naOrigem
              ? { ...mudanca, after: naOrigem[mudanca.field] ?? null, previous: mudanca.after }
              : mudanca,
          ),
        };
        const mudanca = { reason: "version_changed", content, proposed_at: agora };
        mudar(escrita, id, atual, mudanca, agora);
      } else if (resposta?.situacao === "sem_permissao" || resposta?.situacao === "recusado") {
        const reason = resposta.situacao === "recusado" ? resposta.motivo : "no_permission";
        mudar(escrita, id, atual, { status: "refused", reason, finished_at: agora }, agora);
      } else {
        const limite = resposta?.situacao === "limite_de_uso" && !resposta.semResposta;
        const reason = limite && !uso.chamada.falha ? "rate_limited" : "no_response";
        mudar(escrita, id, atual, { reason }, agora);
      }
    });
    return { situacao: uso.chamada.falha === "sem_chave" ? "sem_chave" : "seguir" };
  }

  /** Depois de várias falhas do armazém: o que esperava sai do "andando". */
  const desistir = (id: string) => (acesso: AcessoDaArea) =>
    acesso.transacao((escrita) => {
      const op = operacao(escrita, id)?.campos;
      if (!op) return;
      const agora = deps.agora();
      if (op.status === "executing") mudar(escrita, id, op, duvida(agora), agora);
      else if (op.status === "confirmed" || op.reason === "rechecking")
        mudar(escrita, id, op, { status: "proposed", reason: "no_response" }, agora);
    });

  const fonte: Fonte = (leitura, { id: conexao }) => {
    const agora = deps.agora();
    const minhas = todos<OperacaoNoMac>(leitura, TIPOS.operacao)
      .filter((op) => op.campos.connection_id === conexao && !TERMINAIS.includes(op.campos.status))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const passo = (id: string, fazer: (acesso: AcessoDaArea, uso: Uso) => Promise<Desfecho>) => ({
      alvo: id,
      fazer,
      desistir: desistir(id),
    });

    const orfa = minhas.find((op) => op.campos.status === "executing" && !emVoo.has(op.id));
    if (orfa)
      return passo(orfa.id, async (acesso) => {
        await desistir(orfa.id)(acesso);
        return { situacao: "seguir" };
      });
    const confirmada = minhas.find((op) => op.campos.status === "confirmed");
    if (confirmada) return passo(confirmada.id, (a, uso) => executar(a, uso, confirmada.id));

    for (const { id, campos } of minhas) {
      if (campos.status !== "uncertain" || !campos.next_check_at) continue;
      const falta = Date.parse(campos.next_check_at) - Date.parse(agora);
      if (falta <= 0) return passo(id, (a, uso) => conferir(a, uso, id));
      const marca = `${id}:${campos.next_check_at}`;
      if (!marcadas.has(marca)) {
        marcadas.add(marca);
        deps.agendar(falta, ganchos.acordar);
      }
    }
    const relida = minhas.find(
      ({ campos }) =>
        campos.status === "proposed" && campos.reason === "rechecking" && publica(campos.kind),
    );
    return relida ? passo(relida.id, (a, uso) => reler(a, uso, relida.id)) : null;
  };

  return {
    consultas: { detalheDaOperacao: detalheDaOperacao as ConsultaLocal },
    comandos,
    fonte,

    /** Grava uma proposta: nada sai daqui sem a confirmação. */
    propor(
      escrita: EscritaDaArea,
      id: string,
      proposta: Pick<OperacaoNoMac, "kind" | "connection_id"> & { content: ConteudoDaOperacao },
      agora: Instante,
      canal: string,
    ) {
      const op: OperacaoNoMac = {
        ...proposta,
        status: "proposed",
        reason: null,
        revision: 1,
        channel: null,
        changed_channel: canal,
        changed_at: agora,
        proposed_at: agora,
        confirmed_at: null,
        called_at: null,
        uncertain_at: null,
        next_check_at: null,
        checks: 0,
        finished_at: null,
      };
      gravar(escrita, TIPOS.operacao, id, op, 1);
    },

    /** As operações de um tipo que ainda não terminaram. */
    emAberto(leitura: LeituraDaArea, tipo: TipoDeOperacao, agora: Instante) {
      return todos<OperacaoNoMac>(leitura, TIPOS.operacao).flatMap(({ id, campos }) =>
        campos.kind === tipo && !TERMINAIS.includes(campos.status) && campos.content
          ? [
              {
                id,
                conta: campos.connection_id,
                alvo: campos.content.target,
                situacao: vista(leitura, id, campos, agora).status,
              },
            ]
          : [],
      );
    },

    /**
     * Desconectar: o que não saiu é cancelado; o que saiu sem resposta fica para a pessoa ver, e
     * os dois deixam de mostrar o que era da conta.
     */
    desligarConexao(escrita: EscritaDaArea, conexao: string, agora: Instante) {
      for (const { id, campos } of todos<OperacaoNoMac>(escrita, TIPOS.operacao)) {
        if (campos.connection_id !== conexao || TERMINAIS.includes(campos.status)) continue;
        confirmadas.delete(id);
        const saiu = ["executing", "uncertain", "manual_review"].includes(campos.status);
        mudar(
          escrita,
          id,
          campos,
          saiu
            ? {
                status: "manual_review",
                reason: "account_disconnected",
                content: semNomes(campos),
                next_check_at: null,
              }
            : { status: "canceled", reason: "account_disconnected", finished_at: agora },
          agora,
        );
      }
    },
  };
}
export type Operacoes = ReturnType<typeof criarOperacoesLocais>;
