/** Quem tem prazo chega por aqui. O módulo define o formato, e o aplicativo liga cada um. */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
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
  /**
   * Para o tipo com dinheiro no nome: a pessoa está com os valores à mostra. Sem a pergunta,
   * ou com a resposta negativa, a Central não escreve quantia que venha no nome.
   */
  valoresAVista?(contexto: Contexto): Promise<boolean>;
}

export interface CompromissoDaFonte {
  /** Estável para o mesmo compromisso e ocorrência, em qualquer conta. */
  chave: string;
  inicio: Instante;
  /** Nulo: o compromisso não tem título. */
  titulo: string | null;
  /** O evento próprio, que pode ter antecedência sua. Nulo no convite, que segue a geral. */
  proprio: Id | null;
}

/**
 * Compromissos com hora. Diferente de um item com prazo, não se lê um por vez: a fonte junta
 * contas e expande séries, e os Avisos olham o intervalo inteiro.
 */
export interface FonteDeCompromissos {
  tipo: string;
  rotulo: string;
  /** Para ver os títulos. */
  capacidade: string;
  /** Sem a de cima, o que esta deixa ver é só a hora. */
  capacidadeDaHora: string;
  /** Os tipos de registro que mudam os compromissos. */
  acompanha: readonly string[];
  /** Os que começam depois de `desde` e até `ate`, sem cancelado, recusado nem dia inteiro. */
  entre(contexto: Contexto, desde: Instante, ate: Instante): Promise<readonly CompromissoDaFonte[]>;
  /** Há de onde vir compromisso adiante: enquanto houver, a fila volta a olhar uma vez por dia. */
  temAdiante(contexto: Contexto): Promise<boolean>;
  /** A última atualização das contas conectadas. Nula sem conta. */
  atualizadoEm(contexto: Contexto): Promise<Instante | null>;
  eventoProprio(contexto: Contexto, id: Id): Promise<boolean>;
}
