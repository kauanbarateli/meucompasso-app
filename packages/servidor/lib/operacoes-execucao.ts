/**
 * A execução e a conferência, pela fila. O "em andamento" é confirmado no banco antes de o
 * provedor ser chamado, e nenhuma transação fica aberta durante a chamada: processo morto em
 * qualquer ponto encontra a operação em andamento ou incerta, e daí só se confere.
 */

import { createHash } from "node:crypto";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { Conector, PedidoExterno, RespostaExterna } from "@app/conectores/operacao";
import type { Banco } from "../banco.ts";
import {
  agendar,
  type Contexto,
  EsperarAntes,
  type Ler,
  type Transacao,
  travarContadorDeMudancas,
} from "../modulo.ts";
import type { TrabalhoComDesistencia } from "./desistencia.ts";
import { travar } from "./fila.ts";
import {
  ausenciaProva,
  esperaDaConferencia,
  fimDoEfeito,
  impedimentoDoEnvio,
  LIMITES_DE_OPERACAO,
} from "./operacoes-regras.ts";
import {
  avisarSituacao,
  devolverConfirmada,
  type Estado,
  efeitoAte,
  gravarAbandono,
  type Linha,
  lerOperacao,
  MODULO,
  saltar,
  situacaoDe,
  TIPO,
} from "./operacoes-tabela.ts";
import type { PosseDoTrabalho, RecebeAPosse } from "./posse.ts";

export interface FontesDaExecucao {
  /** O banco da fila: cada passo abre a própria transação curta. */
  banco: Pick<Banco, "comoPessoa">;
  conectores: readonly Conector[];
  ids: GeradorDeIds;
  relogio: (banco: Transacao) => Promise<Instante>;
  prazoDaChamadaMs: number;
  aoConcluir?(
    contexto: Contexto,
    operacao: { id: Id; tipo: string; conta: Id; alvo: string },
  ): Promise<void>;
  aoMudarDeSituacao?(contexto: Contexto, operacao: { id: Id; situacao: Estado }): Promise<void>;
}

/** Quem pede o trabalho, com o relógio da fila, o mesmo que decide a hora de cada um. */
type NaFila = Omit<Contexto, "banco">;

const depois = (instante: Instante, ms: number) => new Date(Date.parse(instante) + ms);

const marca = (agora: Instante) => ({ changed_at: agora, changed_channel: "trabalho" });

/** Lançado antes de gravar: o trabalho não conclui, e outra tentativa cuida da confirmada. */
class SemPosseParaEnviar extends Error {
  override readonly name = "SemPosseParaEnviar";
}

/**
 * A prova do efeito é de uma conta do app, uma conta conectada, um destino, uma operação e uma
 * revisão: os identificadores sozinhos se repetem entre contas. Vai resumida, para a origem não
 * receber o que não precisa.
 */
const chaveDe = (linha: Linha, { target, destination }: NonNullable<Linha["content"]>) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        linha.owner_id,
        linha.connection_id,
        target,
        destination,
        linha.id,
        linha.revision,
      ]),
    )
    .digest("base64url");

const pedidoDe = (linha: Linha): PedidoExterno => {
  const conteudo = linha.content as NonNullable<Linha["content"]>;
  return {
    chave: chaveDe(linha, conteudo),
    tipo: linha.kind,
    titular: linha.owner_id,
    conta: linha.connection_id,
    alvo: conteudo.target,
    mudancas: conteudo.changes.map(({ field, before, after }) => ({
      campo: field,
      antes: before,
      depois: after,
    })),
    versaoObservada: conteudo.observed_version,
    chamadoEm: linha.called_at?.toISOString() ?? null,
  };
};

interface Passo {
  linha: Linha;
  conector: Conector;
  /** Quando foi decidido: para a conferência, o momento em que ela foi feita. */
  agora: Instante;
}

