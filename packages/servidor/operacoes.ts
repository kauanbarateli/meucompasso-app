/**
 * Operação externa confirmada (ADR 0020 e 0027): tudo o que sai para um serviço de fora é
 * proposto, confirmado pela pessoa, executado uma vez e, na dúvida, conferido na origem.
 *
 * Quem decide o salto é o servidor, com troca atômica a partir do estado esperado, e o banco
 * recusa o que o diagrama não tem. Confirmar, cancelar e encerrar são comandos do caminho único.
 */
import { createHmac } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { fuso, type Instante, instante } from "@app/base/tempo";
import type { Conector } from "@app/conectores/operacao";
import { sql } from "kysely";
import { z } from "zod";
import type { Banco } from "./banco.ts";
import { inventarioDasOperacoes } from "./inventario.ts";
import { canonico } from "./lib/canonico.ts";
import { criarExecucao } from "./lib/operacoes-execucao.ts";
import { ausenciaProva, horaParaDizer, LIMITES_DE_OPERACAO } from "./lib/operacoes-regras.ts";
import {
  avisarSituacao,
  type Conteudo,
  devolverConfirmada,
  ESTADOS,
  type Estado,
  efeitoAte,
  gravarAbandono,
  type Linha,
  lerOperacao,
  MODULO,
  momento,
  operacoesDe,
  relendo,
  saltar,
  situacaoDe,
  TABELA,
  TIPO,
  venceu,
} from "./lib/operacoes-tabela.ts";
import { Recusa } from "./lib/recusa.ts";
import { abaixo } from "./lib/versao.ts";
import {
  agendar,
  type Canal,
  type Comando,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  definirServidor,
  type Entidade,
  type ModuloDeclarado,
  type Transacao,
  travarContadorDeMudancas,
} from "./modulo.ts";

export {
  ausenciaProva,
  esperaDaConferencia,
  fimDoEfeito,
  horaParaDizer,
  impedimentoDoEnvio,
  LIMITES_DE_OPERACAO,
  noPrazoDeInicio,
  propostaVenceu,
} from "./lib/operacoes-regras.ts";
export type { Conteudo, Estado } from "./lib/operacoes-tabela.ts";

const texto = (maximo: number) => z.string().min(1).max(maximo);
const valorNaOrigem = z.string().max(50_000).nullable();

const CONTEUDO = z.strictObject({
  service: texto(100),
  service_article: z.enum(["o", "a"]).optional(),
  title: texto(500),
  action: texto(40),
  /** Como a pessoa reconhece a conta. */
  account: texto(200),
  /** O identificador na origem, e como a pessoa o reconhece. */
  target: texto(500),
  destination: texto(500),
  changes: z
    .array(
      z.strictObject({
        field: texto(100),
        before: valorNaOrigem,
        after: valorNaOrigem,
        /** O que a pessoa via antes, quando a origem mudou. */
        previous: valorNaOrigem.optional(),
      }),
    )
    .min(1)
    .max(20),
  consequence: texto(500),
  undoable: z.boolean(),
  /** A versão que a origem tinha quando o "antes" foi lido. */
  observed_version: z.string().max(200).nullable(),
}) satisfies z.ZodType<Conteudo>;

export interface Proposta {
  id: Id;
  /** Como "tarefa.alterar". Vai para o histórico e para o diagnóstico. */
  tipo: string;
  provedor: string;
  /** A conta conectada. */
  conta: Id;
  conteudo: Conteudo;
}

export interface FontesDasOperacoes {
  /** O banco da fila, para os passos da execução. */
  banco: Pick<Banco, "comoPessoa">;
  /** Um por provedor. */
  conectores: readonly Conector[];
  /** A chave do resumo que prende a confirmação ao conteúdo. */
  chave: string;
  ids: GeradorDeIds;
  /**
   * O relógio das operações. Sem um, vale o do banco, o mesmo para todos os processos; o
   * teste passa um que ele controla.
   */
  relogio?: (banco: Transacao) => Promise<Instante>;
  prazoDaChamadaMs?: number;
  /**
   * A origem confirmou a mudança: quem guarda uma cópia do que mudou pede a releitura. Roda na
   * transação que grava o desfecho.
   */
  aoConcluir?(contexto: Contexto, operacao: OperacaoConcluida): Promise<void>;
  /** Tipos em que a pessoa pode encerrar a conferência afirmando que não houve efeito. */
  podeEncerrarSemEfeito?(tipo: string): boolean;
  aoConcluirManualmente?(contexto: Contexto, operacao: OperacaoConcluida): Promise<void>;
}

