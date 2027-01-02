/** A área de Finanças no app sem conta: as consultas e os comandos que a tela usa. */
import type { AreaLocal } from "@app/sync/area";
import type { Opcoes } from "./local-base.ts";
import { comandosDoCartao, consultasDoCartao } from "./local-cartao.ts";
import { comandosDaConta, consultasDaConta } from "./local-contas.ts";
import { comandosDasExcluidas, consultasDasExcluidas } from "./local-excluidas.ts";
import { comandosDoExtrato, consultasDoExtrato } from "./local-extrato.ts";
import { comandosDoOrcamento, consultasDoOrcamento } from "./local-orcamento.ts";
import { comandosDaRazao, consultasDaRazao } from "./local-razao.ts";
import { comandosDasSeries, consultasDasSeries } from "./local-series.ts";

export function montarAreaDeFinancas(opcoes: Opcoes): AreaLocal {
  return {
    consultas: {
      ...consultasDaRazao,
      ...consultasDaConta,
      ...consultasDasSeries,
      ...consultasDoOrcamento,
      ...consultasDoCartao,
      ...consultasDoExtrato,
      ...consultasDasExcluidas,
    } as AreaLocal["consultas"],
    comandos: {
      ...comandosDaConta(opcoes),
      ...comandosDasSeries,
      ...comandosDaRazao,
      ...comandosDoOrcamento,
      ...comandosDoCartao(opcoes),
      ...comandosDoExtrato(opcoes),
      ...comandosDasExcluidas,
    },
  };
}
