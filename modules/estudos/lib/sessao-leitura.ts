/** Leitura compartilhada pelos comandos e pelo replanejamento, sempre sob o titular. */
import type { Canal, Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
export type LinhaDeSessao = {
  id: string;
  version: number;
  state: string;
  changed_at: Date;
  changed_channel: Canal;
};
export async function sessoesDaConta(contexto: Contexto) {
  return (
    await sql<LinhaDeSessao>`SELECT id, version, state, changed_at, changed_channel FROM study_sessions WHERE owner_id = ${contexto.titular} ORDER BY id`.execute(
      contexto.banco,
    )
  ).rows;
}