export interface Operacoes {
  modulo: ModuloDeclarado;
  /** Na transação de quem propõe. Nada sai antes de a pessoa confirmar. */
  propor(contexto: Contexto, proposta: Proposta): Promise<void>;
  /** As que ainda não terminaram, de um tipo: quem propôs mostra o que está pendente. */
  emAberto(contexto: Contexto, tipo: string): Promise<OperacaoEmAberto[]>;
  /** A pessoa retira um campo de uma proposta e recebe outra para conferir. */
  proporSemCampo(
    contexto: Contexto,
    pedido: { original: Id; versao: number; nova: Id; tipo: string; campo: string; canal: Canal },
  ): Promise<boolean>;
  /** Uma operação do titular, em que pé está. Nulo: não existe. */
  situacao(contexto: Contexto, id: Id): Promise<{ estado: Estado; mudadaEm: Instante } | null>;
  /** Cancela a que ainda espera a confirmação. Falso: já não esperava. */
  desistir(contexto: Contexto, id: Id): Promise<boolean>;
  /**
   * Quem propõe se inscreve para gravar o desfecho. É avisado na transação de cada passo,
   * inclusive o que para em conferência, e pode ouvir a mesma situação de novo.
   */
  observar(avisar: AoMudarDeSituacao): void;
  /** Conta a quem propôs uma mudança feita fora desta porta, na mesma transação. */
  avisarQuemPropos: AvisarQuemPropos;
}

export interface MudancaDeOperacao {
  id: Id;
  situacao: Estado;
  /** Cancelada porque a conta foi desligada: não há como preparar de novo. */
  contaDesligada?: boolean;
}

export type AoMudarDeSituacao = (contexto: Contexto, operacao: MudancaDeOperacao) => Promise<void>;

/** O mesmo aviso, para quem muda a operação fora da porta e não tem o fuso, como a desconexão. */
export type AvisarQuemPropos = (
  contexto: Pick<Contexto, "banco" | "titular" | "agora">,
  operacao: MudancaDeOperacao,
) => Promise<void>;

export interface OperacaoConcluida {
  id: Id;
  tipo: string;
  conta: Id;
  alvo: string;
}

export interface OperacaoEmAberto {
  id: Id;
  conta: Id;
  alvo: string;
  situacao: Exclude<Estado, "done" | "canceled" | "refused">;
}

async function relogioDoBanco(banco: Transacao): Promise<Instante> {
  const { rows } = await sql<{ agora: Date }>`SELECT clock_timestamp() AS agora`.execute(banco);
  return instante((rows[0] as { agora: Date }).agora.toISOString());
}

/** Só a pessoa decide o que sai: o assistente e os agentes propõem. */
function exigirPessoa(canal: Canal) {
  if (canal !== "web" && canal !== "mac") throw new Recusa("sem_permissao");
}

