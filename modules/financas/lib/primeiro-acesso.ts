import type { Comando } from "@app/cliente/dados";
import { contaNova } from "../contrato.ts";
import { lerValor } from "../dominio.ts";

export function primeiraContaAPagar(
  id: string,
  nome: string,
  valor: string,
  vencimento: string,
): Comando {
  const campos = {
    name: nome.trim(),
    amount_cents: lerValor(valor),
    due_on: vencimento,
    alert_time: null,
  };
  if (!contaNova.safeParse(campos).success)
    throw new Error("Confira o nome, o valor e o vencimento da conta.");
  return {
    command: "criarContaAPagar",
    entity_id: id,
    observed_version: null,
    changes: Object.fromEntries(Object.entries(campos).map(([chave, next]) => [chave, { next }])),
  };
}
