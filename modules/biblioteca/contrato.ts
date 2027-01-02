import { diaCivil, fuso } from "@app/base/tempo";
import { z } from "zod";
import { recusaDoRegistro } from "./dominio.ts";
import { MOTIVOS, SITUACOES } from "./lib/assistir.ts";

export const LIMITES = {
  titulo: 200,
  autor: 200,
  edicao: 100,
  medida: 2_147_483_647,
  historico: 20,
  temporadas: 100,
  episodios: 10_000,
  duracao: 100_000,
  anoMinimo: 1800,
  anoMaximo: 2200,
  capitulos: 10_000,
  ligacoes: 500,
  notasParaLigar: 100,
} as const;
export const CODIGOS = {
  paginaAcimaDoTotal: "pagina_acima_do_total",
  confirmarVolta: "confirmar_volta_de_paginas",
  assistido: MOTIVOS,
  notaIndisponivel: "nota_indisponivel",
  notaJaLigada: "nota_ja_ligada",
  referencia: "referencia_fora_da_obra",
  leituraEmAndamento: "leitura_em_andamento",
} as const;

const texto = (maximo: number) =>
  z.string().refine((valor) => !valor.includes("\u0000") && [...valor].length <= maximo);
const titulo = texto(LIMITES.titulo).refine((valor) => valor.trim().length > 0);
const autor = texto(LIMITES.autor).nullable();
const edicao = texto(LIMITES.edicao).nullable();
const pagina = z.number().int().min(0).max(LIMITES.medida).nullable();
const medida = z.number().int().min(1).max(LIMITES.medida).nullable();
const id = z.uuid().toLowerCase();
const versao = z.number().int().positive();
const dia = z.string().refine((valor) => {
  try {
    diaCivil(valor);
    return true;
  } catch {
    return false;
  }
});

/** Só o comando da foto aceita identificadores privados. */
export const mudancaDaFoto = z
  .strictObject({
    pending_photo_id: id.nullable().optional(),
    photo_id: id.nullable().optional(),
    cover_id: z.null().optional(),
  })
  .refine(
    (dados) =>
      (dados.photo_id !== undefined || dados.pending_photo_id !== undefined) &&
      (dados.photo_id === undefined ? dados.cover_id === undefined : !dados.pending_photo_id),
  );

/** O número da capa na Open Library. */
const capaEscolhida = z.number().int().min(1).max(LIMITES.medida);

export const novoLivro = z.strictObject({
  title: titulo,
  author: autor,
  edition: edicao,
  page_count: medida,
  initial_page: pagina,
  cover_id: capaEscolhida.nullable().optional(),
});

const recusasDoLivroNovo: Record<string, string> = {
  title: `Use um título de até ${LIMITES.titulo} caracteres.`,
  author: `Use até ${LIMITES.autor} caracteres no autor.`,
  edition: `Use até ${LIMITES.edicao} caracteres na edição.`,
  page_count: "O total de páginas precisa ser de 1 em diante.",
  initial_page: "Confira a página em que você está.",
  cover_id: "Escolha a capa outra vez.",
};

/** O que o serviço recusaria num livro novo, para a tela dizer antes de enviar. */
export function recusaDoNovoLivro(
  campos: Readonly<Record<string, string | number | null>>,
): { nome: string; mensagem: string } | null {
  const lido = novoLivro.safeParse(campos);
  if (!lido.success) {
    const nome = String(lido.error.issues[0]?.path[0] ?? "title");
    return { nome, mensagem: recusasDoLivroNovo[nome] ?? "Confira os dados do livro." };
  }
  const { initial_page, page_count } = lido.data;
  const mensagem = recusaDoRegistro({
    pagina: initial_page,
    total: page_count,
    paginaAnterior: null,
    confirmouVolta: false,
  });
  return mensagem ? { nome: "initial_page", mensagem } : null;
}

export const novoRegistroDeLeitura = z
  .strictObject({
    work_id: id,
    page: pagina,
    minutes: medida,
    confirmed_rewind: z.boolean(),
  })
  .refine(({ page, minutes }) => page !== null || minutes !== null);

export const correcaoDeLeitura = z
  .strictObject({
    page: pagina.optional(),
    minutes: medida.optional(),
    confirmed_rewind: z.boolean().optional(),
  })
  .refine(({ page, minutes }) => page !== undefined || minutes !== undefined);

export const exclusaoDeLeitura = z.strictObject({
  deleted: z.literal(true),
  page: pagina,
  minutes: medida,
  confirmed_rewind: z.boolean().optional(),
});
export const restauracaoDeLeitura = z.strictObject({
  deleted: z.literal(false),
  confirmed_rewind: z.boolean().optional(),
});
export const historicoPedido = z.strictObject({
  id,
  registro: id.optional(),
  offset: z.coerce.number<string | number>().int().nonnegative().optional(),
});

