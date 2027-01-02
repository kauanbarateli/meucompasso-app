/**
 * As contas da Biblioteca sobre registros já lidos, sem banco nem tela. O serviço e o app sem conta
 * entregam os mesmos registros e saem com a mesma resposta e a mesma recusa.
 */
import type { Instante } from "@app/base/tempo";
import { CODIGOS, LIMITES } from "../contrato.ts";
import {
  montarProgressoDeLeitura,
  montarSemanaDeLeitura,
  obraDaLeituraAtual,
  recusaDoRegistro,
} from "../dominio.ts";
import { posicaoNaSerie, type Situacao, situacaoDaObra } from "./assistir.ts";
import { comCapa } from "./capas.ts";

export const INEXISTENTE = { code: "nao_encontrado", message: "Registro não encontrado." };

export const RECUSAS_DE_OBRA = {
  comRegistros: { code: "livro_com_registros", message: "Este livro já tem leitura registrada." },
  capaSoEmLivro: { code: "invalido", message: "Capa só se escolhe em livro." },
  medidaDeOutroTipo: { code: "invalido", message: "Essa medida não é deste tipo de obra." },
};

export const RECUSAS_DE_SESSAO = {
  emAndamento: {
    code: CODIGOS.leituraEmAndamento,
    message: "Já há uma leitura em andamento. Termine ou descarte antes de começar outra.",
  },
  jaPausada: { code: "invalido", message: "Esta leitura já está pausada." },
  jaAndando: { code: "invalido", message: "Esta leitura já está andando." },
};

export const RECUSAS_DE_NOTA = {
  obra: INEXISTENTE,
  // De outra conta, inexistente ou excluída: a mesma resposta.
  nota: { code: CODIGOS.notaIndisponivel, message: "Esta nota não está disponível." },
  repetida: { code: CODIGOS.notaJaLigada, message: "Esta nota já está nesta obra." },
};

/* Registros de leitura */

export interface RegistroGravado {
  id: string;
  read_on: string;
  created_at: Date | string;
  /** A ordem de criação. No banco é um número grande, e por isso chega como texto. */
  entry_order: string | number;
  page: number | null;
  minutes: number | null;
}

export function paraDominio(registro: RegistroGravado) {
  return {
    id: registro.id,
    dia: registro.read_on,
    criadoEm: new Date(registro.created_at).toISOString(),
    ordem: Number(registro.entry_order),
    pagina: registro.page,
    minutos: registro.minutes,
  };
}

type RegistroNoDominio = ReturnType<typeof paraDominio>;

export interface LivroGravado {
  id: string;
  page_count: number | null;
  cover_id: number | null;
}

