import { avaliarCopia } from "@app/base/politica-da-copia";
import type { Instante } from "@app/base/tempo";
import { sql } from "kysely";
import type { Banco } from "./banco.ts";
import type { Transacao } from "./modulo.ts";

/** Só a contagem, o instante e o interruptor atravessam a porta operacional. */
export async function estadoDaCopiaNaTransacao(banco: Transacao, agora: Instante) {
  const resultado = await sql<{
    oldest_at: Date | null;
    changes: string;
    protection_enabled: boolean;
  }>`
    SELECT oldest_at, changes, protection_enabled
    FROM recovery.copy_backlog() CROSS JOIN recovery.copy_control
    WHERE only_row
  `.execute(banco);
  const linha = resultado.rows[0];
  if (!linha) throw new Error("O estado da cópia não está disponível.");
  const contagem = Number(linha.changes);
  if (!Number.isSafeInteger(contagem) || contagem < 0)
    throw new Error("Contagem da cópia inválida.");
  if ((linha.oldest_at === null) !== (contagem === 0))
    throw new Error("Estado da cópia inconsistente.");
  const instante = linha.oldest_at === null ? null : new Date(linha.oldest_at).getTime();
  if (instante !== null && !Number.isFinite(instante))
    throw new Error("Instante da cópia inválido.");
  const diferenca = instante === null ? null : Date.parse(agora) - instante;
  if (diferenca !== null && diferenca < 0) throw new Error("Relógio da cópia divergente.");
  const idadeMs = diferenca;
  const avaliacao = avaliarCopia(idadeMs, linha.protection_enabled);
  return { ...avaliacao, idadeMs, contagem, protecaoLigada: linha.protection_enabled };
}

export const estadoDaCopia = (banco: Banco, agora: Instante) =>
  banco.comoExecutor((transacao) => estadoDaCopiaNaTransacao(transacao, agora));
