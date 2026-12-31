import type { Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { ID_DO_ESTADO_DO_PAINEL } from "./dominio.ts";

export const catalogoLocalDoPainel: Catalogo = {
  mudarPainel: { type: "perfis_painel", acao: "editar" },
};

/** A ausência da linha é a versão inicial, ainda sem escolhas gravadas. */
export function perfisNaCopia(visao: Visao): {
  version: number;
  state: string | null;
  conflito?: { outro: string | null };
} {
  const linha = visao.registros.find(
    (registro) =>
      registro.type === "perfis_painel" && registro.entity_id === ID_DO_ESTADO_DO_PAINEL,
  );
  const presa = visao.pendencias.find(
    (pendencia) => pendencia.command === "mudarPainel" && pendencia.estado === "conflito",
  );
  return {
    ...(presa && {
      conflito: {
        outro: typeof presa.atual?.fields.state === "string" ? presa.atual.fields.state : null,
      },
    }),
    version: linha?.version || 1,
    state: typeof linha?.fields.state === "string" ? linha.fields.state : null,
  };
}