export function criarExecucao(
  fontes: FontesDaExecucao,
): Omit<TrabalhoComDesistencia<void>, "preparar"> & RecebeAPosse<void> {
  const { banco, relogio, prazoDaChamadaMs } = fontes;
  const conectores = new Map(fontes.conectores.map((c) => [c.provedor, c]));

  /** Até quando pode haver uma chamada no ar, contando o registro do desfecho. */
  const prazoDe = (agora: Instante) =>
    depois(agora, prazoDaChamadaMs + LIMITES_DE_OPERACAO.folgaDaChamadaMs);

  const conectorDe = (linha: Linha) => {
    const conector = conectores.get(linha.provider);
    if (!conector) throw new Error("Provedor sem conector.");
    return conector;
  };

  const emTransacao = <T>(naFila: NaFila, fazer: (contexto: Contexto) => Promise<T>) =>
    banco.comoPessoa(naFila.titular, (transacao) => fazer({ ...naFila, banco: transacao }));

  /** Como `emTransacao`, avisando na mesma transação em que pé a operação ficou. */
  const andar = <T>(naFila: NaFila, id: Id, fazer: (contexto: Contexto) => Promise<T>) =>
    emTransacao(naFila, async (contexto) => {
      // Na ordem dos comandos da pessoa, o contador antes das linhas, para a fila não os cruzar.
      await travarContadorDeMudancas(contexto);
      const feito = await fazer(contexto);
      await avisarSituacao(contexto, id, fontes.aoMudarDeSituacao);
      return feito;
    });

  /** O provedor pode não voltar nunca: quem chama desiste, e a resposta fica perdida. */
  async function chamar<T>(fazer: (sinal: AbortSignal) => Promise<T>): Promise<T | undefined> {
    const sinal = AbortSignal.timeout(prazoDaChamadaMs);
    const desistencia = new Promise<never>((_, recusar) => {
      sinal.addEventListener("abort", () => recusar(sinal.reason), { once: true });
    });
    try {
      return await Promise.race([fazer(sinal), desistencia]);
    } catch {
      // A mensagem do erro pode repetir o que a pessoa escreveu: não vai a lugar nenhum.
      return undefined;
    }
  }

  const agendarConferencia = (contexto: Contexto, linha: Linha, para: Date) =>
    agendar(contexto, {
      id: fontes.ids.novo(),
      modulo: MODULO,
      tipo: TIPO,
      entidade: linha.id,
      conta: linha.connection_id,
      para: para.toISOString() as Instante,
    });

  /** Lido antes do salto: o que termina apaga o conteúdo. */
  async function concluida(contexto: Contexto, linha: Linha) {
    if (!linha.content) return;
    await fontes.aoConcluir?.(contexto, {
      id: linha.id,
      tipo: linha.kind,
      conta: linha.connection_id,
      alvo: linha.content.target,
    });
  }

  async function ficarIncerta(contexto: Contexto, linha: Linha, agora: Instante) {
    const primeira = new Date(contexto.agora);
    const saltou = await saltar(contexto, linha.id, "executing", {
      ...marca(agora),
      status: "uncertain",
      uncertain_at: agora,
      next_check_at: primeira,
      claim_until: null,
    });
    if (saltou) await agendarConferencia(contexto, linha, primeira);
  }

  /**
   * Quando vence a posse, se ela ainda for deste executor. Trava o trabalho até o fim da
   * transação, e vem antes de travar a operação, na mesma ordem da fila.
   */
  async function venceAMinha(contexto: Contexto, posse: PosseDoTrabalho | undefined) {
    if (!posse) return null;
    const minha = await travar(contexto.banco, posse, await relogio(contexto.banco));
    return minha ? posse.venceEm : null;
  }

  /** Numa transação curta: o que esta vez do trabalho tem de fazer lá fora, se tiver. */
  async function decidir(contexto: Contexto, id: Id, posse: PosseDoTrabalho | undefined) {
    const posseVenceEm = await venceAMinha(contexto, posse);
    const linha = await lerOperacao(contexto, id, true);
    if (!linha) return null;
    const agora = await relogio(contexto.banco);

    if (linha.status === "proposed" && linha.reason === "rechecking") {
      return { acao: "revalidar" as const, linha, conector: conectorDe(linha), agora };
    }
    if (linha.status === "confirmed") {
      const conector = conectorDe(linha);
      const impede = impedimentoDoEnvio({
        linha,
        revisao: linha.revision,
        gravadaEm: null,
        posseVenceEm,
        agora,
        chamadaMs: prazoDaChamadaMs,
      });
      // Quem não tem a posse com folga não grava nada.
      if (impede === "posse") throw new SemPosseParaEnviar();
      if (impede === "prazo") {
        // Fila atrasada: volta sem chamar, pelo único caminho do diagrama.
        await devolverConfirmada(contexto, id, marca(agora), { reason: "confirmation_expired" });
        return null;
      }
      const saltou = await saltar(contexto, id, "confirmed", {
        ...marca(agora),
        status: "executing",
        called_at: agora,
        // Com os prazos deste momento e o relógio do banco: ninguém mais refaz a soma.
        effect_until: fimDoEfeito(agora, conector.gravaAteMs, prazoDaChamadaMs),
        claim_until: prazoDe(agora),
      });
      return saltou ? { acao: "executar" as const, linha, conector, agora } : null;
    }
    if (linha.status === "executing") {
      const resta = (linha.claim_until as Date).getTime() - Date.parse(agora);
      // Alguém ainda pode estar esperando o provedor.
      if (resta > 0) throw new EsperarAntes(Math.ceil(resta / 1000));
      // Quem chamou morreu, ou não conseguiu registrar. Chamar de novo, nunca.
      await ficarIncerta(contexto, linha, agora);
      return null;
    }
    if (linha.status === "uncertain") {
      // Outro trabalho já está marcado para a próxima conferência.
      if (Date.parse(contexto.agora) < (linha.next_check_at as Date).getTime()) return null;
      const conector = conectorDe(linha);
      // Marca que há uma conferência no ar, para a tela dizer isso só enquanto for verdade.
      await saltar(contexto, id, "uncertain", { ...marca(agora), claim_until: prazoDe(agora) });
      return { acao: "conferir" as const, linha, conector, agora };
    }
    return null;
  }

  /**
   * Logo antes de enviar, relê tudo com as linhas travadas: processo que congela depois de gravar
   * "em andamento" acorda quando a operação já pode ter outra revisão, ou o trabalho outro dono.
   * Entre esta conferência e o envio sobra uma janela que só o provedor fecharia.
   */
  async function podeChamar(naFila: NaFila, passo: Passo, posse: PosseDoTrabalho | undefined) {
    const { linha: chamada, agora: gravadaEm } = passo;
    // Só lê, e por isso não espera o contador: esperando, o que não saiu viraria "a conferir".
    const impede = await emTransacao(naFila, async (contexto) => {
      const posseVenceEm = await venceAMinha(contexto, posse);
      const linha = await lerOperacao(contexto, chamada.id, true);
      if (!linha) return "operacao" as const;
      const agora = await relogio(contexto.banco);
      const achado = impedimentoDoEnvio({
        linha,
        revisao: chamada.revision,
        gravadaEm,
        posseVenceEm,
        agora,
        chamadaMs: prazoDaChamadaMs,
      });
      return achado ?? true;
    });
    if (impede === true) return true;
    // Nada saiu, e o "em andamento" é dele: quem decide o que houve é a conferência.
    if (impede !== "operacao") {
      await andar(naFila, chamada.id, async (contexto) => {
        const linha = await lerOperacao(contexto, chamada.id, true);
        if (linha?.revision !== chamada.revision) return;
        await ficarIncerta(contexto, linha, await relogio(contexto.banco));
      });
    }
    return false;
  }

  /**
   * Outra gravação da pessoa pode segurar a trava além do prazo, ou pode faltar conexão. A
   * resposta do provedor só existe aqui, na memória: grava de novo, uma vez, sem chamar outra vez.
   */
  async function insistir(gravar: () => Promise<unknown>) {
    try {
      await gravar();
    } catch (erro) {
      const { code } = erro as { code?: unknown };
      if (code !== "55P03" && code !== "53300") throw erro;
      await gravar();
    }
  }

  async function executar(naFila: NaFila, passo: Passo, posse: PosseDoTrabalho | undefined) {
    const { linha: chamada, conector } = passo;
    if (!(await podeChamar(naFila, passo, posse))) return;
    const resposta = await chamar((sinal) => conector.executar(pedidoDe(chamada), sinal));

    await insistir(() =>
      andar(naFila, chamada.id, async (contexto) => {
        const linha = await lerOperacao(contexto, chamada.id, true);
        // Outra revisão é outra decisão da pessoa: esta resposta não fala dela.
        if (!linha || linha.revision !== chamada.revision) return;
        const de = linha.status;
        if (de !== "executing" && de !== "uncertain") return;
        const agora = await relogio(contexto.banco);
        const mudar = (dados: Record<string, unknown>) =>
          saltar(contexto, linha.id, de, { ...marca(agora), ...dados });
        const voltar = (reason: string, dados: Record<string, unknown> = {}) =>
          mudar({ status: "proposed", proposed_at: agora, reason, ...dados });

        switch (resposta?.situacao) {
          case "feito":
            if (await mudar({ status: "done", finished_at: agora, reason: null })) {
              await concluida(contexto, linha);
            }
            break;
          case "versao_mudou": {
            const conteudo = linha.content as NonNullable<Linha["content"]>;
            const publicacao = linha.kind === "comentario.criar" || linha.kind === "tarefa.criar";
            const changes = conteudo.changes.map((mudanca) => {
              if (publicacao)
                return Object.hasOwn(resposta.atual, mudanca.field)
                  ? {
                      ...mudanca,
                      after: resposta.atual[mudanca.field] ?? null,
                      previous: mudanca.after,
                    }
                  : mudanca;
              return {
                ...mudanca,
                before: resposta.atual[mudanca.field] ?? null,
                previous: mudanca.before,
              };
            });
            await voltar("version_changed", {
              content: JSON.stringify({ ...conteudo, changes, observed_version: resposta.versao }),
            });
            break;
          }
          case "limite_de_uso":
            await voltar(resposta.semResposta ? "no_response" : "rate_limited");
            break;
          case "recusado":
            if (de === "uncertain") await voltar(resposta.motivo);
            else await mudar({ status: "refused", finished_at: agora, reason: resposta.motivo });
            break;
          case "nao_enviado":
            if (de === "executing")
              await mudar({
                status: "refused",
                finished_at: agora,
                reason:
                  resposta.motivo === "anexo_indisponivel"
                    ? "attachment_unavailable"
                    : "invalid_message",
              });
            break;
          case "sem_permissao":
            if (de === "uncertain") await voltar("no_permission");
            else await mudar({ status: "refused", finished_at: agora, reason: "no_permission" });
            break;
          default:
            if (de === "executing") await ficarIncerta(contexto, linha, agora);
        }
      }),
    );
  }

  /** Confere a origem fora de transação e devolve a proposta sem realizar escrita externa. */
  async function revalidar(naFila: NaFila, { linha: original, conector }: Passo) {
    const resultado = conector.revalidar
      ? await chamar(
          (sinal) => conector.revalidar?.(pedidoDe(original), sinal) as Promise<RespostaExterna>,
        )
      : undefined;
    await andar(naFila, original.id, async (contexto) => {
      const linha = await lerOperacao(contexto, original.id, true);
      if (
        linha?.status !== "proposed" ||
        linha.reason !== "rechecking" ||
        linha.revision !== original.revision
      )
        return;
      const agora = await relogio(contexto.banco);
      const dados = { ...marca(agora) };
      if (resultado?.situacao === "feito") {
        await saltar(contexto, linha.id, "proposed", {
          ...dados,
          reason: null,
          proposed_at: agora,
        });
      } else if (resultado?.situacao === "versao_mudou" && linha.content) {
        const changes = linha.content.changes.map((mudanca) =>
          Object.hasOwn(resultado.atual, mudanca.field)
            ? { ...mudanca, after: resultado.atual[mudanca.field] ?? null, previous: mudanca.after }
            : mudanca,
        );
        await saltar(contexto, linha.id, "proposed", {
          ...dados,
          reason: "version_changed",
          proposed_at: agora,
          content: JSON.stringify({
            ...linha.content,
            changes,
            observed_version: resultado.versao,
          }),
        });
      } else if (resultado?.situacao === "sem_permissao" || resultado?.situacao === "recusado") {
        await saltar(contexto, linha.id, "proposed", {
          ...dados,
          status: "refused",
          finished_at: agora,
          reason: resultado.situacao === "sem_permissao" ? "no_permission" : resultado.motivo,
        });
      } else {
        const pediu = resultado?.situacao === "limite_de_uso" && !resultado.semResposta;
        const reason = pediu ? "rate_limited" : "no_response";
        await saltar(contexto, linha.id, "proposed", { ...dados, reason });
      }
    });
  }

  async function conferir(naFila: NaFila, { linha: conferida, conector, agora: feitaEm }: Passo) {
    const conferencia = await chamar((sinal) => conector.conferir(pedidoDe(conferida), sinal));

    await andar(naFila, conferida.id, async (contexto) => {
      const linha = await lerOperacao(contexto, conferida.id, true);
      // `checks` mudou: outra conferência já foi contada.
      if (linha?.status !== "uncertain" || linha.checks !== conferida.checks) return;
      if (linha.revision !== conferida.revision) return;
      const agora = await relogio(contexto.banco);
      const mudar = (dados: Record<string, unknown>) =>
        saltar(contexto, linha.id, "uncertain", { ...marca(agora), claim_until: null, ...dados });
      const ate = efeitoAte(linha);

      if (conferencia?.situacao === "encontrado") {
        if (await mudar({ status: "done", finished_at: agora, reason: null })) {
          await concluida(contexto, linha);
        }
        return;
      }
      const naoAchou = conferencia?.situacao === "nada_mudou";
      if (naoAchou && ausenciaProva(ate, feitaEm)) {
        await mudar({ status: "proposed", proposed_at: agora, reason: "not_applied" });
        return;
      }
      // Um milissegundo além do fim, para a conferência já poder provar.
      const falta =
        naoAchou && ate !== null && Number.isFinite(ate) ? ate + 1 - Date.parse(agora) : 0;
      const feitas = linha.checks + 1;
      const espera = esperaDaConferencia(feitas, falta);
      if (espera === null) {
        await mudar({ status: "manual_review", checks: feitas, next_check_at: null });
        return;
      }
      const para = depois(contexto.agora, espera);
      await mudar({ checks: feitas, next_check_at: para });
      await agendarConferencia(contexto, linha, para);
    });
  }

  return {
    async preparar({ id }, ler: Ler, posse?: PosseDoTrabalho) {
      const naFila = await ler(async ({ titular, fuso, agora }) => ({ titular, fuso, agora }));
      const passo = await andar(naFila, id, (contexto) => decidir(contexto, id, posse));
      if (passo?.acao === "executar") await executar(naFila, passo, posse);
      else if (passo?.acao === "revalidar") await revalidar(naFila, passo);
      else if (passo) await conferir(naFila, passo);
    },
    // Também na falha e na desistência, o contador antes do trabalho e da operação, como em
    // `andar` e nos comandos da pessoa; senão a desistência e um comando se esperam.
    antesDaPosse: travarContadorDeMudancas,
    // Cada desfecho já foi gravado: o provedor não pode depender de o trabalho ser concluído.
    async gravar() {},
    async desistir(contexto, { id }) {
      const linha = await lerOperacao(contexto, id, true);
      if (!linha) return;
      const agora = await relogio(contexto.banco);
      if (linha.status === "proposed" && linha.reason === "rechecking") {
        await saltar(contexto, linha.id, "proposed", { ...marca(agora), reason: "no_response" });
        return;
      }
      // Já decidida, ou outro trabalho ainda vai cuidar dela.
      if (situacaoDe(linha) === linha.status) return;
      await gravarAbandono(contexto, linha, marca(agora), agora);
      await avisarSituacao(contexto, id, fontes.aoMudarDeSituacao);
    },
  };
}
