import { test } from "vitest";
import { simular } from "./simulacao.ts";

/**
 * Toda sequência que já falhou fica aqui. Uma semente só repete a mesma história enquanto o
 * gerador não muda; o caso de motor que uma falha revela ganha também um teste dirigido.
 */
const SEMENTES: [semente: number, passos: number, oQueFoi: string][] = [
  // As quatro primeiras são do gerador anterior, que contava outra história com a mesma semente.
  [1, 120, "conferente: olhava só entre passos e acusava perda do que foi confirmado e aposentado"],
  [639, 120, "conferente: cobrava como não visto o que a própria pessoa tinha escrito"],
  [1622, 120, "conferente: o mesmo da 639"],
  [500_009, 400, "conferente: o mesmo da 639, em sequência longa"],
  [1, 120, "motor: a correção enviada numa cadeia que termina em exclusão sumia"],
  [35, 120, "motor: a correção de um registro que já não existe sumia"],
  [701_264, 400, "motor: uma carga antiga entrava quando o cursor voltava a nulo"],
  [600_446, 400, "motor: operação mais velha que o recibo do servidor era aplicada duas vezes"],
  [1_316_647, 400, "motor: uma edição de tela antiga bifurcava a fila, e a exclusão pulava o meio"],
  [916_024, 400, "motor: exclusão apoiada em edição de antes da restauração apagava o não visto"],
  [1_103_860, 400, "motor: o cartão mostrava como do servidor o que ainda não tinha saído"],
  // Do gerador atual, tiradas dos defeitos plantados: cada uma falha sem o que o texto nomeia.
  [260, 120, "o branco do formulário de criação não sai na escolha, nem campo não tocado"],
  [1159, 120, "uma página pedida antes do recibo não aposenta o confirmado"],
  [289, 400, "o cartão mostra só o que o servidor confirmou"],
  [204, 120, "o cartão leva o que o recibo de conflito contou"],
  [19, 120, "descartar só leva o que está preso"],
  [16, 120, "a escolha leva tudo o que a pessoa escreveu nas presas, também o prazo"],
  [111, 120, "a tela antiga não diz que viu o que estava na fila"],
  [1, 120, "o que a pessoa não mexeu não sai, e uma página de várias não aposenta"],
  [5, 120, "um conflito não leva a exclusão que veio depois"],
  [17, 120, "a escolha não faz um pedido virar duas coisas"],
  [14, 120, "o visto é o da tela, e não o da cópia"],
  [206, 120, "página atrasada não entra"],
  [7, 120, "restaurar não apaga o confirmado que a cópia não trouxe"],
  // Acusadas na contagem final: a página de antes da restauração contava uma exclusão desfeita.
  [3_101_434, 400, "conferente: cobrava do servidor restaurado o que a página antiga contou"],
  [3_101_562, 400, "conferente: o mesmo da 3101434"],
];

test.each(SEMENTES)("semente %i, %i passos (%s)", async (semente, passos) => {
  await simular(semente, passos);
});