export function criarOperacoes(fontes: FontesDasOperacoes): Operacoes {
  const relogio = fontes.relogio ?? relogioDoBanco;
  const observadores: AoMudarDeSituacao[] = [];
  const aoMudarDeSituacao: AoMudarDeSituacao = async (contexto, operacao) => {
    for (const avisar of observadores) await avisar(contexto, operacao);
  };
  const avisar = (contexto: Contexto, id: Id) => avisarSituacao(contexto, id, aoMudarDeSituacao);

  /**
   * Conta, destino, efeito e versão observada, presos a esta operação, a este titular e a esta
   * revisão: a confirmação de uma coisa não serve para outra, nem duas vezes.
   */
  const resumo = (linha: Linha) =>
    createHmac("sha256", fontes.chave)
      .update(
        canonico({
          operation: linha.id,
          owner: linha.owner_id,
          revision: linha.revision,
          kind: linha.kind,
          provider: linha.provider,
          connection: linha.connection_id,
          content: linha.content,
        }),
      )
      .digest("base64url");

  const entidade: Entidade = {
    tipo: TIPO,
    async ler(contexto, id) {
      const linha = await lerOperacao(contexto, id, true);
      if (!linha) return null;
      const { status, seal, expired } = vistaDe(linha, await relogio(contexto.banco));
      return {
        versao: linha.version,
        campos: { status, seal, expired },
        alteradoEm: momento(linha.changed_at) as Instante,
        canal: linha.changed_channel,
      };
    },
    async inserir() {
      // A proposta nasce de `propor`, não de um comando do cliente.
      throw new Recusa("invalido");
    },
    async atualizar(contexto, id, { versao, campos, canal }) {
      const linha = (await lerOperacao(contexto, id)) as Linha;
      const agora = await relogio(contexto.banco);
      // A fila desistiu sem gravar o salto: grava antes da decisão, sem a versão andar por isso.
      const vale = situacaoDe(linha);
      if (vale !== linha.status) {
        const antes = { version: linha.version, changed_at: agora, changed_channel: canal };
        await gravarAbandono(contexto, linha, antes, agora);
        linha.status = vale;
      }
      const marca = { version: versao, changed_at: agora, changed_channel: canal };
      const exigir = async (de: Estado, dados: Record<string, unknown>) => {
        if (!(await saltar(contexto, id, de, { ...marca, ...dados }))) throw new Recusa("invalido");
      };
      /** Já está onde o comando queria: só a versão anda. */
      const repetir = () => exigir(linha.status, {});
      const para = campos.status as Estado | undefined;

      if (para === "confirmed") {
        exigirPessoa(canal);
        // O comando já comparou o resumo. Aqui vale de novo, para quem mandar outro valor visto.
        if (
          linha.status !== "proposed" ||
          relendo(linha) ||
          resumo(linha) !== campos.seal ||
          venceu(linha, agora)
        ) {
          throw new Recusa("invalido");
        }
        await exigir("proposed", {
          status: "confirmed",
          confirmed_at: agora,
          channel: canal,
          reason: null,
        });
        await agendar(contexto, {
          id: fontes.ids.novo(),
          modulo: MODULO,
          tipo: TIPO,
          entidade: id,
          conta: linha.connection_id,
        });
      } else if (para === "canceled") {
        if (linha.status === "canceled") return repetir();
        if (linha.status === "manual_review" && fontes.podeEncerrarSemEfeito?.(linha.kind)) {
          exigirPessoa(canal);
          // As duas transições são atômicas: não há proposta visível nem novo envio.
          await exigir("manual_review", {
            status: "proposed",
            proposed_at: agora,
            reason: "proposed_again",
          });
        }
        await exigir("proposed", { status: "canceled", finished_at: agora, reason: null });
      } else if (para === "done") {
        exigirPessoa(canal);
        if (linha.status === "done") return repetir();
        await exigir("manual_review", {
          status: "done",
          finished_at: agora,
          reason: "closed_by_person",
        });
        if (linha.content)
          await fontes.aoConcluirManualmente?.(contexto, {
            id: linha.id,
            tipo: linha.kind,
            conta: linha.connection_id,
            alvo: linha.content.target,
          });
      } else if (para === "proposed") {
        exigirPessoa(canal);
        if (linha.reason === "account_disconnected") throw new Recusa("sem_permissao");
        if (linha.status === "proposed") return repetir();
        await exigir("manual_review", {
          status: "proposed",
          proposed_at: agora,
          reason: "proposed_again",
        });
      } else {
        await conferirDeNovo(contexto, linha, marca, agora);
      }
      await avisar(contexto, id);
    },
    async remover() {
      throw new Recusa("invalido");
    },
  };

  /** A pessoa voltou a olhar: a validade recomeça, e a confirmação de antes não vale. */
  async function conferirDeNovo(
    contexto: Contexto,
    linha: Linha,
    marca: Record<string, unknown>,
    agora: Instante,
  ) {
    if (linha.status === "confirmed" && venceu(linha, agora)) {
      // Confirmada que a fila não levou. Volta pelo único caminho do diagrama, sem chamar.
      await devolverConfirmada(contexto, linha.id, marca, {
        proposed_at: agora,
        reason: "confirmation_expired",
      });
      if (
        linha.provider !== "clickup" ||
        !["comentario.criar", "tarefa.criar"].includes(linha.kind)
      )
        return;
      const devolvida = await lerOperacao(contexto, linha.id);
      if (!devolvida) throw new Recusa("invalido");
      linha = devolvida;
    }
    if (
      linha.status === "proposed" &&
      linha.provider === "clickup" &&
      ["comentario.criar", "tarefa.criar"].includes(linha.kind)
    ) {
      // Já há quem releia. Se o trabalho morreu, este pedido agenda outro.
      if (relendo(linha)) return;
      if (!(await saltar(contexto, linha.id, "proposed", { ...marca, reason: "rechecking" })))
        throw new Recusa("invalido");
      await agendar(contexto, {
        id: fontes.ids.novo(),
        modulo: MODULO,
        tipo: TIPO,
        entidade: linha.id,
        conta: linha.connection_id,
      });
      return;
    }
    const renovacao = linha.status === "proposed" ? { proposed_at: agora } : {};
    await saltar(contexto, linha.id, linha.status, { ...marca, ...renovacao });
  }

  const editar = (campos: z.ZodType<Record<string, unknown>>): Comando => ({
    operacao: "editar",
    entidade,
    soNoAplicativo: true,
    capacidadeDoAplicativo: "operacoes.confirmar",
    // Assistente, agente e Timbro propõem; quando tentam decidir, a resposta é que não podem.
    recusaDita: true,
    campos,
  });

  const prazoDaChamadaMs = fontes.prazoDaChamadaMs ?? LIMITES_DE_OPERACAO.chamadaMs;

  /**
   * Se dá para propor de novo o que está a conferir. Enquanto o provedor ainda pode concluir a
   * chamada que saiu, propor outra arrisca fazer duas vezes: vale a mesma soma do "nada mudou".
   */
  function reproposicaoDe(linha: Linha, agora: Instante) {
    if (linha.reason === "account_disconnected") return { pode: false, desde: null };
    const ate = efeitoAte(linha);
    const pode = ausenciaProva(ate, agora);
    const desde =
      pode || ate === null || !Number.isFinite(ate)
        ? null
        : instante(new Date(ate + 1).toISOString());
    return { pode, desde };
  }

  const repropor: ComandoComImpedimento = {
    ...editar(z.object({ status: z.literal("proposed") })),
    async impedimento(contexto, id) {
      const linha = await lerOperacao(contexto, id);
      if (!linha || situacaoDe(linha) !== "manual_review") return null;
      if (linha.reason === "account_disconnected")
        return { code: "sem_permissao", message: "A conta foi desligada antes de confirmarmos." };
      const agora = await relogio(contexto.banco);
      const { pode, desde } = reproposicaoDe(linha, agora);
      if (pode) return null;
      const quando = desde
        ? ` Você poderá propor de novo a partir ${horaParaDizer(desde, agora, contexto.fuso)}.`
        : "";
      const conteudo = linha.content;
      const servico = conteudo
        ? `${conteudo.service_article === "a" ? "A" : "O"} ${conteudo.service}`
        : "O serviço";
      return {
        code: "ainda_pode_concluir",
        message: `${servico} ainda pode concluir esta ação.${quando}`,
      };
    },
  };

  const comandos = {
    confirmarOperacao: {
      ...editar(
        z.object({
          status: z.literal("confirmed"),
          seal: texto(100),
          expired: z.literal(false),
        }),
      ),
      // O app que não sabe dizer o que vai acontecer não confirma. Só a recusa por versão chega
      // ao app já instalado com a frase de atualizar: a de um recibo ele troca por uma dele.
      async impedimento(contexto, id) {
        const { versaoDoApp } = contexto;
        const linha = versaoDoApp ? await lerOperacao(contexto, id) : null;
        const minimo =
          linha && fontes.conectores.find((c) => c.provedor === linha.provider)?.appMinimo;
        if (versaoDoApp && minimo && abaixo(versaoDoApp, minimo))
          throw new Recusa("app_desatualizado");
        return null;
      },
    } satisfies ComandoComImpedimento,
    cancelarOperacao: editar(z.object({ status: z.literal("canceled") })),
    encerrarOperacao: editar(z.object({ status: z.literal("done") })),
    reproporOperacao: repropor,
    conferirOperacaoDeNovo: editar(z.object({ expired: z.literal(false) })),
  };

  /**
   * Como a operação se apresenta. A confirmada que a fila largou aparece como proposta, sem
   * confirmação e sem resumo: a volta ainda não foi gravada, e só conferir de novo a grava.
   */
  function vistaDe(linha: Linha, agora: Instante) {
    const status = situacaoDe(linha);
    const devolvida = status === "proposed" && linha.status === "confirmed";
    const gravada = status === "proposed" && !devolvida;
    const vale = status === "proposed" || status === "confirmed";
    return {
      status,
      devolvida,
      // Só a proposta gravada tem resumo: confirmar de novo o que já saiu é conflito.
      seal: gravada && !relendo(linha) ? resumo(linha) : null,
      expired: relendo(linha) || devolvida || (vale && venceu(linha, agora)),
    };
  }

  /** O que não é conteúdo: é o histórico mínimo. */
  const resumida = (linha: Linha) => {
    const status = situacaoDe(linha);
    const devolvida = status === "proposed" && linha.status === "confirmed";
    return {
      id: linha.id,
      kind: linha.kind,
      provider: linha.provider,
      channel: devolvida ? null : linha.channel,
      status,
      proposed_at: momento(linha.proposed_at),
      confirmed_at: devolvida ? null : momento(linha.confirmed_at),
      finished_at: momento(linha.finished_at),
    };
  };

  const detalheDaOperacao: Consulta<{ id: string }, object | null> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "operacoes.ler",
    entrada: z.object({ id: z.uuid() }),
    async carregar(contexto, { id }) {
      const linha = await lerOperacao(contexto, identificador(id));
      if (!linha) return null;
      const agora = await relogio(contexto.banco);
      const { status, devolvida, seal, expired } = vistaDe(linha, agora);
      const reproposicao = status === "manual_review" ? reproposicaoDe(linha, agora) : null;
      return {
        ...resumida(linha),
        version: linha.version,
        // A releitura que ficou sem trabalho não é motivo de nada.
        reason: devolvida
          ? "not_applied"
          : linha.reason === "rechecking" && !relendo(linha)
            ? null
            : linha.reason,
        connection: linha.connection_id,
        content: linha.content,
        seal,
        expired,
        // Só enquanto uma conferência roda de verdade; entre as tentativas, é falso.
        checking:
          relendo(linha) ||
          (status === "uncertain" &&
            linha.claim_until !== null &&
            linha.claim_until.getTime() > Date.parse(agora)),
        // O botão de propor de novo só existe quando pode ser usado; até lá, a hora.
        can_repropose: reproposicao?.pode ?? false,
        repropose_from: reproposicao?.desde ?? null,
        expires_at: seal
          ? new Date(linha.proposed_at.getTime() + LIMITES_DE_OPERACAO.validadeMs).toISOString()
          : null,
      };
    },
    montar: (linha) => linha,
  };

  const todas = async (contexto: Contexto) =>
    (await operacoesDe(contexto)
      .orderBy("proposed_at", "desc")
      .orderBy("id", "desc")
      .execute()) as Linha[];

  const historicoDeOperacoes: Consulta<object, Linha[]> = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "operacoes.ler",
    entrada: z.object({}),
    carregar: todas,
    montar: (linhas) => ({ operacoes: linhas.slice(0, 200).map(resumida) }),
  };

  const modulo = definirServidor({
    id: MODULO,
    desativacao: {
      desativavel: false,
      motivo: "O que você confirmou continua sendo conferido.",
      foraDaLista: true,
    },
    inventario: inventarioDasOperacoes,
    rotulosDeCapacidade: {
      "operacoes.ler": "Ler ações em outros serviços",
      "operacoes.confirmar": "Confirmar ações em outros serviços",
    },
    trabalho: criarExecucao({
      banco: fontes.banco,
      conectores: fontes.conectores,
      ids: fontes.ids,
      relogio,
      prazoDaChamadaMs,
      ...(fontes.aoConcluir && { aoConcluir: fontes.aoConcluir }),
      aoMudarDeSituacao,
    }),
    comandos,
    consultas: { detalheDaOperacao, historicoDeOperacoes },
    excluidos: {
      prazoEmDias: LIMITES_DE_OPERACAO.propostaDias,
      async apagarAnteriores(contexto, corte) {
        const { banco, titular } = contexto;
        const agora = await relogio(banco);
        // A confirmada que a fila largou é uma proposta esquecida como as outras.
        const paradas = (await operacoesDe(contexto)
          .where("status", "=", "confirmed")
          .where("proposed_at", "<", corte)
          .execute()) as Linha[];
        // O contador antes das linhas, como nos comandos da pessoa, e só agora: a leitura não trava.
        await travarContadorDeMudancas(contexto);
        const marca = { changed_at: agora, changed_channel: "trabalho" };
        for (const linha of paradas) {
          if (!linha.cuidada) await gravarAbandono(contexto, linha, marca, agora);
        }
        const canceladas = await banco
          .updateTable(TABELA)
          .set({
            status: "canceled",
            reason: "abandoned",
            finished_at: agora,
            version: sql`version + 1`,
          })
          .where("owner_id", "=", titular)
          .where("status", "=", "proposed")
          .where("proposed_at", "<", corte)
          .returning("id")
          .execute();
        // Quem propôs fica sabendo na mesma transação: a confirmada que parou não fica "enviando".
        for (const { id } of canceladas) await avisar(contexto, id as Id);
        const { historicoDias, propostaDias } = LIMITES_DE_OPERACAO;
        const antes = sql`${corte}::timestamptz - make_interval(days => ${historicoDias - propostaDias})`;
        await banco
          .deleteFrom(TABELA)
          .where("owner_id", "=", titular)
          .where("finished_at", "<", antes)
          .execute();
      },
    },
    dadosDaConta: {
      leitura: {
        operacoes: {
          titulo: "Ações em outros serviços",
          arquivo: "acoes-em-servicos",
          campos: {
            id: { rotulo: "Identificador" },
            kind: { rotulo: "Tipo de ação" },
            provider: { rotulo: "Serviço" },
            channel: { rotulo: "Canal" },
            status: {
              rotulo: "Situação",
              codigos: ESTADOS,
              valores: {
                proposed: "Proposta",
                confirmed: "Confirmada",
                canceled: "Cancelada",
                done: "Concluída",
                executing: "Em andamento",
                refused: "Recusada",
                uncertain: "Em conferência",
                manual_review: "A conferir à mão",
              },
            },
            proposed_at: { rotulo: "Proposta em", formato: "instante" },
            confirmed_at: { rotulo: "Confirmada em", formato: "instante" },
            finished_at: { rotulo: "Encerrada em", formato: "instante" },
            content: { rotulo: "Conteúdo" },
          },
        },
      },
      async exportar(contexto) {
        const linhas = await todas(contexto);
        return { operacoes: linhas.map((l) => ({ ...resumida(l), content: l.content })) };
      },
      async excluirDoTitular({ banco, titular }) {
        await banco.deleteFrom(TABELA).where("owner_id", "=", titular).execute();
      },
    },
  });

  return {
    modulo,
    async propor(contexto, proposta) {
      const agora = await relogio(contexto.banco);
      await contexto.banco
        .insertInto(TABELA)
        .values({
          owner_id: contexto.titular,
          id: proposta.id,
          kind: proposta.tipo,
          provider: proposta.provedor,
          connection_id: proposta.conta,
          content: JSON.stringify(CONTEUDO.parse(proposta.conteudo)),
          proposed_at: agora,
          changed_at: agora,
          changed_channel: "trabalho",
        })
        .execute();
    },
    async situacao(contexto, id) {
      const linha = await lerOperacao(contexto, id);
      return linha
        ? { estado: situacaoDe(linha), mudadaEm: momento(linha.changed_at) as Instante }
        : null;
    },
    async desistir(contexto, id) {
      const agora = await relogio(contexto.banco);
      return saltar(contexto, id, "proposed", {
        status: "canceled",
        finished_at: agora,
        reason: null,
        changed_at: agora,
        changed_channel: "trabalho",
      });
    },
    observar(quem) {
      observadores.push(quem);
    },
    avisarQuemPropos: (contexto, operacao) =>
      aoMudarDeSituacao({ fuso: fuso("UTC"), ...contexto }, operacao),
    async emAberto(contexto, tipo) {
      const linhas = (await operacoesDe(contexto)
        .where("kind", "=", tipo)
        .where("status", "not in", ["done", "canceled", "refused"])
        .orderBy("proposed_at", "desc")
        .execute()) as Linha[];
      return linhas.flatMap((linha) =>
        linha.content
          ? [
              {
                id: linha.id,
                conta: linha.connection_id,
                alvo: linha.content.target,
                situacao: situacaoDe(linha) as OperacaoEmAberto["situacao"],
              },
            ]
          : [],
      );
    },
    async proporSemCampo(contexto, pedido) {
      exigirPessoa(pedido.canal);
      const linha = await lerOperacao(contexto, pedido.original, true);
      if (
        !linha ||
        linha.kind !== pedido.tipo ||
        linha.status !== "proposed" ||
        linha.version !== pedido.versao ||
        !linha.content ||
        !linha.content.changes.some((item) => item.field === pedido.campo)
      )
        return false;
      const changes = linha.content.changes.filter((item) => item.field !== pedido.campo);
      if (!changes.length) return false;
      const agora = await relogio(contexto.banco);
      const conteudo = CONTEUDO.parse({ ...linha.content, changes });
      if (
        !(await saltar(contexto, linha.id, "proposed", {
          status: "canceled",
          finished_at: agora,
          reason: null,
          changed_at: agora,
          changed_channel: pedido.canal,
        }))
      )
        return false;
      await contexto.banco
        .insertInto(TABELA)
        .values({
          owner_id: contexto.titular,
          id: pedido.nova,
          kind: linha.kind,
          provider: linha.provider,
          connection_id: linha.connection_id,
          content: JSON.stringify(conteudo),
          proposed_at: agora,
          changed_at: agora,
          changed_channel: pedido.canal,
        })
        .execute();
      await avisar(contexto, linha.id);
      return true;
    },
  };
}

