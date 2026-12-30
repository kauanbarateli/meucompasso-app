/** A conferência recebe linhas em memória: CSV e OFX usam a mesma leitura de dados reais. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import type { OrigemDoVinculo } from "../contrato.ts";
import { pagamentosDosCartoes } from "./cartao-dados.ts";
import {
  type IdentidadeDoOfx,
  LINHAS_DO_EXTRATO,
  type LinhaDoExtrato,
  type PossivelVinculo,
  preverExtrato,
} from "./extrato.ts";
import { contasDoTitular } from "./leitura.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import {
  contasBancariasDoTitular,
  type LancamentoGuardado,
  lancamentosDoTitular,
} from "./razao.ts";
import { tabelas } from "./tabelas.ts";

/**
 * Quantas opções a prévia mostra para cada provável vínculo: as do próprio dia e, à parte, as dos
 * outros. Com poucas no dia, compras iguais mostrariam todas as mesmas.
 */
const OPCOES_DA_PREVIA = { maximoNoDia: 20, maximoDeVinculos: 5 };

/** O que a pessoa lê para escolher: o texto, a conta bancária e de onde veio. */
type OpcaoDeVinculo = PossivelVinculo & {
  description: string | null;
  account_id: string | null;
  origin: OrigemDoVinculo;
};

/**
 * A comparação com o que já existe. Serve à prévia, que só lê, e à confirmação, que a refaz sob a
 * trava do titular. Quem chama já conferiu a conta bancária e os valores ocultos.
 */
