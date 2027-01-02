/** Os envelopes que as telas mandam. Na edição vai o que a pessoa via. */
import type { Comando } from "@app/cliente/dados";

export interface Vista {
  id: string;
  version: number;
  text: string;
}

export const criar = (id: string, texto: string): Comando => ({
  command: "criarCaptura",
  entity_id: id,
  observed_version: null,
  changes: { text: { next: texto } },
});

export const editar = (
  { id, version }: Pick<Vista, "id" | "version">,
  changes: Comando["changes"],
): Comando => ({ command: "editarCaptura", entity_id: id, observed_version: version, changes });

export const converter = (
  { id, version }: Pick<Vista, "id" | "version">,
  tipo: string,
  destino: string,
  campos: object,
): Comando => ({
  command: "converterCaptura",
  entity_id: id,
  observed_version: version,
  changes: {
    destination_type: { seen: null, next: tipo },
    destination_id: { seen: null, next: destino },
    destination_fields: { seen: null, next: JSON.stringify(campos) },
  },
});

export const desfazerConversao = (
  { id, version }: Pick<Vista, "id" | "version">,
  destino: { type: string; id: string },
): Comando => ({
  command: "desfazerConversao",
  entity_id: id,
  observed_version: version,
  changes: {
    destination_type: { seen: destino.type, next: null },
    destination_id: { seen: destino.id, next: null },
  },
});

export const excluir = ({ id, version }: Pick<Vista, "id" | "version">): Comando => ({
  command: "excluirCaptura",
  entity_id: id,
  observed_version: version,
  changes: {},
});

export const restaurar = ({ id, version }: Pick<Vista, "id" | "version">): Comando => ({
  command: "restaurarCaptura",
  entity_id: id,
  observed_version: version,
  changes: { deleted: { seen: true, next: false } },
});

/**
 * Só no app local: apaga de verdade todas as excluídas. Não se desfaz. O identificador é um novo,
 * de um registro que não existe.
 */
export const esvaziarExcluidas = (id: string): Comando => ({
  command: "esvaziarCapturasExcluidas",
  entity_id: id,
  observed_version: null,
  changes: {},
});

/** Toda consulta que mostra captura, para ler de novo depois de gravar. */
export const CONSULTAS = ["capturas", "contagemDeCapturas"] as const;
/** No app local há também a lista das excluídas. */
export const CONSULTAS_NO_MAC = [...CONSULTAS, "capturasExcluidas"] as const;
