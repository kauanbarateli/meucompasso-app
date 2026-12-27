/** O que os gastos dizem em palavras (MC19-01): o texto manda, e o gráfico acompanha. */
import { type Centavos, formatarReais } from "@app/base/dinheiro";
import type { SomaDosGastos } from "../contrato.ts";
import { type CategoriaDeGasto, type Periodo, ROTULOS_DOS_GASTOS } from "../dominio.ts";
import { diaDoMes, nomeDoMes } from "./textos.ts";

export const diaPorExtenso = (dia: string) => `${diaDoMes(dia)} de ${nomeDoMes(dia)}`;

export const nomeDaCategoria = (categoria: CategoriaDeGasto | null) =>
  categoria ? ROTULOS_DOS_GASTOS[categoria] : "Sem categoria";

/** Quem tem valor nunca aparece como 0%. */
export const porcentagemEscrita = (porcentagem: number) =>
  porcentagem ? `${porcentagem}%` : "menos de 1%";

/** "1.000" ou "2,5", para o eixo, que já diz que é em reais. */
export const degrauEscrito = (centavos: Centavos) =>
  new Intl.NumberFormat("pt-BR").format(centavos / 100);

export function fraseDoTotal(periodo: Periodo, { total, de }: Pick<SomaDosGastos, "total" | "de">) {
  if (!total) return "Nenhum gasto neste período.";
  const quando = periodo === "semana" ? "nos últimos 7 dias" : `em ${nomeDoMes(de)}`;
  // Estorno maior que os gastos do período.
  if (total < 0) return `${formatarReais(-total)} de estorno além dos gastos ${quando}.`;
  return `${formatarReais(total)} gastos ${quando}.`;
}

/** Nulo quando não há o que comparar: os dois períodos sem gasto. */
export function fraseDaComparacao(
  periodo: Periodo,
  { total, de, comparacao }: Pick<SomaDosGastos, "total" | "de" | "comparacao">,
) {
  const { atual, anterior, ate, anteriorDe, anteriorAte } = comparacao;
  if (!total && !anterior) return null;
  const diferenca = atual - anterior;
  const quanto = diferenca
    ? `${formatarReais(Math.abs(diferenca))} a ${diferenca > 0 ? "mais" : "menos"}`
    : null;
  if (periodo === "semana") {
    return quanto ? `${quanto} que nos 7 dias anteriores.` : "O mesmo que nos 7 dias anteriores.";
  }
  const trecho = (inicio: string, fim: string) =>
    inicio === fim ? diaPorExtenso(fim) : `${diaDoMes(inicio)} a ${diaPorExtenso(fim)}`;
  const abre = de === ate ? "Em" : "De";
  return `${abre} ${trecho(de, ate)}, contra ${trecho(anteriorDe, anteriorAte)}: ${quanto ?? "o mesmo valor"}.`;
}

/** O nome do botão de um dia: tudo o que as duas barras dizem. */
export function rotuloDoDia({ dia, gasto, acumulado, anterior }: SomaDosGastos["dias"][number]) {
  const antes = anterior
    ? `Em ${diaPorExtenso(anterior.dia)}, do período anterior, ${formatarReais(anterior.acumulado)} acumulados.`
    : "O período anterior não tem este dia.";
  return `${diaPorExtenso(dia)}: ${formatarReais(gasto)} no dia, ${formatarReais(acumulado)} acumulados. ${antes} Ver os gastos do dia.`;
}
