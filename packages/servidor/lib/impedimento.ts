import type { Id } from "@app/base/identificadores";
import type { Campos, ComandoComImpedimento, Contexto, Registro } from "../modulo.ts";

export async function recusarPorImpedimento(
  comando: ComandoComImpedimento,
  contexto: Contexto,
  id: Id,
  campos: Campos,
  atual?: Registro,
  conferido?: unknown,
) {
  const impedido = await comando.impedimento?.(contexto, id, campos, conferido);
  if (!impedido) return null;
  if ("conflito" in impedido) {
    return {
      result: "conflict" as const,
      code: null,
      message: null,
      version: atual?.versao ?? null,
      conflicts: [{ field: impedido.conflito }],
      last_change: atual ? { channel: atual.canal, at: atual.alteradoEm } : null,
    };
  }
  return { result: "rejected" as const, ...impedido, version: null };
}
