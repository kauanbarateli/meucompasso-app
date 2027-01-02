/**
 * O que o app liga aos avisos deste aparelho. A área não conhece Tarefas, Finanças nem Agenda: quem
 * monta o app entrega a leitura de cada uma, dentro da mesma transação.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { LeituraDaArea, Momento } from "@app/sync/area";
import type { Escolha, Item } from "../dominio.ts";

export interface ItemNoAparelho extends Item {
  /** Nulo: o item saiu e o nome não é mais mostrado. */
  titulo: string | null;
  /** Só na fonte que guarda a hora do aviso no próprio item. */
  escolha?: Escolha | null;
}

export interface FonteNoAparelho {
  tipo: string;
  rotulo: string;
  /** A hora do aviso é um campo do item, e não um pedido à parte. */
  horaNoItem?: boolean;
  /** O prazo é um vencimento: o texto diz "Vence", e não "Prazo". */
  vencimento?: boolean;
  /** Os que existem entre os pedidos. Quem saiu volta com `ativo` falso ou não volta. */
  ler(
    leitura: LeituraDaArea,
    ids: readonly string[],
    momento: Momento,
  ): ReadonlyMap<string, ItemNoAparelho>;
  /** Com a hora no item: os que pedem aviso agora. */
  comAviso?(leitura: LeituraDaArea, momento: Momento): readonly string[];
  /** Há dinheiro no nome e a pessoa está com os valores à mostra. */
  valoresAVista?(leitura: LeituraDaArea): boolean;
}

export interface CompromissoNoAparelho {
  /** O mesmo compromisso e ocorrência dão sempre a mesma chave, como no serviço. */
  chave: string;
  inicio: Instante;
  titulo: string | null;
  /** O evento próprio, que aceita antecedência sua. */
  proprio: Id | null;
}

export interface CompromissosNoAparelho {
  tipo: string;
  rotulo: string;
  /** Os que começam depois de `desde` e até `ate`. */
  entre(
    leitura: LeituraDaArea,
    desde: Instante,
    ate: Instante,
    momento: Momento,
  ): readonly CompromissoNoAparelho[];
  eventoProprio(leitura: LeituraDaArea, id: string): boolean;
}

export interface FontesNoAparelho {
  fontes: readonly FonteNoAparelho[];
  compromissos: CompromissosNoAparelho;
}
