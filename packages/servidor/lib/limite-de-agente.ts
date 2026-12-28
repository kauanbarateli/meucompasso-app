/**
 * O limite de chamadas de cada agente, por conta (arquitetura, "Limites de partida"): janelas
 * fixas de um minuto e de um dia, em UTC. A chamada recusada não conta.
 */
import type { Instante } from "@app/base/tempo";
import type { Pool } from "pg";

export const CHAMADAS_DO_AGENTE = { porMinuto: 30, porDia: 1_000 } as const;

const MINUTO = 60_000;
const DIA = 86_400_000;

/** Nulo: a chamada cabe e já foi contada. Número: em quantos segundos tentar de novo. */
export async function contarChamada(
  conexoes: Pick<Pool, "query">,
  quem: { titular: string; cliente: string },
  agora: Instante,
  limites: { porMinuto: number; porDia: number } = CHAMADAS_DO_AGENTE,
): Promise<number | null> {
  const instante = Date.parse(agora);
  const minuto = new Date(instante - (instante % MINUTO)).toISOString();
  const dia = agora.slice(0, 10);
  // Numa instrução só: duas chamadas juntas não passam pela mesma vaga.
  const { rowCount } = await conexoes.query(
    `INSERT INTO identity.agent_call_rate AS r
       (owner_id, client_id, minute_start, minute_calls, day, day_calls)
     VALUES ($1, $2, $3, 1, $4, 1)
     ON CONFLICT (owner_id, client_id) DO UPDATE SET
       minute_calls = CASE WHEN r.minute_start = excluded.minute_start THEN r.minute_calls + 1 ELSE 1 END,
       minute_start = excluded.minute_start,
       day_calls = CASE WHEN r.day = excluded.day THEN r.day_calls + 1 ELSE 1 END,
       day = excluded.day
     WHERE (r.minute_start <> excluded.minute_start OR r.minute_calls < $5)
       AND (r.day <> excluded.day OR r.day_calls < $6)`,
    [quem.titular, quem.cliente, minuto, dia, limites.porMinuto, limites.porDia],
  );
  if (rowCount) return null;
  const { rows } = await conexoes.query<{ dia_cheio: boolean }>(
    `SELECT day = $3 AND day_calls >= $4 AS dia_cheio FROM identity.agent_call_rate
      WHERE owner_id = $1 AND client_id = $2`,
    [quem.titular, quem.cliente, dia, limites.porDia],
  );
  const janela = rows[0]?.dia_cheio ? DIA : MINUTO;
  return Math.max(1, Math.ceil((janela - (instante % janela)) / 1000));
}
