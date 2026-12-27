/** Quem tem prazo chega por aqui. O módulo define o formato, e o aplicativo liga cada um. */
import type { Id } from "@app/base/identificadores";
import type { Contexto } from "@app/servidor/modulo";
import type { Escolha, Item } from "../dominio.ts";

export interface FonteDeAvisos {
  tipo: string;
  /** Como a pessoa lê o tipo nos Ajustes. */
  rotulo: string;
  /** A capacidade que o pedido precisa ter para ver os títulos deste tipo. */
  capacidade: string;
  /** O estado de agora. Nulo: o item não existe mais para este titular. */
  ler(contexto: Contexto, id: Id): Promise<Item | null>;
  titulos(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<string, string>>;
  /**
   * Para o tipo em que a hora do aviso é um campo do próprio item: a fonte diz a escolha, e não há
   * pedido à parte em Avisos. Nula: o item não existe.
   */
  escolha?(contexto: Contexto, id: Id): Promise<Escolha | null>;
  /** Junto de `escolha`: os itens que querem aviso, por onde a troca de fuso passa. */
  itensComAviso?(contexto: Contexto): Promise<readonly Id[]>;
}
