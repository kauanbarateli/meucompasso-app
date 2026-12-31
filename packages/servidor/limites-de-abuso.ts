import { createHmac, randomUUID } from "node:crypto";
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

/** 2 pede nova chave quando a data mudou entre a leitura e a contagem. */
export async function contarRecuperacaoDaRede(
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
    throw new Error("Limite de recuperação por rede inválido.");
  const { rows } = await conexoes.query<{ resultado: number }>(
    "SELECT identity.count_recovery_network($1::date, $2, $3, $4) AS resultado",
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
      throw new Error("Contagem de recuperação por rede indisponível.");
  }
}

export type SujeitoDaSenha = { email: string } | { credencial: string };
export type ReservaDeSenha =
  { situacao: "permitido"; id: string } | { situacao: "espera" | "desafio" | "dia_mudou" };

/** O resumo é separado por uso: nem a conta, nem a credencial, nem a rede bruta vão ao banco. */
export async function reservarTentativaDeSenha(
  conexoes: Pool,
  segredo: string,
  sujeito: SujeitoDaSenha,
  rede: string | null,
  opcoes: { limite: number; agregado: number; resolveu: boolean; dia?: string },
): Promise<ReservaDeSenha> {
  if (
    !segredo ||
    !Number.isSafeInteger(opcoes.limite) ||
    opcoes.limite < 1 ||
    !Number.isSafeInteger(opcoes.agregado) ||
    opcoes.agregado < 1 ||
    (rede !== null && !/^[A-Za-z0-9_-]{43}$/.test(rede))
  )
    throw new Error("Limite de senha inválido.");
  const codigo = (tipo: string, valor: string) =>
    createHmac("sha256", segredo)
      .update(`limite-senha/${tipo}\0`)
      .update(valor)
      .digest("base64url");
  const conta =
    "credencial" in sujeito
      ? codigo("credencial", sujeito.credencial)
      : codigo("conta", sujeito.email.trim().toLowerCase());
  const credencial = "credencial" in sujeito ? conta : null;
  const grupo = codigo("grupo", `${conta}\0${credencial ?? rede ?? "desconhecida"}`);
  const id = randomUUID();
  const { rows } = await conexoes.query<{ resultado: number }>(
    "SELECT identity.reserve_password_attempt($1::uuid, $2, $3, $4, $5, $6, $7, $8::date, $9) AS resultado",
    [
      id,
      conta,
      credencial ? null : rede,
      credencial,
      opcoes.limite,
      opcoes.agregado,
      opcoes.resolveu,
      opcoes.dia ?? null,
      grupo,
    ],
  );
  switch (rows[0]?.resultado) {
    case 0:
      return { situacao: "permitido", id };
    case 1:
      return { situacao: "espera" };
    case 2:
      return { situacao: "desafio" };
    case 3:
      return { situacao: "dia_mudou" };
    default:
      throw new Error("Contagem de senha indisponível.");
  }
}

/** Uma falha imprevista conserva a reserva até vencer: não abre uma passagem sem contagem. */
export async function concluirTentativaDeSenha(
  conexoes: Pool,
  id: string,
  correta: boolean,
  limite = 10,
) {
  await conexoes.query("SELECT identity.finish_password_attempt($1::uuid, $2, $3)", [
    id,
    correta,
    limite,
  ]);
}

/** A ausência de origem tem um teto geral que pede desafio, sem bloquear a conta. */
export async function contarEntradaSemRede(
  conexoes: Pool,
  dia: string,
  limite: number,
): Promise<"permitido" | "desafio" | "dia_mudou"> {
  if (!Number.isSafeInteger(limite) || limite < 1) throw new Error("Limite geral inválido.");
  const { rows } = await conexoes.query<{ resultado: number }>(
    "SELECT identity.count_unknown_login($1::date, $2) AS resultado",
    [dia, limite],
  );
  switch (rows[0]?.resultado) {
    case 0:
      return "permitido";
    case 1:
      return "desafio";
    case 2:
      return "dia_mudou";
    default:
      throw new Error("Contagem geral indisponível.");
  }
}
