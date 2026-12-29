import type { Comando } from "@app/cliente/dados";
import { novoHabito } from "../contrato.ts";

export function primeiroHabito(id: string, nome: string): Comando {
  const campos = { name: nome.trim(), weekly_target: 3, icon: "target" };
  if (!campos.name || !novoHabito.safeParse(campos).success)
    throw new Error("Informe o nome do hábito.");
  return {
    command: "criarHabito",
    entity_id: id,
    observed_version: null,
    changes: Object.fromEntries(Object.entries(campos).map(([chave, next]) => [chave, { next }])),
  };
}
