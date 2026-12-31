/** Regras da captura: o texto guardado, a situação dele e o título que sai dele. */
import type { ComandoDeTeclado } from "@app/base/comandos";

export interface Destino {
  type: string;
  id: string;
}

export interface Captura {
  id: string;
  version: number;
  text: string;
  created_at: string;
  archived: boolean;
  destination: Destino | null;
}

export type SituacaoDaCaptura = "pendente" | "convertida" | "arquivada";

export function situacaoDaCaptura(
  captura: Pick<Captura, "archived" | "destination">,
): SituacaoDaCaptura {
  if (captura.destination) return "convertida";
  return captura.archived ? "arquivada" : "pendente";
}

/**
 * O título que sai do texto: a primeira linha com algo escrito. `inteiro` diz se ela é o texto
 * todo. Quando não é, quem cria o destino guarda o texto inteiro em outro campo, e a captura
 * continua com ele: nada se perde. Maior que o limite, a linha termina em reticências, à vista.
 */
export function tituloDoTexto(texto: string, limite: number): { titulo: string; inteiro: boolean } {
  const linha = (texto.split("\n").find((parte) => parte.trim()) ?? "").trim();
  const letras = [...linha];
  if (letras.length > limite) {
    return { titulo: `${letras.slice(0, limite - 1).join("")}…`, inteiro: false };
  }
  return { titulo: linha, inteiro: linha === texto.trim() };
}

/** Os comandos pelo teclado desta área. */
export const COMANDOS_DA_CAPTURA: readonly ComandoDeTeclado[] = [
  {
    id: "captura.capturar",
    modulo: "captura",
    nome: "Capturar",
    icone: "mais",
    atalho: "Alt+Shift+KeyC",
  },
];
