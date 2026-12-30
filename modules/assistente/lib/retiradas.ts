import { randomUUID } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { RegistroDeExclusoes } from "@app/conectores/exclusoes";
import { agendar, type Trabalho } from "@app/servidor/modulo";
import { sql } from "kysely";

export const EXCLUSAO_DA_CONVERSA = "exclusao_conversa";
export interface RetiradaPreparada {
  tipo: typeof EXCLUSAO_DA_CONVERSA;
  marca: string;
  anotada: boolean;
}

/** Só a chamada ao registro sai da transação. A marca permite repetir após qualquer falha. */
export function trabalhoDeRetiradas(
  registro?: RegistroDeExclusoes,
): Trabalho<RetiradaPreparada | null> {
  return {
    async preparar(alvo, ler) {
      if (alvo.tipo !== EXCLUSAO_DA_CONVERSA) return null;
      const lida = await ler(async ({ banco, titular }) => {
        const { rows } = await sql<{ marca: string; withdrawn_at: Date; recorded_at: Date | null }>`
          SELECT withdrawn_at::text AS marca, withdrawn_at, recorded_at
          FROM assistant_conversation_withdrawals
          WHERE owner_id = ${titular} AND conversation_id = ${alvo.id}`.execute(banco);
        return rows[0] && { titular, ...rows[0] };
      });
      if (!lida) return null;
      let anotada = lida.recorded_at !== null;
      if (!anotada && registro) {
        try {
          await registro.registrar(
            {
              kind: "conversation",
              owner_id: lida.titular,
              conversation_id: alvo.id,
            },
            lida.withdrawn_at.toISOString(),
          );
          anotada = true;
        } catch {
          // A marca no banco continua e a fila tentará novamente.
        }
      }
      return { tipo: EXCLUSAO_DA_CONVERSA, marca: lida.marca, anotada };
    },
    async gravar(contexto, alvo, _acoes, retirada) {
      if (!retirada) return;
      if (!retirada.anotada) {
        await agendar(contexto, {
          id: randomUUID() as Id,
          modulo: "assistente",
          tipo: EXCLUSAO_DA_CONVERSA,
          entidade: alvo.id,
          para: instante(new Date(Date.parse(contexto.agora) + 60 * 60_000).toISOString()),
        });
        return;
      }
      await sql`UPDATE assistant_conversation_withdrawals SET recorded_at = coalesce(recorded_at, ${contexto.agora})
        WHERE owner_id = ${contexto.titular} AND conversation_id = ${alvo.id}
          AND withdrawn_at::text = ${retirada.marca}`.execute(contexto.banco);
    },
  };
}
