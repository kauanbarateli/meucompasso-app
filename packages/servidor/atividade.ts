/** Contagem de ações confirmadas, para a operação e o agendador. */
import { createHash } from "node:crypto";
import { diaCivilDe, fuso, type Instante, instante } from "@app/base/tempo";
import { sql } from "kysely";
import type { Banco } from "./banco.ts";
import type { Contexto, ModuloNoServidor } from "./modulo.ts";

const DIA_MS = 86_400_000;
const FUSO_DO_RELATORIO = fuso("UTC");

export interface DefinicaoDeAtividade {
  versao: string;
  comandos: string[];
}

export function definirAtividade(
  modulos: readonly ModuloNoServidor[],
): DefinicaoDeAtividade | null {
  const acoes: string[] = [];
  const comandos: string[] = [];
  for (const modulo of modulos) {
    for (const [nome, comando] of Object.entries(modulo.comandos)) {
      if (!comando.acaoUtil) continue;
      if (modulo.id === "cofre") throw new Error("O Cofre não declara ações úteis.");
      acoes.push(`${modulo.id}:${nome}`);
      comandos.push(nome);
    }
  }
  if (!acoes.length) return null;
  const versao = createHash("sha256").update(JSON.stringify(acoes.sort())).digest("hex");
  return { versao, comandos: comandos.sort() };
}

export function versaoDasAcoes(modulos: readonly ModuloNoServidor[]): string | null {
  return definirAtividade(modulos)?.versao ?? null;
}

/** Uma pendência pode sair sem conferência por até 60 dias. O relógio da chegada é confiável. */
export function instanteDaAcao(
  criadoEm: string,
  agora: Instante,
  cadastro?: Instante,
): Instante | null {
  try {
    const original = instante(criadoEm);
    if (Date.parse(agora) - Date.parse(original) > 60 * DIA_MS) return null;
    const naChegada = original < agora ? original : agora;
    return cadastro && cadastro > naChegada ? cadastro : naChegada;
  } catch {
    return null;
  }
}

/** Dados da própria conta para compor a exportação. */
export async function exportarAtividadeDaConta({ banco, titular }: Contexto) {
  const { rows } = await sql<{ day: string; series: string }>`
    SELECT day::text, series FROM activity_private.useful_activity
    WHERE owner_id = ${titular} ORDER BY day, series
  `.execute(banco);
  return rows;
}

interface Coorte<T> {
  primeirasAcoes: T;
  diasAtePrimeiraAcao: T;
  voltaramNoDia1: T;
  voltaramNoDia7: T;
}

interface TotalDoDia {
  dia: string;
  serie: string;
  ativos: number;
}

type LinhaDoTotal = TotalDoDia & Coorte<number | null>;
export type TotalDeAtividade = TotalDoDia & Coorte<number | "menos de 5">;

function apresentarTotal(linha: LinhaDoTotal): TotalDeAtividade {
  return {
    ...linha,
    primeirasAcoes: linha.primeirasAcoes ?? "menos de 5",
    diasAtePrimeiraAcao: linha.diasAtePrimeiraAcao ?? "menos de 5",
    voltaramNoDia1: linha.voltaramNoDia1 ?? "menos de 5",
    voltaramNoDia7: linha.voltaramNoDia7 ?? "menos de 5",
  };
}

const totais = sql<LinhaDoTotal>`
  SELECT day::text AS dia, series AS serie, active_people AS ativos,
         first_actions AS "primeirasAcoes", days_to_first AS "diasAtePrimeiraAcao",
         returned_day_1 AS "voltaramNoDia1", returned_day_7 AS "voltaramNoDia7"
  FROM activity_private.active_people_daily
`;

/** Os 30 últimos dias publicados de cada série, sem identificadores de conta. */
export function listarTotaisDeAtividade(banco: Banco): Promise<TotalDeAtividade[]> {
  return banco.comoExecutor(async (transacao) => {
    const { rows } = await sql<LinhaDoTotal>`
      ${totais}
      WHERE day >= (SELECT max(ultimo.day) - 29 FROM activity_private.active_people_daily ultimo
                    WHERE ultimo.series = active_people_daily.series)
      ORDER BY series, day DESC
    `.execute(transacao);
    return rows.map(apresentarTotal);
  });
}

/** Refaz os dias vencidos e devolve o último total da série em uso. */
export function calcularPessoasAtivas(
  banco: Banco,
  serie: string,
  agora: Instante,
  comandos?: readonly string[],
): Promise<TotalDeAtividade> {
  const dia = diaCivilDe(agora, FUSO_DO_RELATORIO);
  return banco.comoExecutor(async (transacao) => {
    await sql`SELECT activity_private.roll_up_active_people(
      ${serie}, ${dia}::date, ${comandos ?? null}::text[]
    )`.execute(transacao);
    const {
      rows: [total],
    } = await sql<LinhaDoTotal>`
      ${totais} WHERE day <= ${dia}::date AND series = ${serie} ORDER BY day DESC LIMIT 1
    `.execute(transacao);
    if (!total) throw new Error("Total diário ausente.");
    return apresentarTotal(total);
  });
}
