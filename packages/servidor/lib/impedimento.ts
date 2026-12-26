import type { Id } from "@app/base/identificadores";
import type { Campos, ComandoComImpedimento, Contexto } from "../modulo.ts";

export async function recusarPorImpedimento(
  comando: ComandoComImpedimento,
  contexto: Contexto,
  id: Id,
  campos: Campos,
) {
  const impedido = await comando.impedimento?.(contexto, id, campos);
  return impedido ? { result: "rejected" as const, ...impedido, version: null } : null;
}
