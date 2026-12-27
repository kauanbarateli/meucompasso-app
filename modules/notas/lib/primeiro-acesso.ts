import type { Comando } from "@app/cliente/dados";
import { novaNota } from "../contrato.ts";
import { escreverDocumento } from "../dominio.ts";

export function primeiraNota(id: string, titulo: string): Comando {
  const campos = { title: titulo.trim(), content: escreverDocumento([]), notebook_id: null };
  if (!campos.title || !novaNota.safeParse(campos).success)
    throw new Error("Informe o título da nota.");
  return {
    command: "criarNota",
    entity_id: id,
    observed_version: null,
    changes: Object.fromEntries(Object.entries(campos).map(([chave, next]) => [chave, { next }])),
  };
}