const progresso = z.object({
  pagina,
  percentual: z.number().min(0).max(100).nullable(),
  minutos: z.number().int().nonnegative(),
  lido: z.boolean(),
});
export const livroLido = z.object({
  id,
  version: versao,
  title: titulo,
  author: autor,
  edition: edicao,
  page_count: medida,
  // Opcionais para o app já instalado, que lê respostas sem eles.
  cover_id: capaEscolhida.nullable().optional(),
  capa: z.string().nullable().optional(),
  photo_id: id.nullable().optional(),
  pending_photo_id: id.nullable().optional(),
  progresso,
});
export const respostaBiblioteca = z.object({
  livros: z.array(livroLido),
  leituraAtual: id.nullable(),
  semana: z.object({
    hoje: dia,
    inicio: dia,
    fim: dia,
    minutos: z.number().int().nonnegative(),
    diasDeLeitura: z.number().int().min(0).max(7),
    dias: z
      .array(z.object({ dia, minutos: z.number().int().nonnegative(), temRegistro: z.boolean() }))
      .length(7),
    ultimaSessao: medida,
  }),
  /** Só vem, e verdadeiro, quando a busca de capas está ligada. */
  busca_de_capas: z.boolean().optional(),
});
export const respostaLeituraAtual = z.object({
  livro: livroLido.nullable(),
  fuso: z.string().transform((nome, contexto) => {
    try {
      return fuso(nome);
    } catch {
      contexto.addIssue({ code: "custom", message: "Fuso desconhecido." });
      return z.NEVER;
    }
  }),
});
export const registroLido = z.object({
  id,
  version: versao,
  read_on: dia,
  page: pagina,
  minutes: medida,
});
export const respostaHistorico = z.object({
  registros: z.array(registroLido),
  mais: z.boolean(),
});

const ano = z.number().int().min(LIMITES.anoMinimo).max(LIMITES.anoMaximo).nullable();
const temporada = z.number().int().min(1).max(LIMITES.temporadas);
const episodio = z.number().int().min(0).max(LIMITES.episodios);
const minuto = z.number().int().min(0).max(LIMITES.duracao);
const duracao = z.number().int().min(1).max(LIMITES.duracao);
/** Uma posição por temporada, com o total de episódios quando a pessoa sabe. */
const temporadas = z
  .array(z.number().int().min(1).max(LIMITES.episodios).nullable())
  .min(1)
  .max(LIMITES.temporadas);
const situacao = z.enum(SITUACOES);

export const novaSerie = z.strictObject({
  title: titulo,
  release_year: ano,
  season_episodes: temporadas,
  /** Onde a pessoa está: a temporada e quantos episódios dela já viu. */
  season: temporada,
  episode: episodio,
});

export const novoFilme = z.strictObject({
  title: titulo,
  release_year: ano,
  duration_minutes: duracao,
  initial_minute: minuto.nullable(),
});

export const novoAssistido = z
  .strictObject({
    work_id: id,
    season: temporada.nullable(),
    episode: episodio.nullable(),
    minute: minuto.nullable(),
    confirmed_rewind: z.boolean(),
  })
  // Série leva temporada e episódio; filme leva o minuto.
  .refine(({ season, episode, minute }) =>
    minute === null ? season !== null && episode !== null : season === null && episode === null,
  );

export const exclusaoDeAssistido = z.strictObject({ deleted: z.literal(true) });

export const alteracaoDeObra = z
  .strictObject({
    title: titulo.optional(),
    release_year: ano.optional(),
    season_episodes: temporadas.optional(),
    duration_minutes: duracao.optional(),
    status: situacao.nullable().optional(),
    cover_id: capaEscolhida.nullable().optional(),
  })
  .refine((campos) => Object.values(campos).some((valor) => valor !== undefined));

// Hífens e espaços são de quem copia o número da contracapa.
const isbn = z
  .string()
  .transform((valor) => valor.replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^(\d{9}[\dXx]|\d{13})$/));

/** O que sai para a Open Library: só o que descreve o livro. */
export const buscaDeCapas = z
  .strictObject({
    title: titulo.optional(),
    author: texto(LIMITES.autor).optional(),
    isbn: isbn.optional(),
  })
  .refine((pedido) => pedido.title !== undefined || pedido.isbn !== undefined);

export const respostaCapas = z.object({
  situacao: z.enum(["ok", "desligada", "indisponivel"]),
  capas: z.array(
    z.object({
      cover_id: capaEscolhida,
      title: z.string(),
      author: z.string().nullable(),
      year: z.number().int().nullable(),
      preview: z.string(),
    }),
  ),
});

/** A hora em que a pessoa tocou, para o pedido que só sai depois. Sem ela, vale a do serviço. */
const horario = z.iso.datetime().optional();

export const novaSessaoDeLeitura = z.strictObject({ work_id: id, at: horario });
export const pausaDeLeitura = z.strictObject({ status: z.literal("pausada"), at: horario });
export const retomadaDeLeitura = z.strictObject({ status: z.literal("andando"), at: horario });
export const fimDeLeitura = z.strictObject({
  status: z.literal("concluida"),
  page: pagina,
  /** O total corrigido pela pessoa. Sem ele, vale o tempo do cronômetro. */
  minutes: medida.unwrap().optional(),
  confirmed_rewind: z.boolean(),
  at: horario,
});
export const descarteDeLeitura = z.strictObject({ status: z.literal("descartada") });

