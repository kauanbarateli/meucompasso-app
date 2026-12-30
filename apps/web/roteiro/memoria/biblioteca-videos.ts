/** Filmes e séries do simulador sintético. As regras são as do módulo. */
import { alteracaoDeObra, novaSerie, novoAssistido, novoFilme } from "@app/biblioteca/contrato";
import {
  posicaoNaSerie,
  recusaDoEpisodio,
  recusaDoMinuto,
  situacaoDaObra,
} from "@app/biblioteca/dominio";
import type { Operacao, Recibo } from "@app/cliente/dados";

type Situacao = ReturnType<typeof situacaoDaObra>;

export interface Video {
  id: string;
  version: number;
  kind: "series" | "film";
  title: string;
  release_year: number | null;
  season_episodes: (number | null)[] | null;
  duration_minutes: number | null;
  status: Situacao | null;
  escolhidaEm: string | null;
  criadoEm: string;
  deleted: boolean;
}
export interface Assistido {
  id: string;
  obra: string;
  season: number | null;
  episode: number | null;
  minute: number | null;
  criadoEm: string;
  version: number;
  deleted: boolean;
}
export interface EstadoDosVideos {
  videos?: Video[];
  assistidos?: Assistido[];
}

const ultimoDe = (estado: EstadoDosVideos, obra: string) =>
  estado.assistidos?.filter((a) => a.obra === obra && !a.deleted).at(-1);

export function videosDaEstante(estado: EstadoDosVideos) {
  return (estado.videos ?? [])
    .filter((video) => !video.deleted)
    .map((video) => {
      const ultimo = ultimoDe(estado, video.id);
      const { escolhidaEm, criadoEm, deleted: _, ...base } = video;
      const situacao = situacaoDaObra({
        escolhida: video.status,
        escolhidaEm,
        progressoEm: ultimo?.criadoEm ?? null,
      });
      const atividade = ultimo?.criadoEm ?? criadoEm;
      if (video.kind === "film") {
        const minuto = ultimo?.minute ?? null;
        const percentual =
          minuto === null ? null : (minuto / (video.duration_minutes as number)) * 100;
        return {
          atividade,
          obra: {
            ...base,
            situacao,
            temporada: null,
            vistos: null,
            totalDaTemporada: null,
            proximo: null,
            minuto,
            percentual,
          },
        };
      }
      const posicao = posicaoNaSerie(
        video.season_episodes ?? [],
        ultimo ? { temporada: ultimo.season as number, episodio: ultimo.episode as number } : null,
      );
      return {
        atividade,
        obra: {
          ...base,
          situacao,
          temporada: posicao.temporada,
          vistos: posicao.vistos,
          totalDaTemporada: posicao.total,
          proximo: posicao.proximo,
          minuto: null,
          percentual: posicao.percentual,
        },
      };
    })
    .sort((a, b) => b.atividade.localeCompare(a.atividade))
    .map(({ obra }) => obra);
}

export function enviarVideo(estado: EstadoDosVideos, operacao: Operacao): Recibo | undefined {
  const { command, entity_id, operation_id, changes, created_at } = operacao;
  const valores = Object.fromEntries(
    Object.entries(changes).map(([campo, { next }]) => [campo, next]),
  );
  const recibo = (
    result: Recibo["result"],
    code: string | null,
    message: string | null,
    version: number | null,
  ): Recibo => ({ entity_id, operation_id, result, code, message, version });
  const recusado = (code = "invalido", message = "Confira os campos e tente de novo.") =>
    recibo("rejected", code, message, null);
  const aplicado = (version: number) => recibo("applied", null, null, version);
  estado.videos ??= [];
  estado.assistidos ??= [];
  const assistir = (
    id: string,
    obra: string,
    medida: Pick<Assistido, "season" | "episode" | "minute">,
  ) =>
    estado.assistidos?.push({
      id,
      obra,
      ...medida,
      criadoEm: created_at,
      version: 1,
      deleted: false,
    });
  const cadastrar = (
    dados: Pick<Video, "kind" | "title" | "release_year"> &
      Partial<Pick<Video, "season_episodes" | "duration_minutes">>,
  ) =>
    estado.videos?.push({
      season_episodes: null,
      duration_minutes: null,
      ...dados,
      id: entity_id,
      version: 1,
      status: null,
      escolhidaEm: null,
      criadoEm: created_at,
      deleted: false,
    });

  if (command === "criarSerie") {
    const lido = novaSerie.safeParse(valores);
    if (!lido.success) return recusado();
    const { season, episode, ...dados } = lido.data;
    cadastrar({ ...dados, kind: "series" });
    if (season > 1 || episode > 0) {
      assistir(crypto.randomUUID(), entity_id, { season, episode, minute: null });
    }
    return aplicado(1);
  }
  if (command === "criarFilme") {
    const lido = novoFilme.safeParse(valores);
    if (!lido.success) return recusado();
    const { initial_minute, ...dados } = lido.data;
    cadastrar({ ...dados, kind: "film" });
    if (initial_minute) {
      assistir(crypto.randomUUID(), entity_id, {
        season: null,
        episode: null,
        minute: initial_minute,
      });
    }
    return aplicado(1);
  }
  if (command === "registrarAssistido") {
    const lido = novoAssistido.safeParse(valores);
    if (!lido.success) return recusado();
    const { work_id, season, episode, minute, confirmed_rewind } = lido.data;
    const video = estado.videos.find((v) => v.id === work_id && !v.deleted);
    if (!video) return recusado("nao_encontrado", "Registro não encontrado.");
    const anterior = ultimoDe(estado, work_id);
    const recusa =
      minute !== null
        ? recusaDoMinuto({
            duracao: video.duration_minutes as number,
            minuto: minute,
            anterior: anterior?.minute ?? null,
            confirmouVolta: confirmed_rewind,
          })
        : recusaDoEpisodio({
            temporadas: video.season_episodes ?? [],
            destino: { temporada: season as number, episodio: episode as number },
            anterior: anterior
              ? { temporada: anterior.season as number, episodio: anterior.episode as number }
              : null,
            confirmouVolta: confirmed_rewind,
          });
    if (recusa) return recusado(recusa.motivo, recusa.mensagem);
    assistir(entity_id, work_id, { season, episode, minute });
    return aplicado(1);
  }
  if (command === "desfazerAssistido") {
    const registro = estado.assistidos.find((a) => a.id === entity_id);
    if (!registro) return recusado("nao_encontrado", "Registro não encontrado.");
    registro.deleted = true;
    registro.version += 1;
    return aplicado(registro.version);
  }
  if (!["alterarObra", "excluirObra", "desfazerExclusaoDeObra"].includes(command)) return undefined;
  const video = estado.videos.find((v) => v.id === entity_id);
  if (!video) return recusado("nao_encontrado", "Este roteiro só altera filmes e séries.");
  if (command === "alterarObra") {
    const lido = alteracaoDeObra.safeParse(valores);
    if (!lido.success) return recusado();
    Object.assign(video, lido.data);
    if (lido.data.status !== undefined) video.escolhidaEm = created_at;
  } else {
    video.deleted = command === "excluirObra";
  }
  video.version += 1;
  return aplicado(video.version);
}
