import { diaCivilDe } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { LIMITES } from "../contrato.ts";
import { montarProgressoDeLeitura, montarSemanaDeLeitura, obraDaLeituraAtual } from "../dominio.ts";
import { posicaoNaSerie, type Situacao, situacaoDaObra } from "./assistir.ts";
import { comCapa } from "./capas.ts";
import {
  ativos,
  camposDoAssistido,
  camposDoLivro,
  camposDoRegistro,
  diaDoRegistro,
  obras,
  obrasPresentes,
  todosOsRegistros,
} from "./tabelas.ts";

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
    .select([...camposDoLivro, "pending_photo_id"])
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
      ...comCapa(livro),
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
      ...comCapa(livro),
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

export async function carregarEstante(contexto: Contexto) {
  return {
    obras: await obrasPresentes(contexto)
      .select([
        "id",
        "version",
        "kind",
        "title",
        "page_count",
        "release_year",
        "season_episodes",
        "duration_minutes",
        "status",
        "status_at",
        "created_at",
      ])
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .execute(),
    registros: await todosOsRegistros(contexto)
      .where("deleted_at", "is", null)
      .select([...camposDoAssistido, "page", "minutes", diaDoRegistro])
      .orderBy("entry_order", "asc")
      .execute(),
  };
}

const instanteOuNulo = (valor: Date | string | null | undefined) =>
  valor ? new Date(valor).toISOString() : null;

export function montarEstante({ obras, registros }: Awaited<ReturnType<typeof carregarEstante>>) {
  const porObra = Map.groupBy(registros, ({ work_id }) => work_id);
  const videos: (ReturnType<typeof montarVideo> & { atividade: string })[] = [];
  const livros: {
    id: string;
    version: number;
    status: Situacao | null;
    situacao: Situacao;
  }[] = [];
  for (const obra of obras) {
    const linhas = porObra.get(obra.id) ?? [];
    const ultimo = linhas.at(-1);
    const escolha = {
      escolhida: obra.status,
      escolhidaEm: instanteOuNulo(obra.status_at),
      progressoEm: instanteOuNulo(ultimo?.created_at),
    };
    if (obra.kind === "book") {
      const { lido } = montarProgressoDeLeitura({
        total: obra.page_count,
        registros: linhas.map(paraDominio),
      });
      const situacao = situacaoDaObra({ ...escolha, concluida: lido });
      livros.push({ id: obra.id, version: obra.version, status: obra.status, situacao });
      continue;
    }
    videos.push({
      ...montarVideo(obra, ultimo, situacaoDaObra(escolha)),
      atividade: escolha.progressoEm ?? (instanteOuNulo(obra.created_at) as string),
    });
  }
  return {
    // Primeiro o que a pessoa mexeu por último.
    obras: videos
      .sort((a, b) => b.atividade.localeCompare(a.atividade))
      .map(({ atividade: _, ...video }) => video),
    livros,
  };
}

type Estante = Awaited<ReturnType<typeof carregarEstante>>;

function montarVideo(
  obra: Estante["obras"][number],
  ultimo: Estante["registros"][number] | undefined,
  situacao: Situacao,
) {
  const base = {
    id: obra.id,
    version: obra.version,
    kind: obra.kind as "series" | "film",
    title: obra.title,
    release_year: obra.release_year,
    season_episodes: obra.season_episodes,
    duration_minutes: obra.duration_minutes,
    status: obra.status,
    situacao,
  };
  if (obra.kind === "film") {
    const minuto = ultimo?.film_minute ?? null;
    return {
      ...base,
      temporada: null,
      vistos: null,
      totalDaTemporada: null,
      proximo: null,
      minuto,
      percentual: minuto === null ? null : (minuto / (obra.duration_minutes as number)) * 100,
    };
  }
  const posicao = posicaoNaSerie(
    obra.season_episodes ?? [],
    ultimo ? { temporada: ultimo.season as number, episodio: ultimo.episode as number } : null,
  );
  return {
    ...base,
    temporada: posicao.temporada,
    vistos: posicao.vistos,
    totalDaTemporada: posicao.total,
    proximo: posicao.proximo,
    minuto: null,
    percentual: posicao.percentual,
  };
}
