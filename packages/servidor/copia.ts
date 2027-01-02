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
    configured: boolean;
  }>`
    SELECT oldest_at, changes, protection_enabled, configured
    FROM recovery.copy_backlog() CROSS JOIN recovery.copy_control
    WHERE only_row
  `.execute(banco);
  const linha = resultado.rows[0];
  if (!linha) throw new Error("O estado da cópia não está disponível.");
  const contagem = Number(linha.changes);
  if (!Number.isSafeInteger(contagem) || contagem < 0)
    throw new Error("Contagem da cópia inválida.");
  if (!linha.configured) {
    return {
      ...avaliarCopia(null, false),
      idadeMs: null,
      contagem,
      protecaoLigada: false,
      configurada: false,
    };
  }
  if ((linha.oldest_at === null) !== (contagem === 0))
    throw new Error("Estado da cópia inconsistente.");
  const instante = linha.oldest_at === null ? null : new Date(linha.oldest_at).getTime();
  if (instante !== null && !Number.isFinite(instante))
    throw new Error("Instante da cópia inválido.");
  const diferenca = instante === null ? null : Date.parse(agora) - instante;
  if (diferenca !== null && diferenca < -5_000) throw new Error("Relógio da cópia divergente.");
  const idadeMs = diferenca === null ? null : Math.max(0, diferenca);
  const ligada = linha.configured && linha.protection_enabled;
  const avaliacao = avaliarCopia(linha.configured ? idadeMs : null, ligada);
  return { ...avaliacao, idadeMs, contagem, protecaoLigada: ligada, configurada: linha.configured };
}

export const estadoDaCopia = (banco: Banco, agora: Instante) =>
  banco.comoExecutor((transacao) => estadoDaCopiaNaTransacao(transacao, agora));