export function montarBiblioteca<Livro extends LivroGravado>({
  hoje,
  livros,
  registros,
}: {
  hoje: string;
  /** Do mais novo para o mais antigo. */
  livros: Livro[];
  registros: (RegistroNoDominio & { obra: string })[];
}) {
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

export function montarLeituraAtual<Livro extends LivroGravado, Fuso extends string>({
  livro,
  registros,
  fuso,
}: {
  livro: Livro | null | undefined;
  registros: RegistroNoDominio[];
  fuso: Fuso;
}) {
  if (!livro) return { livro: null, fuso };
  return {
    fuso,
    livro: {
      ...comCapa(livro),
      progresso: montarProgressoDeLeitura({ total: livro.page_count, registros }),
    },
  };
}

/* Estante */

export interface ObraGravada {
  id: string;
  version: number;
  kind: "book" | "series" | "film";
  title: string;
  page_count: number | null;
  release_year: number | null;
  season_episodes: (number | null)[] | null;
  duration_minutes: number | null;
  status: Situacao | null;
  status_at: Date | string | null;
  created_at: Date | string;
}

export interface ProgressoGravado extends RegistroGravado {
  work_id: string;
  season: number | null;
  episode: number | null;
  film_minute: number | null;
}

const instanteOuNulo = (valor: Date | string | null | undefined) =>
  valor ? new Date(valor).toISOString() : null;

export function montarEstante({
  obras,
  registros,
}: {
  /** Da mais nova para a mais antiga. */
  obras: ObraGravada[];
  /** Os que não foram desfeitos, na ordem de criação. */
  registros: ProgressoGravado[];
}) {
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

function montarVideo(obra: ObraGravada, ultimo: ProgressoGravado | undefined, situacao: Situacao) {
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

/* Página e edição de registro */

export function conferirPagina(
  pagina: number | null,
  total: number | null,
  paginaAnterior: number | null,
  confirmouVolta: boolean,
) {
  const mensagem = recusaDoRegistro({ pagina, total, paginaAnterior, confirmouVolta });
  if (!mensagem) return null;
  return {
    code:
      pagina !== null && total !== null && pagina > total
        ? CODIGOS.paginaAcimaDoTotal
        : CODIGOS.confirmarVolta,
    message: mensagem,
  };
}

export interface MudancaNaLeitura {
  page?: number | null;
  minutes?: number | null;
  deleted?: boolean;
  confirmed_rewind?: boolean;
}

/** O que a edição deixa no registro, ou por que não pode, antes de olhar o livro. */
export function aplicarMudancaNaLeitura<
  Atual extends { page: number | null; minutes: number | null; deleted_at: unknown },
>(atual: Atual, { page, minutes, deleted }: MudancaNaLeitura) {
  if (atual.deleted_at !== null && deleted === undefined) return { recusa: INEXISTENTE };
  // Na exclusão, as medidas servem para conferir o que a pessoa viu.
  if (deleted === true && (page !== atual.page || minutes !== atual.minutes)) {
    return {
      recusa: { code: "invalido", message: "Confira as medidas do registro antes de excluir." },
    };
  }
  return {
    depois: {
      ...atual,
      page: page === undefined ? atual.page : page,
      minutes: minutes === undefined ? atual.minutes : minutes,
    },
  };
}

export const semMedida = (registro: { page: number | null; minutes: number | null }) =>
  registro.page === null && registro.minutes === null
    ? { code: "invalido", message: "Preencha a página, os minutos ou os dois." }
    : null;

/**
 * A página em que o livro fica depois da edição. `ultimas` são os dois registros com página mais
 * recentes do livro, do mais novo para o mais antigo, como estão gravados.
 */
export function recusaDaPaginaDepois<Registro extends RegistroGravado>(
  depois: Registro,
  ultimas: Registro[],
  { total, excluindo, confirmou }: { total: number | null; excluindo: boolean; confirmou: boolean },
) {
  const outros = ultimas.filter((linha) => linha.id !== depois.id);
  const paginaNova = montarProgressoDeLeitura({
    total,
    registros: (excluindo ? outros : [...outros, depois]).map(paraDominio),
  }).pagina;
  return conferirPagina(paginaNova, total, ultimas[0]?.page ?? null, confirmou);
}

/* Leitura em andamento */

export interface SessaoEmCurso {
  status: "andando" | "pausada";
  /** O tempo dos trechos já fechados. */
  accumulated_ms: number;
  /** O último toque: o começo do trecho em curso, ou a hora da pausa. */
  marked_at: string;
}

const MINUTO = 60_000;
/** Até onde o começo informado por um pedido atrasado pode voltar. */
export const ATRASO_MAXIMO = 24 * 60 * MINUTO;

/** A hora do toque, sem passar do presente nem voltar antes do que já está marcado. */
export function horaDoToque(at: string | undefined, desde: number, agora: Instante): string {
  const presente = Date.parse(agora);
  const informada = at === undefined ? presente : Date.parse(at);
  return new Date(Math.max(desde, Math.min(informada, presente))).toISOString();
}

export const tempoAte = (sessao: SessaoEmCurso, quando: string) =>
  sessao.accumulated_ms +
  (sessao.status === "andando" ? Date.parse(quando) - Date.parse(sessao.marked_at) : 0);

/** Os minutos que o fim da leitura grava quando a pessoa não corrige o tempo. */
export function minutosDaSessao(sessao: SessaoEmCurso, at: string | undefined, agora: Instante) {
  const quando = horaDoToque(at, Date.parse(sessao.marked_at), agora);
  const contados = Math.round(tempoAte(sessao, quando) / MINUTO);
  return Math.min(LIMITES.medida, Math.max(1, contados));
}

export function montarSessao<
  Livro extends LivroGravado & { version: number; edition: string | null },
>({
  livro,
  sessao,
  registros,
  agora,
}: {
  livro: Livro | null | undefined;
  sessao: (SessaoEmCurso & { id: string; version: number }) | null | undefined;
  registros: RegistroNoDominio[];
  agora: Instante;
}) {
  if (!livro || !sessao) return { sessao: null, agora };
  const { id, version: _, edition: __, ...dados } = comCapa(livro);
  return {
    agora,
    sessao: {
      ...dados,
      id: sessao.id,
      version: sessao.version,
      work_id: id,
      page: montarProgressoDeLeitura({ total: livro.page_count, registros }).pagina,
      status: sessao.status,
      accumulated_ms: sessao.accumulated_ms,
      started_at: sessao.status === "andando" ? sessao.marked_at : null,
    },
  };
}
