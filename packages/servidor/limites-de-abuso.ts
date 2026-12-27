import type { Pool } from "pg";

/** A chave só vive no processo durante o pedido e não entra em diagnóstico. */
export async function obterChaveDeRede(conexoes: Pool): Promise<{ dia: string; chave: Buffer }> {
  const { rows } = await conexoes.query<{ dia: string; chave: Buffer }>(
    "SELECT to_char(key_day, 'YYYY-MM-DD') AS dia, secret AS chave FROM identity.network_key_current()",
  );
  const linha = rows[0];
  if (linha?.chave.length !== 32) throw new Error("Chave diária indisponível.");
  return linha;
}

/** 2 pede nova chave quando a data mudou entre a leitura e a contagem. */
export async function contarCadastro(
  conexoes: Pool,
  dia: string,
  rede: string | null,
  limiteDaRede: number,
  limiteGeral: number,
): Promise<"permitido" | "desafio" | "dia_mudou"> {
  if (
    !Number.isSafeInteger(limiteDaRede) ||
    limiteDaRede < 1 ||
    !Number.isSafeInteger(limiteGeral) ||
    limiteGeral < 1 ||
    (rede !== null && !/^[A-Za-z0-9_-]{43}$/.test(rede))
  )
    throw new Error("Limite de cadastro inválido.");
  const { rows } = await conexoes.query<{ resultado: number }>(
    "SELECT identity.count_registration($1::date, $2, $3, $4) AS resultado",
    [dia, rede, limiteDaRede, limiteGeral],
  );
  switch (rows[0]?.resultado) {
    case 0:
      return "permitido";
    case 1:
      return "desafio";
    case 2:
      return "dia_mudou";
    default:
      throw new Error("Contagem de cadastro indisponível.");
  }
}
