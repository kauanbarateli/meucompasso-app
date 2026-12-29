/** Os gastos por período e os de um dia (MC19-01). O banco soma; a regra dos períodos é pura. */
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { diaPedido, periodoPedido } from "../contrato.ts";
import { gastosDoPeriodo, janelasDeGasto, type Periodo, type Soma } from "../dominio.ts";
import { gastosDosCartoes, lancamentosDeFatura } from "./cartao-dados.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { tabelas } from "./tabelas.ts";

const LEITURA = { soNoAplicativo: true, capacidadeDoAplicativo: "financas.ler" } as const;
const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

/** As saídas que valem, com o dia do pagamento entre `de` e `ate`. */
const saidas = (contexto: Contexto, de: string, ate: string) =>
  tabelas(contexto)
    .selectFrom("ledger_entries")
    .where("owner_id", "=", contexto.titular)
    .where("deleted_at", "is", null)
    .where("kind", "=", "saida")
    // O pagamento de fatura entra pelas partes dele, com as categorias das compras.
    .where("id", "not in", lancamentosDeFatura(contexto))
    .where("occurred_on", ">=", de)
    .where("occurred_on", "<=", ate);

/** Uma linha por dia e categoria, por mais lançamentos que haja. */
export async function somasPorDia(
  contexto: Contexto,
  de: DiaCivil,
  ate: DiaCivil,
): Promise<Soma[]> {
  const linhas = await saidas(contexto, de, ate)
    .select([
      sql<string>`occurred_on::text`.as("dia"),
      "category",
      sql<string>`sum(amount_cents)`.as("valor"),
    ])
    .groupBy(["occurred_on", "category"])
    .execute();
  const diretas = linhas.map((linha) => ({
    dia: linha.dia as DiaCivil,
    categoria: linha.category,
    valor: Number(linha.valor),
  }));
  // Uma soma só: o que vem dos cartões entra na mesma lista.
  return [...diretas, ...(await gastosDosCartoes(contexto, de, ate))];
}

const gastos: Consulta<{ periodo: Periodo }, unknown> = {
  ...LEITURA,
  entrada: periodoPedido,
  async carregar(contexto, { periodo }) {
    const hoje = hojeDe(contexto);
    const preferencia = await preferenciaDeValores(contexto);
    // Oculto, nada é somado: a forma das barras também revelaria.
    if (preferencia.oculto) return { ...preferencia, hoje, periodo, gastos: null };
    const somas = await somasPorDia(contexto, janelasDeGasto(periodo, hoje).anteriorDe, hoje);
    return { ...preferencia, hoje, periodo, gastos: gastosDoPeriodo(periodo, hoje, somas) };
  },
  montar: (linhas) => linhas,
};

const gastosDeUmDia: Consulta<{ dia: string }, unknown> = {
  ...LEITURA,
  entrada: diaPedido,
  async carregar(contexto, { dia }) {
    const preferencia = await preferenciaDeValores(contexto);
    // Previsto não é gasto: dia que não chegou vem vazio.
    const vale = !preferencia.oculto && dia <= hojeDe(contexto);
    const linhas = vale
      ? await saidas(contexto, dia, dia)
          .select(["id", "description", "category", "amount_cents"])
          .orderBy("amount_cents", "desc")
          .orderBy("id")
          .execute()
      : [];
    const diretos = linhas.map((linha) => ({
      id: linha.id,
      descricao: linha.description,
      categoria: linha.category,
      valor: linha.amount_cents,
    }));
    const dosCartoes = vale ? await gastosDosCartoes(contexto, dia, dia) : [];
    return {
      ...preferencia,
      dia,
      lancamentos: [
        ...diretos,
        ...dosCartoes.map(({ id, descricao, categoria, valor }) => ({
          id,
          descricao,
          categoria,
          valor,
        })),
      ].sort((a, b) => b.valor - a.valor),
    };
  },
  montar: (linhas) => linhas,
};

export const consultasDeGastos = { gastosDoPeriodo: gastos, gastosDoDia: gastosDeUmDia };