export const respostaSessaoDeLeitura = z.object({
  sessao: z
    .object({
      id,
      version: versao,
      work_id: id,
      title: titulo,
      author: autor,
      page_count: medida,
      page: pagina,
      cover_id: capaEscolhida.nullable(),
      capa: z.string().nullable(),
      photo_id: id.nullable().optional(),
      status: z.enum(["andando", "pausada"]),
      accumulated_ms: z.number().int().nonnegative(),
      started_at: z.string().nullable(),
    })
    .nullable(),
  /** O relógio do serviço, para o cronômetro não depender do relógio do aparelho. */
  agora: z.string(),
});

export const exclusaoDeObra = z.strictObject({ deleted: z.literal(true) });
export const restauracaoDeObra = z.strictObject({ deleted: z.literal(false) });

export const obraAssistida = z.object({
  id,
  version: versao,
  kind: z.enum(["series", "film"]),
  title: titulo,
  release_year: ano,
  season_episodes: temporadas.nullable(),
  duration_minutes: duracao.nullable(),
  status: situacao.nullable(),
  situacao,
  temporada: temporada.nullable(),
  vistos: episodio.nullable(),
  totalDaTemporada: z.number().int().positive().nullable(),
  proximo: z.object({ temporada, episodio: z.number().int().positive() }).nullable(),
  minuto: minuto.nullable(),
  percentual: z.number().min(0).max(100).nullable(),
});

/** Os filmes e séries, e a situação de cada livro. */
export const respostaEstante = z.object({
  obras: z.array(obraAssistida),
  livros: z.array(z.object({ id, version: versao, status: situacao.nullable(), situacao })),
});

/*
 * Só no app sem conta: a consulta `obrasExcluidas` traz o que foi excluído e ainda pode voltar, sem
 * prazo, e `desfazerExclusaoDeObra` devolve. `esvaziarObrasExcluidas` apaga tudo de vez: vai com
 * `observed_version: null` e sem mudanças.
 */
export const respostaDosExcluidos = z.object({
  obras: z.array(
    z.object({ id, version: versao, tipo: z.enum(["book", "series", "film"]), titulo }),
  ),
});

const posicao = (maximo: number) => z.number().int().min(1).max(maximo).nullable();

export const novaNotaDaObra = z.strictObject({
  work_id: id,
  note_id: id,
  chapter: posicao(LIMITES.capitulos),
  page: medida,
  season: temporada.nullable(),
  episode: posicao(LIMITES.episodios),
});
export const religacaoDeNota = z.strictObject({ removed: z.literal(false) });

export const notaDaObraLida = z.object({
  id,
  version: versao,
  obra: z.object({ id, tipo: z.enum(["book", "series", "film"]), titulo }),
  /** Título e endereço vêm de Notas a cada leitura; aqui não se guarda nenhum dos dois. */
  nota: z.object({ id, titulo: z.string(), destino: z.string() }),
  chapter: posicao(LIMITES.capitulos),
  page: medida,
  season: temporada.nullable(),
  episode: posicao(LIMITES.episodios),
});

/** `disponiveis` nulo quer dizer que as notas não estão ao alcance. */
export const respostaNotasDasObras = z.object({
  ligacoes: z.array(notaDaObraLida),
  disponiveis: z.array(z.object({ id, titulo: z.string() })).nullable(),
});

export type NotaLigada = z.infer<typeof notaDaObraLida>;
export type NotasDasObras = z.infer<typeof respostaNotasDasObras>;
export type EntradaNotaDaObra = z.infer<typeof novaNotaDaObra>;
export type EntradaSerie = z.infer<typeof novaSerie>;
export type EntradaFilme = z.infer<typeof novoFilme>;
export type EntradaAssistido = z.infer<typeof novoAssistido>;
export type AlteracaoDeObra = z.infer<typeof alteracaoDeObra>;
export type ObraAssistida = z.infer<typeof obraAssistida>;
export type Estante = z.infer<typeof respostaEstante>;
export type ObrasExcluidas = z.infer<typeof respostaDosExcluidos>;
export type EntradaLivro = z.infer<typeof novoLivro>;
export type EntradaLeitura = z.infer<typeof novoRegistroDeLeitura>;
export type LivroLido = z.infer<typeof livroLido>;
export type RegistroLido = z.infer<typeof registroLido>;
export type ResumoBiblioteca = z.infer<typeof respostaBiblioteca>;
export type BuscaDeCapas = z.input<typeof buscaDeCapas>;
export type CapasAchadas = z.infer<typeof respostaCapas>;
export type SessaoDeLeitura = z.infer<typeof respostaSessaoDeLeitura>["sessao"];
export type EntradaSessaoDeLeitura = z.infer<typeof novaSessaoDeLeitura>;
export type EntradaFimDeLeitura = z.infer<typeof fimDeLeitura>;

/** Como este registro aparece quando ligado a outro (ADR 0099). O Mac sem rede usa o mesmo. */
export const TIPO_VINCULAVEL = { tipo: "livro", titulo: "Livros", icone: "biblioteca" } as const;
