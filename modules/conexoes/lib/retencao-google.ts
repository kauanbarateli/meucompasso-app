import type { Id } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, fuso, instante } from "@app/base/tempo";
import type { PontoDoEvento } from "@app/conectores/google/eventos";
import { agendar, type Contexto, type Ler } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { aceitaResultado } from "../dominio.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import { apagarEventos, travarDiario } from "./diario-google.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_EVENTOS, GOOGLE } from "./google-constantes.ts";
import { inicioDaJanela } from "./janela-google.ts";
import { lerConexao } from "./linhas.ts";
import { chamar, lerCredencial } from "./provedor.ts";

export const VERIFICAR_RETENCAO_SERIE = "verificarRetencaoSerieGoogle";
type Resultado = { situacao: "apagar" } | { situacao: "manter"; proxima: string } | null;
export type RetencaoPreparada = {
  tipo: typeof VERIFICAR_RETENCAO_SERIE;
  conexao: Id;
  calendario: Id;
  geracao: number;
  versao: number;
  resultado: Resultado;
};

/** UNTIL limita inícios; inclui a duração para não apagar ocorrência que ainda atravessa o corte. */
function terminouPorUntil(
  regras: readonly string[],
  inicio: string | null,
  fim: string | null,
  corte: string,
) {
  if (!inicio || !fim || regras.some((regra) => /^RDATE[;:]/i.test(regra))) return false;
  const rrules = regras.filter((regra) => /^RRULE:/i.test(regra));
  if (!rrules.length) return false;
  const duracao = Date.parse(fim) - Date.parse(inicio);
  if (!Number.isFinite(duracao) || duracao < 0) return false;
  return rrules.every((regra) => {
    if (/(?:^|[;:])COUNT=/i.test(regra)) return false;
    const achado = /(?:^|[;:])UNTIL=(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?(?:;|$)/i.exec(
      regra,
    );
    if (!achado) return false;
    const [, ano, mes, dia, hora, minuto, segundo] = achado;
    // Uma regra ambígua não comprova o fim da série sem consultar a origem.
    if (inicio.includes("T") !== Boolean(hora)) return false;
    try {
      const data = diaCivil(`${ano}-${mes}-${dia}`);
      const limite = hora
        ? instante(`${data}T${hora}:${minuto}:${segundo}Z`)
        : instante(`${data}T00:00:00Z`);
      return Date.parse(limite) + duracao < Date.parse(corte);
    } catch {
      return false;
    }
  });
}

function daquiUmAno(dia: string) {
  const [ano = 0, mes = 0, numero = 0] = diaCivil(dia).split("-").map(Number);
  const ultimo = new Date(Date.UTC(ano + 1, mes, 0)).getUTCDate();
  return diaCivil(
    `${ano + 1}-${String(mes).padStart(2, "0")}-${String(Math.min(numero, ultimo)).padStart(2, "0")}`,
  );
}

function diaDaOcorrencia(fim: PontoDoEvento) {
  if (fim.dia) return diaCivil(fim.dia);
  if (!fim.instante) throw new Error("A ocorrência não tem término.");
  if (fim.fuso && /(?:Z|[+-]\d{2}:\d{2})$/.test(fim.instante))
    return diaCivilDe(instante(fim.instante), fuso(fim.fuso));
  return diaCivil(fim.instante.slice(0, 10));
}

const retornoDaOrigem = z.discriminatedUnion("situacao", [
  z.object({ situacao: z.literal("vazia") }),
  z.object({
    situacao: z.literal("encontrada"),
    fim: z.object({
      dia: z.string().nullable(),
      instante: z.string().nullable(),
      fuso: z.string().nullable(),
    }),
  }),
]);

export async function prepararRetencao(
  fontes: FontesDoModulo,
  id: Id,
  ler: Ler,
): Promise<RetencaoPreparada | null> {
  const alvo = await ler(async (contexto) => {
    const linha = await contexto.banco
      .selectFrom("google_events as e")
      .innerJoin("google_calendars as g", (juntar) =>
        juntar.onRef("g.owner_id", "=", "e.owner_id").onRef("g.id", "=", "e.calendar_id"),
      )
      .select([
        "e.version",
        "e.external_id as serie",
        "e.recurrence",
        "g.id as calendario",
        "g.connection_id",
        "g.external_id as origem",
        "e.start_at",
        "e.end_at",
        sql<string | null>`e.start_day::text`.as("start_day"),
        sql<string | null>`e.end_day::text`.as("end_day"),
      ])
      .where("e.owner_id", "=", contexto.titular)
      .where("e.id", "=", id)
      .where("g.visible", "=", true)
      .where(sql<boolean>`cardinality(e.recurrence) > 0`)
      .executeTakeFirst();
    if (!linha) return null;
    const conexao = linha.connection_id as Id;
    const geracao = await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_EVENTOS });
    if (geracao === null) return null;
    const inicio =
      (linha.start_day as string | null) ??
      (linha.start_at instanceof Date ? linha.start_at.toISOString() : null);
    const fim =
      (linha.end_day as string | null) ??
      (linha.end_at instanceof Date ? linha.end_at.toISOString() : null);
    const corte = inicioDaJanela(contexto.agora);
    const direta = terminouPorUntil(linha.recurrence as string[], inicio, fim, corte);
    const credencial = direta ? null : await lerCredencial(fontes.segredos, contexto, conexao);
    if (!direta && !credencial) return null;
    return {
      conexao,
      calendario: linha.calendario as Id,
      geracao,
      versao: Number(linha.version),
      serie: linha.serie as string,
      origem: linha.origem as string,
      acesso: credencial?.acesso ?? null,
      corte,
      direta,
    };
  });
  if (!alvo) return null;
  let resultado: Resultado = alvo.direta ? { situacao: "apagar" } : null;
  const provedor = fontes.provedores.get(GOOGLE);
  if (!alvo.direta && alvo.acesso && provedor?.proximaOcorrencia) {
    const acesso = alvo.acesso;
    const consulta = provedor.proximaOcorrencia;
    const lida = await chamar(
      provedor,
      "consultar_ocorrencia",
      fontes,
      async (sinal) => {
        const fim = await consulta(acesso, alvo.origem, alvo.serie, alvo.corte, sinal);
        return fim ? { situacao: "encontrada", fim } : { situacao: "vazia" };
      },
      retornoDaOrigem,
    );
    try {
      if (lida?.situacao === "vazia") resultado = { situacao: "apagar" };
      else if (lida?.situacao === "encontrada")
        resultado = { situacao: "manter", proxima: daquiUmAno(diaDaOcorrencia(lida.fim)) };
    } catch {
      resultado = null;
    }
  }
  return {
    tipo: VERIFICAR_RETENCAO_SERIE,
    conexao: alvo.conexao,
    calendario: alvo.calendario,
    geracao: alvo.geracao,
    versao: alvo.versao,
    resultado,
  };
}

