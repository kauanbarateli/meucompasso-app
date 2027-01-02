import { createHmac, randomUUID } from "node:crypto";
import type { Banco } from "@app/servidor/banco";

type Vaga = {
  concluir: (titular: string | null) => Promise<void>;
  titularExistente?: string;
  titularAcesso?: string;
};
const semTeto: Vaga = { concluir: async () => {} };

/** Reserva antes da primeira alteração; falha incerta conserva a vaga por segurança. */
export async function reservarCadastro(
  conexoes: Banco["conexoes"],
  emailExistente?: string,
): Promise<Vaga | null> {
  if (process.env.ABUSO_LIMITES_ATIVOS !== "sim") return semTeto;
  const limite = Number(process.env.TETO_CADASTROS_24H ?? "0");
  if (!Number.isSafeInteger(limite) || limite < 0) throw new Error("Teto de cadastro inválido.");
  if (limite === 0) return semTeto;
  const segredo = process.env.RECIBO_CHAVE;
  if (!segredo) throw new Error("Teto de cadastro indisponível.");
  let titularAcesso: string | undefined;
  if (emailExistente) {
    const { rows } = await conexoes.query<{ titular: string | null }>(
      "SELECT identity.email_owner($1) AS titular",
      [emailExistente.trim().toLowerCase()],
    );
    if (rows[0]?.titular) return { ...semTeto, titularExistente: rows[0].titular };
    const acesso = await conexoes.query<{ id: string }>(
      'SELECT id FROM identity."user" WHERE email = $1',
      [emailExistente.trim().toLowerCase()],
    );
    titularAcesso = acesso.rows[0]?.id;
  }
  const id = randomUUID();
  const { rows } = await conexoes.query<{ aceita: boolean }>(
    "SELECT identity.reserve_registration_day($1::uuid, $2) AS aceita",
    [id, limite],
  );
  if (!rows[0]?.aceita) return null;
  return {
    ...(titularAcesso && { titularAcesso }),
    async concluir(titular) {
      const resumo = titular
        ? createHmac("sha256", segredo)
            .update("cadastro-diario/v1\0")
            .update(titular)
            .digest("base64url")
        : null;
      await conexoes.query("SELECT identity.finish_registration_day($1::uuid, $2, $3)", [
        id,
        resumo,
        Boolean(titular),
      ]);
    },
  };
}
