/** O orçamento de um mês e as metas (MC19-02). Oculto, nenhum número é somado nem sai. */
import type { DiaCivil } from "@app/base/tempo";
import { diaCivilDe } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";
import { mesPedido, semEntrada } from "../contrato.ts";
import {
  calcularOrcamento,
  gastosPorCategoria,
  limitesDoMes,
  progressoDaMeta,
  somarMeses,
} from "../dominio.ts";
import { somasPorDia } from "./consultas-de-gastos.ts";
import { orcamentosDosMeses } from "./entidades-de-orcamento.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { tabelas } from "./tabelas.ts";

const LEITURA = { soNoAplicativo: true, capacidadeDoAplicativo: "financas.ler" } as const;
const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

/** O que se pagou no mês até hoje, por categoria, pela mesma soma dos gastos. */
async function gastosDoMes(contexto: Contexto, mes: string, hoje: DiaCivil) {
  const { de, ate } = limitesDoMes(mes);
  const fim = ate < hoje ? ate : hoje;
  return gastosPorCategoria(de > fim ? [] : await somasPorDia(contexto, de, fim), de, fim);
}

const doMes: Consulta<{ mes?: string | undefined }, unknown> = {
  ...LEITURA,
  entrada: mesPedido,
  async carregar(contexto, entrada) {
    const hoje = hojeDe(contexto);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = await preferenciaDeValores(contexto);
    const { fuso } = contexto;
    if (preferencia.oculto) return { ...preferencia, hoje, fuso, mes, orcamento: null };
    const antes = somarMeses(mes, -1);
    const gravados = await orcamentosDosMeses(contexto, [mes, antes]);
    const deste = gravados.find(({ month }) => month === mes);
    const limites = deste?.limits ?? {};
    return {
      ...preferencia,
      hoje,
      fuso,
      mes,
      orcamento: {
        registro: deste ? { id: deste.id, version: deste.version } : null,
        limites,
        anterior: gravados.find(({ month }) => month === antes)?.limits ?? {},
        ...calcularOrcamento(limites, await gastosDoMes(contexto, mes, hoje)),
      },
    };
  },
  montar: (linhas) => linhas,
};

const daConta: Consulta<object, unknown> = {
  ...LEITURA,
  entrada: semEntrada,
  async carregar(contexto) {
    const hoje = hojeDe(contexto);
    const preferencia = await preferenciaDeValores(contexto);
    if (preferencia.oculto) return { ...preferencia, hoje, metas: [] };
    const metas = await tabelas(contexto)
      .selectFrom("savings_goals")
      .select(["id", "version", "name", "target_cents", sql<string>`due_on::text`.as("due_on")])
      .where("owner_id", "=", contexto.titular)
      .where("deleted_at", "is", null)
      .orderBy("due_on")
      .orderBy("id")
      .execute();
    const aportes = await tabelas(contexto)
      .selectFrom("goal_contributions")
      .select([
        "id",
        "version",
        "goal_id",
        "amount_cents",
        sql<string>`contributed_on::text`.as("contributed_on"),
      ])
      .where("owner_id", "=", contexto.titular)
      .where("deleted_at", "is", null)
      .orderBy("contributed_on", "desc")
      .orderBy("id")
      .execute();
    return {
      ...preferencia,
      hoje,
      metas: metas.map((meta) => {
        const dela = aportes.filter(({ goal_id }) => goal_id === meta.id);
        return {
          id: meta.id,
          version: meta.version,
          nome: meta.name,
          alvo: meta.target_cents,
          prazo: meta.due_on,
          ...progressoDaMeta(
            meta.target_cents,
            dela.map(({ amount_cents }) => amount_cents),
          ),
          aportes: dela.map((aporte) => ({
            id: aporte.id,
            version: aporte.version,
            valor: aporte.amount_cents,
            dia: aporte.contributed_on,
          })),
        };
      }),
    };
  },
  montar: (linhas) => linhas,
};

export const consultasDeOrcamento = { orcamentoDoMes: doMes, metasDaConta: daConta };
