/** O registro dos tipos que um projeto pode reunir. Projetos não conhece nenhum deles. */
import type { ModuloNoServidor, TipoVinculavel } from "@app/servidor/modulo";

export interface Vinculavel extends TipoVinculavel {
  modulo: ModuloNoServidor;
}

/** Junta o que cada módulo declara. Recusa o Cofre e tipo repetido ou mal formado. */
export function reunirVinculaveis(
  modulos: readonly ModuloNoServidor[],
): ReadonlyMap<string, Vinculavel> {
  const tipos = new Map<string, Vinculavel>();
  for (const modulo of modulos) {
    if (modulo.id === "cofre" && modulo.vinculaveis?.length) {
      throw new Error("O Cofre nunca é vinculável.");
    }
    for (const declarado of modulo.vinculaveis ?? []) {
      const { tipo } = declarado;
      if (!/^[a-z][a-z_]{0,39}$/.test(tipo) || tipo.startsWith("cofre")) {
        throw new Error(`Tipo vinculável recusado: ${tipo}.`);
      }
      if (tipos.has(tipo)) throw new Error(`Tipo vinculável repetido: ${tipo}.`);
      tipos.set(tipo, { ...declarado, modulo });
    }
  }
  return tipos;
}
