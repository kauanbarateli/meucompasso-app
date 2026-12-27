import type { Comando } from "@app/cliente/dados";
import { novoLivro } from "../contrato.ts";

export function primeiroLivro(id: string, titulo: string): Comando {
  const campos = {
    title: titulo.trim(),
    author: null,
    edition: null,
    initial_page: null,
    page_count: null,
  };
  if (!novoLivro.safeParse(campos).success) throw new Error("Informe o título do livro.");
  return {
    command: "criarLivro",
    entity_id: id,
    observed_version: null,
    changes: Object.fromEntries(Object.entries(campos).map(([chave, next]) => [chave, { next }])),
  };
}
