/**
 * A exclusão efetiva de uma conta (LG-02, ADR 0070). É um trabalho retomável com a etapa
 * gravada: anotar fora do banco, revogar nos provedores, apagar os módulos, o serviço e, por
 * último, a conta e a identidade. Cada etapa pode repetir sem estrago, e nenhuma fala com alguém
 * de fora com transação aberta.
 */

import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { fuso, type Instante } from "@app/base/tempo";
import type { RegistroDeExclusoes } from "@app/conectores/exclusoes";
import { sql } from "kysely";
import { type Banco, SemExclusaoAberta, transacaoDaExclusao } from "./banco.ts";
import { descreverFalha, type RegistrarDiagnostico } from "./lib/diagnostico.ts";
import { apagarAcesso, lembrarCodigosDaConta } from "./lib/exclusao-de-identidade.ts";
import { lerReferencias, ordemDaExclusao, RAIZ_DA_CONTA } from "./lib/ordem-da-exclusao.ts";
import type { Contexto, LeitorDeConta, ModuloNoServidor, Transacao } from "./modulo.ts";

export { lerReferencias, ordemDaExclusao, RAIZ_DA_CONTA };

/** Sem resposta do provedor, a revogação é tentada por este prazo e a exclusão termina. */
export const DIAS_DE_REVOGACAO = 7;
const PRAZO_DA_REVOGACAO_MS = DIAS_DE_REVOGACAO * 24 * 60 * 60 * 1000;
/** Quem tomou a vez e morreu a perde depois disto. */
const VEZ_MS = 5 * 60 * 1000;
const ESPERA_DA_REVOGACAO_MS = 60_000;
const ESPERA_DA_FALHA_MS = 5 * 60 * 1000;
/** Passado este tempo, o passo não toma outra conta. */
const PASSO_MS = 20_000;

export type Etapa = "marcador" | "revogacoes" | "modulos" | "servico" | "conta";
/** A conta separada há 30 dias (MC03-03) sai sem os sete dias. */
export type MotivoDaExclusao = "separacao";

export interface FontesDaEliminacao {
  banco: Pick<Banco, "comoExecutor">;
  conta: LeitorDeConta;
  modulos: readonly ModuloNoServidor[];
  relogio: Relogio;
  ids: GeradorDeIds;
  registrar: RegistrarDiagnostico;
  /** Sem ele nenhuma exclusão abre e nada é apagado: uma restauração traria a conta de volta. */
  registroDeExclusoes?: RegistroDeExclusoes;
}

interface Pedido {
  titular: Id;
  etapa: Etapa;
  desde: Date;
  versao: number;
  /** Identifica a exclusão nos registros sem dizer de quem ela é. */
  rastro: string;
}

/** Outro executor tomou a vez: este não grava mais nada. */
class VezPerdida extends Error {}

const depois = (agora: Instante, ms: number) => new Date(Date.parse(agora) + ms).toISOString();

