import { diaCivilDe } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { LIMITES } from "../contrato.ts";
import { montarProgressoDeLeitura, montarSemanaDeLeitura, obraDaLeituraAtual } from "../dominio.ts";
import { ativos, camposDoLivro, camposDoRegistro, diaDoRegistro, obras } from "./tabelas.ts";

export function paraDominio(registro: {
  id: string;
  read_on: string;
  created_at: Date | string;
  entry_order: string;
  page: number | null;
  minutes: number | null;
}) {
  return {
    id: registro.id,
    dia: registro.read_on,
    criadoEm: new Date(registro.created_at).toISOString(),
    ordem: Number(registro.entry_order),
    pagina: registro.page,
    minutos: registro.minutes,
  };
}

export async function carregarBiblioteca(contexto: Contexto) {
  const livros = await obras(contexto)
    .select(camposDoLivro)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  const linhas = await ativos(contexto)
    .select(camposDoRegistro)
    .orderBy("entry_order", "asc")
    .execute();
  return {
    hoje: diaCivilDe(contexto.agora, contexto.fuso),
    livros,
    registros: linhas.map((linha) => ({ ...paraDominio(linha), obra: linha.work_id })),
  };
}

export function montarBiblioteca({
  hoje,
  livros,
  registros,
}: Awaited<ReturnType<typeof carregarBiblioteca>>) {
  const porLivro = Map.groupBy(registros, ({ obra }) => obra);
  return {
    livros: livros.map((livro) => ({
      ...livro,
      progresso: montarProgressoDeLeitura({
        total: livro.page_count,
        registros: porLivro.get(livro.id) ?? [],
      }),
    })),
    leituraAtual: obraDaLeituraAtual(registros) ?? livros[0]?.id ?? null,
    semana: montarSemanaDeLeitura(hoje, registros),
  };
}

export async function carregarLeituraAtual(contexto: Contexto) {
  const ultimo = await ativos(contexto)
    .select("work_id")
    .orderBy("entry_order", "desc")
    .executeTakeFirst();
  const consulta = obras(contexto).select(camposDoLivro);
  const livro = await (ultimo
    ? consulta.where("id", "=", ultimo.work_id)
    : consulta.orderBy("created_at", "desc").orderBy("id", "desc")
  ).executeTakeFirst();
  if (!livro) return { livro: null, registros: [], fuso: contexto.fuso };
  const linhas = await ativos(contexto)
    .where("work_id", "=", livro.id)
    .select(camposDoRegistro)
    .execute();
  return { livro, registros: linhas.map(paraDominio), fuso: contexto.fuso };
}

export function montarLeituraAtual(linhas: Awaited<ReturnType<typeof carregarLeituraAtual>>) {
  const { livro, registros, fuso } = linhas;
  if (!livro) return { livro: null, fuso };
  return {
    fuso,
    livro: {
      ...livro,
      progresso: montarProgressoDeLeitura({ total: livro.page_count, registros }),
    },
  };
}

export async function carregarHistorico(
  contexto: Contexto,
  {
    id,
    offset = 0,
    registro,
  }: { id: string; offset?: number | undefined; registro?: string | undefined },
) {
  if (!(await obras(contexto).select("id").where("id", "=", id).executeTakeFirst())) return null;
  const consulta = ativos(contexto)
    .where("work_id", "=", id)
    .select(["id", "version", "page", "minutes", diaDoRegistro]);
  if (registro) return consulta.where("id", "=", registro).execute();
  return consulta
    .orderBy("read_on", "desc")
    .orderBy("entry_order", "desc")
    .offset(offset)
    .limit(LIMITES.historico + 1)
    .execute();
}
