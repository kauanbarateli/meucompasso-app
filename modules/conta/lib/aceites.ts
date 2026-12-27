/** O aceite dos textos: que documento, que versão. O instante é o banco que põe. */
import type { Id } from "@app/base/identificadores";
import type { Transacao } from "@app/servidor/modulo";
import { sql } from "kysely";

export interface Aceite {
  documento: string;
  versao: number;
}

/** Devolve só o que foi gravado agora: repetir não grava nem conta de novo. */
export async function gravarAceites(
  banco: Transacao,
  titular: Id,
  textos: Readonly<Record<string, number>>,
): Promise<Aceite[]> {
  const gravados: Aceite[] = [];
  for (const [documento, versao] of Object.entries(textos).sort()) {
    const { rows } = await sql`
      INSERT INTO policy_acceptances (owner_id, document, text_version)
      VALUES (${titular}, ${documento}, ${versao})
      ON CONFLICT DO NOTHING
      RETURNING document`.execute(banco);
    if (rows.length) gravados.push({ documento, versao });
  }
  return gravados;
}
