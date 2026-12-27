import type pg from "pg";

/** Uma chamada externa possui uma rodada inteira, inclusive a publicação no destino. */
export async function executarUmaRodada(
  conectar: () => Promise<Pick<pg.Client, "query" | "end">>,
  copiar: () => Promise<void>,
): Promise<"executada" | "em_curso"> {
  const conexao = await conectar();
  let possuiTrava = false;
  try {
    const resultado = await conexao.query<{ obtida: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended('recovery.external_copy', 0)) AS obtida",
    );
    possuiTrava = resultado.rows[0]?.obtida === true;
    if (!possuiTrava) return "em_curso";
    await copiar();
    return "executada";
  } finally {
    try {
      if (possuiTrava)
        await conexao.query(
          "SELECT pg_advisory_unlock(hashtextextended('recovery.external_copy', 0))",
        );
    } finally {
      await conexao.end();
    }
  }
}
