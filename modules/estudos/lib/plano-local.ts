/**
 * O plano no Mac sem rede: só leitura. Os planos vêm da cópia, e o horário de cada sessão vem dos
 * compromissos que a Agenda já copia.
 */
import { horariosNaCopia } from "@app/agenda/local";
import type { Fuso } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import { planoNaTela, sessoesOndeEstao } from "./plano.ts";
import { planoGuardado } from "./plano-contrato.ts";

function lido(state: unknown) {
  if (typeof state !== "string") return null;
  try {
    const plano = planoGuardado.safeParse(JSON.parse(state));
    return plano.success ? plano.data : null;
  } catch {
    return null;
  }
}

export const planosNaCopia = ({ registros }: Visao) =>
  registros.flatMap(({ type, entity_id, version, fields }) =>
    type === "plano_de_estudos" && fields.deleted !== true && lido(fields.state)
      ? [{ id: entity_id, version, state: fields.state as string, deleted: false }]
      : [],
  );

export function planoNaCopia(visao: Visao, id: string, fusoDaConta: Fuso) {
  const linha = planosNaCopia(visao).find((plano) => plano.id === id);
  const plano = linha && lido(linha.state);
  if (!linha || !plano) return null;
  const onde = horariosNaCopia(
    visao,
    plano.sessions.map((sessao) => sessao.id),
    fusoDaConta,
  );
  return planoNaTela(linha.version, plano, sessoesOndeEstao(plano, onde));
}
