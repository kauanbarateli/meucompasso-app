/** O registro dos tipos que um projeto pode reunir. Projetos não conhece nenhum deles. */
import type { ModuloNoServidor, TipoVinculavel } from "@app/servidor/modulo";
import { recusaDoTipoVinculavel } from "../dominio.ts";

export interface Vinculavel extends TipoVinculavel {
  modulo: ModuloNoServidor;
}

/** Junta o que cada módulo declara. Recusa o Cofre e tipo repetido ou mal formado. */
export function reunirVinculaveis(
  modulos: readonly ModuloNoServidor[],
): ReadonlyMap<string, Vinculavel> {
  const tipos = new Map<string, Vinculavel>();
  for (const modulo of modulos) {
    for (const declarado of modulo.vinculaveis ?? []) {
      const { tipo } = declarado;
      const recusa = recusaDoTipoVinculavel(modulo.id, tipo, tipos.has(tipo));
      if (recusa) throw new Error(recusa);
      tipos.set(tipo, { ...declarado, modulo });
    }
  }
  return tipos;
}