/** Cancela propostas e retira nomes de terceiros das demais operações de uma conexão desligada. */
export async function omitirNomesDaConexao(
  { banco, titular, agora }: Pick<Contexto, "banco" | "titular"> & Partial<Pick<Contexto, "agora">>,
  conexao: Id,
  avisar?: AvisarQuemPropos,
) {
  const { rows: canceladas } = await sql<{ id: Id; finished_at: Date }>`
    UPDATE external_operations SET status = 'canceled', finished_at = clock_timestamp(),
      changed_at = clock_timestamp(), changed_channel = 'trabalho', version = version + 1
    WHERE owner_id = ${titular} AND connection_id = ${conexao} AND provider = 'clickup'
      AND kind IN ('comentario.criar', 'tarefa.criar') AND status = 'proposed'
    RETURNING id, finished_at`.execute(banco);
  for (const { id, finished_at } of canceladas)
    await avisar?.(
      { banco, titular, agora: agora ?? instante(finished_at.toISOString()) },
      { id, situacao: "canceled", contaDesligada: true },
    );
  await sql`UPDATE external_operations SET content = public.omitir_nomes_da_operacao(content),
    changed_at = clock_timestamp(), changed_channel = 'trabalho', version = version + 1
    WHERE owner_id = ${titular} AND connection_id = ${conexao} AND provider = 'clickup'
      AND kind IN ('comentario.criar', 'tarefa.criar') AND status IN ('confirmed', 'executing', 'uncertain', 'manual_review')
      AND content IS NOT NULL AND content IS DISTINCT FROM public.omitir_nomes_da_operacao(content)`.execute(
    banco,
  );
  const momentoDoBanco = agora
    ? agora
    : (await sql<{ momento: Date }>`SELECT clock_timestamp() AS momento`.execute(banco)).rows[0]
        ?.momento;
  if (!momentoDoBanco) throw new Error("Horário da desconexão indisponível.");
  const momento =
    typeof momentoDoBanco === "string" ? momentoDoBanco : instante(momentoDoBanco.toISOString());
  await encerrarOperacoesDaConexao({ banco, titular, agora: momento }, conexao, {
    tipos: ["tarefa.alterar"],
    ...(avisar && { avisar }),
  });
}

