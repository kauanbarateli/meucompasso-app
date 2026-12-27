/** Quem tem prazo chega por aqui. O módulo define o formato, e o aplicativo liga cada um. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import type { Item } from "../dominio.ts";

export interface FonteDeAvisos {
  tipo: string;
  /** Como a pessoa lê o tipo nos Ajustes. */
  rotulo: string;
  /** A capacidade que o pedido precisa ter para ver os títulos deste tipo. */
  capacidade: string;
  /** O estado de agora. Nulo: o item não existe mais para este titular. */
  ler(contexto: Contexto, id: Id): Promise<Item | null>;
  titulos(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<string, string>>;
}