export async function gravarRetencao(contexto: Contexto, id: Id, preparada: RetencaoPreparada) {
  if (!preparada.resultado) return;
  await travarDiario(contexto);
  const conexao = await lerConexao(contexto, preparada.conexao, "escrita");
  if (!conexao || !aceitaResultado(conexao, preparada.geracao)) return;
  if (
    (await geracaoDoConteudo(contexto, {
      conexao: preparada.conexao,
      permissao: CONSULTAR_EVENTOS,
    })) !== preparada.geracao
  )
    return;
  const calendario = await contexto.banco
    .selectFrom("google_calendars")
    .select("visible")
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", preparada.calendario)
    .forUpdate()
    .executeTakeFirst();
  if (!calendario?.visible) return;
  const evento = await contexto.banco
    .selectFrom("google_events")
    .select("version")
    .where("owner_id", "=", contexto.titular)
    .where("calendar_id", "=", preparada.calendario)
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
  if (!evento || Number(evento.version) !== preparada.versao) return;
  if (preparada.resultado.situacao === "apagar") {
    await apagarEventos(contexto, sql`e.id=${id}::uuid`);
  } else {
    await contexto.banco
      .updateTable("google_events")
      .set({ next_retention_check: preparada.resultado.proxima, version: sql`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  }
}

export async function planejarRetencao(fontes: FontesDoModulo, contexto: Contexto) {
  const { banco, titular, agora } = contexto;
  const series = await banco
    .selectFrom("google_events as e")
    .innerJoin("google_calendars as g", (juntar) =>
      juntar.onRef("g.owner_id", "=", "e.owner_id").onRef("g.id", "=", "e.calendar_id"),
    )
    .innerJoin("connections as c", (juntar) =>
      juntar.onRef("c.owner_id", "=", "g.owner_id").onRef("c.id", "=", "g.connection_id"),
    )
    .innerJoin("connection_permissions as p", (juntar) =>
      juntar.onRef("p.owner_id", "=", "c.owner_id").onRef("p.connection_id", "=", "c.id"),
    )
    .select("e.id")
    .where("e.owner_id", "=", titular)
    .where("g.visible", "=", true)
    .where("c.status", "=", "active")
    .where("p.permission", "=", CONSULTAR_EVENTOS)
    .where("p.granted", "=", true)
    .where("p.disabled_at", "is", null)
    .where(sql<boolean>`cardinality(e.recurrence) > 0`)
    .where((e) =>
      e.or([
        e("e.next_retention_check", "is", null),
        e("e.next_retention_check", "<=", agora.slice(0, 10)),
      ]),
    )
    .execute();
  for (const serie of series) {
    const id = serie.id as Id;
    const vivo = await banco
      .selectFrom("jobs")
      .select("id")
      .where("owner_id", "=", titular)
      .where("kind", "=", "conexoes")
      .where("entity_type", "=", VERIFICAR_RETENCAO_SERIE)
      .where("connection_id", "=", id)
      .where("status", "in", ["pending", "running"])
      .executeTakeFirst();
    if (!vivo)
      await agendar(contexto, {
        id: fontes.ids.novo(),
        modulo: "conexoes",
        tipo: VERIFICAR_RETENCAO_SERIE,
        entidade: id,
        conta: id,
      });
  }
}