/** Apaga o conteúdo das operações dos tipos desligados sem atribuir efeito a uma chamada em voo. */
export async function encerrarOperacoesDaConexao(
  contexto: Pick<Contexto, "banco" | "titular" | "agora">,
  conexao: Id,
  { tipos, avisar }: { tipos: readonly string[]; avisar?: AvisarQuemPropos },
) {
  if (!tipos.length) return;
  const { banco, titular, agora } = contexto;
  const { rows: afetadas } = await sql<{ id: Id }>`
    UPDATE external_operations SET content=CASE WHEN kind = 'tarefa.alterar' AND provider = 'clickup'
      THEN public.limpar_alteracao_clickup(content) ELSE public.limpar_operacao_da_conexao(content) END,
      reason='account_disconnected', changed_at=${agora}, changed_channel='trabalho', version=version+1
    WHERE owner_id=${titular} AND connection_id=${conexao} AND kind = ANY(${tipos}::text[])
      AND status IN ('confirmed','executing','uncertain','manual_review') AND content IS NOT NULL
      AND content IS DISTINCT FROM CASE WHEN kind = 'tarefa.alterar' AND provider = 'clickup'
        THEN public.limpar_alteracao_clickup(content) ELSE public.limpar_operacao_da_conexao(content) END RETURNING id`.execute(
    banco,
  );
  const { rows: canceladas } = await sql<{ id: Id }>`
    UPDATE external_operations SET status='canceled', finished_at=${agora},
      changed_at=${agora}, changed_channel='trabalho', version=version+1
    WHERE owner_id=${titular} AND connection_id=${conexao} AND kind = ANY(${tipos}::text[])
      AND (status='proposed' OR (status='confirmed' AND called_at IS NULL)) RETURNING id`.execute(
    banco,
  );
  for (const { id } of canceladas)
    await avisar?.(contexto, { id, situacao: "canceled", contaDesligada: true });
  await sql`UPDATE external_operations SET status='executing', changed_at=${agora},
      changed_channel='trabalho', version=version+1
    WHERE owner_id=${titular} AND connection_id=${conexao} AND kind = ANY(${tipos}::text[])
      AND status='confirmed' AND called_at IS NOT NULL AND reason='account_disconnected'`.execute(
    banco,
  );
  await sql`UPDATE external_operations SET status='uncertain', uncertain_at=coalesce(uncertain_at, ${agora}),
      claim_until=NULL, changed_at=${agora}, changed_channel='trabalho', version=version+1
    WHERE owner_id=${titular} AND connection_id=${conexao} AND kind = ANY(${tipos}::text[])
      AND status='executing' AND reason='account_disconnected'`.execute(banco);
  await sql`UPDATE external_operations SET status='manual_review', next_check_at=NULL, claim_until=NULL,
      changed_at=${agora}, changed_channel='trabalho', version=version+1
    WHERE owner_id=${titular} AND connection_id=${conexao} AND kind = ANY(${tipos}::text[])
      AND status='uncertain' AND reason='account_disconnected'`.execute(banco);
  if (avisar)
    for (const { id } of afetadas.filter(
      ({ id }) => !canceladas.some((cancelada) => cancelada.id === id),
    ))
      await avisarSituacao({ ...contexto, fuso: fuso("UTC") }, id, avisar);
}
