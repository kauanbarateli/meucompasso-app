import type pg from "pg";

/** Só idade e contagem saem da função restrita do banco; nenhuma chave é retornada. */
export async function idadeDaCopia(conexao: Pick<pg.Client, "query">, agora: Date) {
  const { rows } = await conexao.query<{ oldest_at: Date | null; changes: string }>(
    "SELECT oldest_at, changes FROM recovery.copy_backlog()",
  );
  const resultado = rows[0];
  if (!resultado) throw new Error("O banco não informou a idade da cópia.");
  const contagem = Number(resultado.changes);
  if (!Number.isSafeInteger(contagem) || contagem < 0 || !Number.isFinite(agora.getTime())) {
    throw new Error("A medição da cópia é inválida.");
  }
  if (!resultado.oldest_at) {
    if (contagem !== 0) throw new Error("O banco informou mudanças sem instante.");
    return { idadeMs: null, contagem };
  }
  const instante = new Date(resultado.oldest_at).getTime();
  if (!Number.isFinite(instante) || contagem === 0)
    throw new Error("A medição da cópia é inválida.");
  return { idadeMs: Math.max(0, agora.getTime() - instante), contagem };
}
