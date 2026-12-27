/** A conferência recebe linhas em memória: CSV e OFX usam a mesma leitura de dados reais. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { type LinhaDoExtrato, preverExtrato } from "../dominio.ts";
import { contasDoTitular } from "./leitura.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { contasBancariasDoTitular, lancamentosDoTitular } from "./razao.ts";
import { tabelas } from "./tabelas.ts";

/** Nenhuma linha é guardada; dados ocultos não saem do serviço. */
export async function conferirLinhasDoExtrato(
  contexto: Contexto,
  conta: Id,
  linhas: readonly LinhaDoExtrato[],
) {
  if (linhas.length > 5000) throw new Error("Extrato tem mais de 5.000 linhas.");
  const bancaria = await contasBancariasDoTitular(contexto, conta);
  if (!bancaria.length) return null;
  const preferencia = await preferenciaDeValores(contexto);
  if (preferencia.oculto) return { ...preferencia, linhas: [] };
  const guardadas = await tabelas(contexto)
    .selectFrom("statement_import_rows")
    .select([
      "account_id",
      sql<string>`occurred_on::text`.as("occurred_on"),
      "description",
      "amount_cents",
      "occurrence",
      "entry_id",
    ])
    .where("owner_id", "=", contexto.titular)
    .where("account_id", "=", conta)
    .where("reverted_at", "is", null)
    .execute();
  const jaVinculados = new Set(guardadas.map(({ entry_id }) => entry_id).filter(Boolean));
  const lancamentos = await lancamentosDoTitular(contexto);
  const contas = await contasDoTitular(contexto);
  return {
    ...preferencia,
    linhas: preverExtrato(conta, linhas, {
      // A confirmação está desligada: só é preciso indicar se existe uma opção.
      maximoDeVinculos: 1,
      importadas: guardadas.map((linha) => ({
        conta: linha.account_id,
        dia: linha.occurred_on,
        descricao: linha.description,
        centavos: linha.amount_cents,
        repeticao: linha.occurrence,
      })),
      vinculos: [
        ...lancamentos
          .filter(
            (linha) =>
              linha.conta === conta &&
              linha.tipo !== "transferencia" &&
              !jaVinculados.has(linha.id),
          )
          .map((linha) => ({
            id: linha.id,
            tipo: "lancamento" as const,
            dia: linha.dia,
            centavos: linha.tipo === "saida" ? -linha.valor : linha.valor,
            version: linha.version,
          })),
        ...contas
          .filter((linha) => linha.pagaEm === null)
          .map((linha) => ({
            id: linha.id,
            tipo: "conta_a_pagar" as const,
            dia: linha.vencimento,
            centavos: linha.sentido === "pagar" ? -linha.valorCadastrado : linha.valorCadastrado,
            version: linha.version,
          })),
      ],
    }).map((linha) =>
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
