import { exigir } from "./erros.ts";

export type Id = string & { readonly __tipo: "Id" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function identificador(texto: string): Id {
  const id = texto.toLowerCase();
  exigir(UUID.test(id), "Identificador inválido.");
  return id as Id;
}
