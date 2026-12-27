/** O que a tela recusa no título antes de enviar. */
import { LIMITES } from "../contrato.ts";
import { recusaDaTarefa } from "../dominio.ts";

export function recusaDoTitulo(title: string): string | null {
  // Conta como o banco: um emoji vale um.
  if ([...title].length > LIMITES.titulo) {
    return `O título pode ter até ${LIMITES.titulo} caracteres.`;
  }
  return recusaDaTarefa({ title });
}

/** Os espaços nas pontas não fazem outro título. */
export const mesmoTitulo = (um: string, outro: string) => um.trim() === outro.trim();

/** A tela soube que a tarefa de antes existe, e o que está escrito é outra coisa. */
export const avisoDeJaSalva = (titulo: string) => `Sua tarefa ‘${titulo}’ já foi salva.`;