export async function compararExtrato(
  contexto: Contexto,
  conta: Id,
  linhas: readonly LinhaDoExtrato[],
  identidadeOfx: IdentidadeDoOfx | undefined,
  limites: { maximoDeVinculos: number; maximoNoDia?: number },
) {
  const mapa = await tabelas(contexto)
    .selectFrom("statement_import_maps")
    .select(["ofx_bank_id", "ofx_branch_id", "ofx_account_id"])
    .where("owner_id", "=", contexto.titular)
    .where("account_id", "=", conta)
    .executeTakeFirst();
  const identidadeConta = !identidadeOfx
    ? undefined
    : !mapa?.ofx_bank_id
      ? ("nao_confirmada" as const)
      : mapa.ofx_bank_id === identidadeOfx.instituicao &&
          mapa.ofx_branch_id === identidadeOfx.agencia &&
          mapa.ofx_account_id === identidadeOfx.conta
        ? ("correspondente" as const)
        : ("divergente" as const);
  const guardadas = await tabelas(contexto)
    .selectFrom("statement_import_rows")
    .select([
      "account_id",
      sql<string>`occurred_on::text`.as("occurred_on"),
      "description",
      "amount_cents",
      "occurrence",
      "entry_id",
      "ofx_bank_id",
      "ofx_branch_id",
      "ofx_account_id",
      "ofx_fitid",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("account_id", "=", conta)
    .where("reverted_at", "is", null)
    .orderBy("occurrence")
    .execute();
  const lancamentos = await lancamentosDoTitular(contexto);
  const contas = await contasDoTitular(contexto);
  const deFatura = new Set(
    (await pagamentosDosCartoes(contexto)).map(({ lancamento }) => lancamento),
  );
  // O que foi pago ou lançado sem dizer de qual conta bancária: o extrato é que vai dizer.
  const semConta = new Set<string>(
    lancamentos
      .filter((linha) => linha.conta === null && linha.tipo !== "transferencia")
      .map((linha) => linha.id),
  );
  // O que outra importação desta conta já contou: se este arquivo não o reconhecer, a opção diz.
  const importados = new Set(guardadas.flatMap(({ entry_id }) => (entry_id ? [entry_id] : [])));
  const origemDoLancamento = (linha: LancamentoGuardado): OrigemDoVinculo => {
    if (importados.has(linha.id)) return "importado";
    if (linha.tipo === "transferencia") return "transferencia";
    return linha.daBaixa || deFatura.has(linha.id) ? "conta_paga" : "lancamento";
  };
  const vinculos: OpcaoDeVinculo[] = [
    ...lancamentos
      .filter(
        (linha) =>
          linha.conta === conta ||
          (linha.tipo === "transferencia" && linha.destino === conta) ||
          semConta.has(linha.id),
      )
      .map((linha) => ({
        id: linha.id,
        tipo: "lancamento" as const,
        dia: linha.dia,
        // A transferência sai de uma conta e entra na outra: o sinal é o de quem importa.
        centavos:
          linha.tipo === "transferencia"
            ? linha.destino === conta
              ? linha.valor
              : -linha.valor
            : linha.tipo === "saida"
              ? -linha.valor
              : linha.valor,
        version: linha.version,
        description: linha.descricao,
        account_id: linha.conta,
        origin: origemDoLancamento(linha),
      })),
    ...contas
      .filter((linha) => linha.pagaEm === null)
      .map((linha) => ({
        id: linha.id,
        tipo: "conta_a_pagar" as const,
        dia: linha.vencimento,
        centavos: linha.sentido === "pagar" ? -linha.valorCadastrado : linha.valorCadastrado,
        version: linha.version,
        description: linha.nome,
        account_id: null,
        origin: "conta_em_aberto" as const,
      })),
  ].sort((a, b) => a.dia.localeCompare(b.dia) || a.id.localeCompare(b.id));
  // Revertida uma parte, sobram buracos na numeração: o que conta é a posição entre as que valem.
  const posicoes = new Map<string, number>();
  const importadas = guardadas.map((linha) => {
    // Só a linha revertida perde o texto, e estas valem.
    const descricao = linha.description ?? "";
    const chave = JSON.stringify([linha.occurred_on, descricao, linha.amount_cents]);
    const repeticao = (posicoes.get(chave) ?? 0) + 1;
    posicoes.set(chave, repeticao);
    return {
      conta: linha.account_id,
      dia: linha.occurred_on,
      descricao,
      centavos: linha.amount_cents,
      repeticao,
      ...(linha.entry_id && { registro: linha.entry_id }),
      ...(linha.ofx_bank_id &&
        linha.ofx_account_id &&
        linha.ofx_fitid && {
          ofx: {
            instituicao: linha.ofx_bank_id,
            agencia: linha.ofx_branch_id,
            conta: linha.ofx_account_id,
            fitid: linha.ofx_fitid,
          },
        }),
    };
  });
  return {
    mapa,
    identidadeConta,
    vinculos,
    /** Os candidatos que ainda não têm conta bancária. */
    semConta,
    /** As linhas que valem, para numerar as novas sem repetir. */
    guardadas,
    linhas: preverExtrato(conta, linhas, {
      ...limites,
      ...(identidadeConta === "correspondente" && identidadeOfx && { identidadeOfx }),
      importadas,
      vinculos,
    }),
  };
}

/** Nenhuma linha é guardada; dados ocultos não saem do serviço. */
export async function conferirLinhasDoExtrato(
  contexto: Contexto,
  conta: Id,
  linhas: readonly LinhaDoExtrato[],
  identidadeOfx?: IdentidadeDoOfx,
) {
  if (linhas.length > LINHAS_DO_EXTRATO) throw new Error("Extrato tem mais de 5.000 linhas.");
  const bancaria = await contasBancariasDoTitular(contexto, conta);
  if (!bancaria.length) return null;
  const preferencia = await preferenciaDeValores(contexto);
  if (preferencia.oculto) return { ...preferencia, linhas: [] };
  const comparado = await compararExtrato(contexto, conta, linhas, identidadeOfx, OPCOES_DA_PREVIA);
  return {
    ...preferencia,
    ...(comparado.identidadeConta && { identidadeConta: comparado.identidadeConta }),
    linhas: comparado.linhas.map((linha) =>
      "erro" in linha
        ? { linha: linha.linha, situacao: linha.situacao, erro: linha.erro }
        : {
            linha: linha.linha,
            situacao: linha.situacao,
            dia: linha.dia,
            descricao: linha.descricao,
            centavos: linha.centavos,
            repeticao: linha.repeticao,
            possiveis: linha.possiveis,
          },
    ),
  };
}