export function criarEliminacao(fontes: FontesDaEliminacao) {
  const { banco, relogio } = fontes;

  function anotar(pedido: Pick<Pedido, "rastro">, etapa: Etapa, codigo: string, inicio: number) {
    return (erro?: unknown, titular?: Id) =>
      fontes.registrar(
        {
          evento: "trabalho",
          arquivo: "trabalhos.ts",
          nome: `exclusao_${etapa}`,
          canal: "trabalho",
          codigo,
          duracao_ms: Math.round(performance.now() - inicio),
          request_id: pedido.rastro,
          ...(erro !== undefined && { falha: descreverFalha(erro) }),
        },
        titular,
      );
  }

  /** A transação da conta em exclusão, que só vale enquanto a vez for desta execução. */
  function naConta<T>(
    pedido: Pedido,
    papel: "app_person" | "app_eraser",
    trabalho: (contexto: Contexto) => Promise<T>,
  ) {
    let conferida = false;
    return transacaoDaExclusao(
      banco,
      pedido.titular,
      papel,
      async (transacao) => {
        if (!conferida) throw new VezPerdida();
        const dados = await fontes.conta.ler(transacao, pedido.titular);
        return trabalho({
          banco: transacao,
          titular: pedido.titular,
          fuso: dados?.fuso ?? fuso("Etc/UTC"),
          agora: relogio.agora(),
        });
      },
      {
        async abrir(transacao) {
          const { rows } = await sql`
            SELECT 1 FROM account_erasures
            WHERE owner_id = ${pedido.titular} AND version = ${pedido.versao} FOR UPDATE
          `.execute(transacao);
          conferida = rows.length === 1;
        },
      },
    );
  }

  const passar = async (transacao: Transacao, pedido: Pedido, etapa: Etapa) => {
    await sql`
      UPDATE account_erasures SET stage = ${etapa}
      WHERE owner_id = ${pedido.titular} AND version = ${pedido.versao}
    `.execute(transacao);
  };

  /** Solta a vez e marca quando olhar de novo. */
  const adiar = (pedido: Pedido, ms: number) =>
    banco.comoExecutor(async (transacao) => {
      await sql`
        SELECT public.adiar_exclusao(${pedido.titular}::uuid, ${pedido.versao},
          ${depois(relogio.agora(), ms)}::timestamptz)
      `.execute(transacao);
    });

  /**
   * O que o serviço guarda para a conta, fora dos módulos. Os pais saem depois dos filhos. Os
   * recibos ficam: o gatilho da conta conta a atividade que falta e os apaga (ADR 0038).
   */
  async function apagarDoServico({ banco, titular }: Contexto) {
    const doTitular = sql`WHERE owner_id = ${titular}`;
    for (const tabela of [
      "jobs",
      "change_log",
      "used_identifiers",
      "external_operations",
      "account_export_file_plan",
      "account_export_files",
      "account_exports",
      "draft_keys",
      // O controle de acesso do que é reservado: tentativas, épocas e passes.
      "private_access_attempts",
      "private_access_epochs",
      "private_access_passes",
    ]) {
      await sql`DELETE FROM ${sql.table(tabela)} ${doTitular}`.execute(banco);
    }
    // As chaves vão para a fila de remoção do armazenamento, que repete o que falhar.
    await sql`UPDATE stored_objects
      SET current_key = NULL, current_version_id = NULL, current_sequence = NULL
      ${doTitular}`.execute(banco);
    for (const tabela of ["stored_versions", "stored_keys", "stored_objects", "change_counters"]) {
      await sql`DELETE FROM ${sql.table(tabela)} ${doTitular}`.execute(banco);
    }
  }

  /** Verdadeiro quando não há mais revogação a esperar, ou o prazo dela acabou. */
  async function revogar(pedido: Pedido): Promise<boolean> {
    const vencido = Date.parse(relogio.agora()) - pedido.desde.getTime() >= PRAZO_DA_REVOGACAO_MS;
    let pendente = false;
    for (const modulo of fontes.modulos) {
      const { revogacoes } = modulo;
      if (!revogacoes) continue;
      const inicio = performance.now();
      try {
        if (!(await naConta(pedido, "app_person", revogacoes.preparar))) pendente = true;
      } catch (erro) {
        if (!vencido || erro instanceof VezPerdida) throw erro;
        pendente = true;
        anotar(pedido, "revogacoes", "repetir", inicio)(erro);
      }
    }
    if (pendente && !vencido) return false;
    // Registro sem conteúdo: só que houve revogação que ficou sem resposta.
    if (pendente) anotar(pedido, "revogacoes", "revogacao_abandonada", performance.now())();
    return true;
  }

  /** Faz uma etapa. Devolve a próxima, ou nulo quando não há o que fazer agora. */
  async function passo(pedido: Pedido, etapa: Etapa): Promise<Etapa | null> {
    const inicio = performance.now();
    switch (etapa) {
      case "marcador": {
        const registro = fontes.registroDeExclusoes;
        if (!registro) {
          await adiar(pedido, ESPERA_DA_FALHA_MS);
          anotar(pedido, etapa, "marcador_ausente", inicio)();
          return null;
        }
        await registro.registrar({ kind: "account", owner_id: pedido.titular }, relogio.agora());
        // Os sete dias das revogações começam aqui.
        const comeco = relogio.agora();
        await naConta(pedido, "app_eraser", async ({ banco, titular }) => {
          await sql`
            UPDATE account_erasures SET stage = 'revogacoes', revocation_started_at = ${comeco}
            WHERE owner_id = ${titular} AND version = ${pedido.versao}
          `.execute(banco);
        });
        pedido.desde = new Date(comeco);
        return "revogacoes";
      }
      case "revogacoes": {
        if (!(await revogar(pedido))) {
          await adiar(pedido, ESPERA_DA_REVOGACAO_MS);
          return null;
        }
        await naConta(pedido, "app_eraser", async ({ banco, titular }) => {
          // Nada mais roda na fila desta conta, e a tomada não precisa travar a linha dela.
          await sql`DELETE FROM jobs WHERE owner_id = ${titular}`.execute(banco);
          await passar(banco, pedido, "modulos");
        });
        return "modulos";
      }
      case "modulos": {
        const referencias = await naConta(pedido, "app_eraser", ({ banco }) =>
          lerReferencias(banco),
        );
        for (const modulo of ordemDaExclusao(fontes.modulos, referencias)) {
          await naConta(pedido, "app_eraser", modulo.dadosDaConta.excluirDoTitular);
        }
        await naConta(pedido, "app_eraser", ({ banco }) => passar(banco, pedido, "servico"));
        return "servico";
      }
      case "servico": {
        await naConta(pedido, "app_eraser", async (contexto) => {
          await apagarDoServico(contexto);
          await passar(contexto.banco, pedido, "conta");
        });
        return "conta";
      }
      case "conta": {
        // A conta travada, o que ainda tenha aparecido sai, e a identidade vai junto.
        await naConta(pedido, "app_eraser", async (contexto) => {
          await apagarDoServico(contexto);
          await lembrarCodigosDaConta(contexto.banco, contexto.titular, contexto.agora);
          await sql`SET LOCAL ROLE app_eraser`.execute(contexto.banco);
          await sql`SELECT delete_current_account()`.execute(contexto.banco);
          await apagarAcesso(contexto.banco, contexto.titular, contexto.agora);
        });
        return null;
      }
    }
  }

  async function avancar(pedido: Pedido) {
    let etapa: Etapa | null = pedido.etapa;
    while (etapa) {
      const atual: Etapa = etapa;
      const inicio = performance.now();
      try {
        etapa = await passo(pedido, atual);
      } catch (erro) {
        if (erro instanceof VezPerdida || erro instanceof SemExclusaoAberta) return;
        anotar(pedido, atual, "repetir", inicio)(erro, pedido.titular);
        // Sem conseguir adiar, a vez vence e a conta volta sozinha.
        await adiar(pedido, ESPERA_DA_FALHA_MS).catch(() => {});
        return;
      }
      // Sem titular na última: o registro não fica com referência a uma conta que saiu.
      if (etapa || atual === "conta") {
        anotar(pedido, atual, "ok", inicio)(undefined, etapa ? pedido.titular : undefined);
      }
    }
  }

  const tomar = (titular: Id | null) =>
    banco.comoExecutor(async (transacao) => {
      const agora = relogio.agora();
      const { rows } = await sql<Pedido>`
        SELECT titular, etapa, desde, versao, rastro
        FROM public.tomar_exclusao(${titular}::uuid, ${agora}::timestamptz,
          ${depois(agora, VEZ_MS)}::timestamptz)
      `.execute(transacao);
      return rows[0];
    });

  return {
    /** Abre o que venceu e avança o que estiver na vez. Repetir não faz mal. */
    async executar() {
      if (fontes.registroDeExclusoes) {
        await banco.comoExecutor(async (transacao) => {
          await sql`SELECT public.iniciar_exclusoes_vencidas(${relogio.agora()}::timestamptz)`.execute(
            transacao,
          );
        });
      }
      const ate = performance.now() + PASSO_MS;
      while (performance.now() < ate) {
        const pedido = await tomar(null);
        if (!pedido) return;
        await avancar(pedido);
      }
    },
    /** Exclui sem os sete dias. O que não couber agora termina nos passos do agendador. */
    async excluirAgora(titular: Id, motivo: MotivoDaExclusao) {
      const registro = fontes.registroDeExclusoes;
      if (!registro) throw new Error("Registro de exclusões indisponível.");
      const temConta = await banco.comoExecutor(async (transacao) => {
        await sql`
          SELECT set_config('role', 'app_eraser', true), set_config('app.owner_id', ${titular}, true)
        `.execute(transacao);
        const { rows } = await sql<{ iniciada: boolean }>`
          SELECT public.iniciar_exclusao_atual(${motivo}, ${relogio.agora()}::timestamptz) AS iniciada
        `.execute(transacao);
        return rows[0]?.iniciada === true;
      });
      if (temConta) {
        const pedido = await tomar(titular);
        if (pedido) await avancar(pedido);
        return;
      }
      // Acesso que nunca virou conta: não há o que apagar além da identidade.
      await registro.registrar({ kind: "account", owner_id: titular }, relogio.agora());
      await banco.comoExecutor((transacao) => apagarAcesso(transacao, titular, relogio.agora()));
    },
  };
}
