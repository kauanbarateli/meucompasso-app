import { createHash } from "node:crypto";
import type { Desafio } from "@app/conectores/desafio";
import { simularDesafio } from "@app/conectores/simulador-desafio";
import type { Banco } from "@app/servidor/banco";

/** Só o simulador está disponível; ligar isto em produção não fornece proteção real. */
export async function conferirDesafio(
  conexoes: Banco["conexoes"],
  finalidade: "cadastro" | "entrada" | "recuperacao",
  rede: string | null,
  entrada: unknown,
): Promise<{ aceito: true } | { aceito: false; desafio: Desafio }> {
  if (
    process.env.NODE_ENV === "production" ||
    process.env.DESAFIO_SIMULADO !== "sim" ||
    !process.env.RECIBO_CHAVE
  )
    throw new Error("Desafio indisponível.");
  const porta = simularDesafio(process.env.RECIBO_CHAVE);
  const { rows } = await conexoes.query<{ agora: string }>(
    "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS agora",
  );
  const agora = Number(rows[0]?.agora);
  if (!Number.isSafeInteger(agora)) throw new Error("Relógio indisponível.");
  const contexto = `${finalidade}:${rede ?? "desconhecida"}`;
  const tentativa =
    entrada && typeof entrada === "object" ? (entrada as Record<string, unknown>) : {};
  const token = tentativa.token;
  const resposta = tentativa.resposta;
  if (
    typeof token === "string" &&
    token.length <= 256 &&
    typeof resposta === "string" &&
    resposta.length <= 64 &&
    porta.conferir(contexto, token, resposta, agora)
  ) {
    const resumo = createHash("sha256").update(token).digest("base64url");
    await conexoes.query(
      "DELETE FROM identity.used_challenge WHERE proof_hash IN (" +
        "SELECT proof_hash FROM identity.used_challenge WHERE expires_at < clock_timestamp() LIMIT 100)",
    );
    const gravada = await conexoes.query(
      "INSERT INTO identity.used_challenge (proof_hash, expires_at)" +
        " VALUES ($1, clock_timestamp() + interval '5 minutes') ON CONFLICT DO NOTHING",
      [resumo],
    );
    if (gravada.rowCount) return { aceito: true };
  }
  return { aceito: false, desafio: porta.emitir(contexto, agora) };
}
