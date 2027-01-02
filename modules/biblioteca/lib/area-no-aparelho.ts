/**
 * A área da Biblioteca no aparelho: as consultas e os comandos que a tela já usa, com as regras do
 * serviço. Obra, registro, nota ligada e leitura em andamento são registros da cópia. A foto do
 * livro não passa por aqui: quem a guarda é o app, pela porta de fotos.
 */
import { diaCivilDe, type Instante } from "@app/base/tempo";
import type {
  AlteracaoDaArea,
  AreaDeFora,
  AreaLocal,
  ComandoJunto,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  Impedimento,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import { z } from "zod";
import {
  type AlteracaoDeObra,
  alteracaoDeObra,
  buscaDeCapas,
  CODIGOS,
  correcaoDeLeitura,
  descarteDeLeitura,
  type EntradaAssistido,
  type EntradaFilme,
  type EntradaFimDeLeitura,
  type EntradaLeitura,
  type EntradaLivro,
  type EntradaNotaDaObra,
  type EntradaSerie,
  type EntradaSessaoDeLeitura,
  exclusaoDeAssistido,
  exclusaoDeLeitura,
  exclusaoDeObra,
  fimDeLeitura,
  historicoPedido,
  LIMITES,
  novaNotaDaObra,
  novaSerie,
  novaSessaoDeLeitura,
  novoAssistido,
  novoFilme,
  novoLivro,
  novoRegistroDeLeitura,
  pausaDeLeitura,
  religacaoDeNota,
  restauracaoDeLeitura,
  restauracaoDeObra,
  retomadaDeLeitura,
  TIPO_VINCULAVEL,
} from "../contrato.ts";
import { type Recusa, recusaDaNovaMedida, recusaDoEpisodio, recusaDoMinuto } from "./assistir.ts";
import { type CatalogoDeCapas, enderecoDaCapa } from "./capas.ts";
import {
  ATRASO_MAXIMO,
  aplicarMudancaNaLeitura,
  conferirPagina,
  horaDoToque,
  INEXISTENTE,
  type MudancaNaLeitura,
  minutosDaSessao,
  montarBiblioteca,
  montarEstante,
  montarLeituraAtual,
  montarSessao,
  type ObraGravada,
  paraDominio,
  RECUSAS_DE_NOTA,
  RECUSAS_DE_OBRA,
  RECUSAS_DE_SESSAO,
  type RegistroGravado,
  recusaDaPaginaDepois,
  semMedida,
  tempoAte,
} from "./montagem.ts";
import { recusaDaReferencia } from "./referencia.ts";

/** O que a Biblioteca pede a quem guarda as notas. Quem monta o app liga. */
export interface NotasNoAparelho {
  /** Só as que existem e não foram excluídas. */
  ler(
    leitura: LeituraDaArea,
    ids: readonly string[],
  ): ReadonlyMap<string, { titulo: string; destino: string }>;
  listar(leitura: LeituraDaArea, limite: number): readonly { id: string; titulo: string }[];
}

const OBRA = "obra";
const LEITURA = "registro_de_leitura";
const ASSISTIDO = "registro_assistido";
const NOTA = "nota_da_obra";
const SESSAO = "sessao_de_leitura";
const LOTE_DO_ESVAZIAR = 1_000;

interface Marcas {
  changed_at: Instante;
  changed_channel: string;
}
interface ObraGuardada extends Marcas, Omit<ObraGravada, "id" | "version"> {
  author: string | null;
  edition: string | null;
  cover_id: number | null;
  deleted_at: Instante | null;
}
interface ProgressoGuardado extends Marcas {
  work_id: string;
  read_on: string;
  entry_order: number;
  created_at: Instante;
  deleted_at: Instante | null;
}
interface LeituraGuardada extends ProgressoGuardado {
  page: number | null;
  minutes: number | null;
}
interface AssistidoGuardado extends ProgressoGuardado {
  season: number | null;
  episode: number | null;
  film_minute: number | null;
}
interface NotaGuardada extends Marcas {
  work_id: string;
  note_id: string;
  chapter: number | null;
  page: number | null;
  season: number | null;
  episode: number | null;
  removed_at: Instante | null;
  removed_with_work: boolean;
  created_at: Instante;
}
interface SessaoGuardada extends Marcas {
  work_id: string;
  /** Encerrada e descartada ficam, para o identificador continuar usado. */
  status: "andando" | "pausada" | "concluida" | "descartada";
  accumulated_ms: number;
  marked_at: string;
}
type SessaoAberta = SessaoGuardada & { status: "andando" | "pausada" };

type Linha<T> = T & { id: string; version: number };

const linhaDe = <T>({ entity_id, version, fields }: RegistroLocal) =>
  ({ ...fields, id: entity_id, version }) as unknown as Linha<T>;

function gravado<T>(leitura: LeituraDaArea, tipo: string, id: string): Linha<T> | undefined {
  const registro = leitura.registro(tipo, id);
  return registro && linhaDe<T>(registro);
}

const todos = <T>(leitura: LeituraDaArea, tipo: string): Linha<T>[] =>
  leitura.registros(tipo).map((registro) => linhaDe<T>(registro));

const gravar = (
  escrita: EscritaDaArea,
  type: string,
  entity_id: string,
  version: number,
  fields: object,
) => escrita.gravar({ type, entity_id, version, fields: fields as RegistroLocal["fields"] });

/** Grava por cima do que está guardado, na versão pedida. */
function mudar<T>(
  escrita: EscritaDaArea,
  tipo: string,
  id: string,
  version: number,
  campos: Partial<T>,
) {
  const atual = escrita.registro(tipo, id);
  if (atual) gravar(escrita, tipo, id, version, { ...atual.fields, ...campos });
}

const marcas = ({ agora, canal }: Pick<AlteracaoDaArea, "agora" | "canal">): Marcas => ({
  changed_at: agora,
  changed_channel: canal,
});

/* Obras */

const obraViva = (leitura: LeituraDaArea, id: string) => {
  const obra = gravado<ObraGuardada>(leitura, OBRA, id);
  return obra && obra.deleted_at === null ? obra : undefined;
};

const livroVivo = (leitura: LeituraDaArea, id: string) => {
  const obra = obraViva(leitura, id);
  return obra?.kind === "book" ? obra : undefined;
};

const obrasVivas = (leitura: LeituraDaArea) =>
  todos<ObraGuardada>(leitura, OBRA).filter(({ deleted_at }) => deleted_at === null);

const maisNovas = (a: Linha<{ created_at: Date | string }>, b: typeof a) =>
  String(b.created_at).localeCompare(String(a.created_at)) || b.id.localeCompare(a.id);

const mexidasPorUltimo = (a: Linha<Marcas>, b: Linha<Marcas>) =>
  b.changed_at.localeCompare(a.changed_at) || a.id.localeCompare(b.id);

const livrosVivos = (leitura: LeituraDaArea) =>
  obrasVivas(leitura).filter(({ kind }) => kind === "book");

/** O livro como o serviço o entrega. A foto fica com o app, e aqui não tem identificador. */
const comoLivro = ({
  id,
  version,
  title,
  author,
  edition,
  page_count,
  cover_id,
}: Linha<ObraGuardada>) => ({
  id,
  version,
  title,
  author,
  edition,
  page_count,
  cover_id,
  photo_id: null,
});

/* Registros */

const naOrdem = <T extends { entry_order: number }>(linhas: T[]) =>
  linhas.sort((a, b) => a.entry_order - b.entry_order);

/** Os registros de leitura que valem: não excluídos, de livro que ainda existe. */
function leiturasAtivas(leitura: LeituraDaArea) {
  const livros = new Set(livrosVivos(leitura).map(({ id }) => id));
  return naOrdem(
    todos<LeituraGuardada>(leitura, LEITURA).filter(
      ({ deleted_at, work_id }) => deleted_at === null && livros.has(work_id),
    ),
  );
}

const leiturasDoLivro = (leitura: LeituraDaArea, livro: string) =>
  leiturasAtivas(leitura).filter(({ work_id }) => work_id === livro);

/** Do mais recente para o mais antigo, só os que dizem a página. */
const ultimasPaginas = (leitura: LeituraDaArea, livro: string) =>
  leiturasDoLivro(leitura, livro)
    .filter(({ page }) => page !== null)
    .sort((a, b) => b.read_on.localeCompare(a.read_on) || b.entry_order - a.entry_order);

const assistidosAtivos = (leitura: LeituraDaArea, obra: string) =>
  naOrdem(
    todos<AssistidoGuardado>(leitura, ASSISTIDO).filter(
      ({ deleted_at, work_id }) => deleted_at === null && work_id === obra,
    ),
  );

const progressoDaObra = (leitura: LeituraDaArea, obra: string) => [
  ...todos<LeituraGuardada>(leitura, LEITURA).filter(({ work_id }) => work_id === obra),
  ...todos<AssistidoGuardado>(leitura, ASSISTIDO).filter(({ work_id }) => work_id === obra),
];

/** A ordem de criação, uma só para leitura e para o que se assiste. */
const proximaOrdem = (leitura: LeituraDaArea) =>
  [
    ...todos<ProgressoGuardado>(leitura, LEITURA),
    ...todos<ProgressoGuardado>(leitura, ASSISTIDO),
  ].reduce((maior, { entry_order }) => Math.max(maior, entry_order), 0) + 1;

function novoProgresso(
  escrita: EscritaDaArea,
  alteracao: AlteracaoDaArea,
  obra: string,
): ProgressoGuardado {
  return {
    work_id: obra,
    read_on: diaCivilDe(alteracao.agora, alteracao.fuso),
    entry_order: proximaOrdem(escrita),
    created_at: alteracao.agora,
    deleted_at: null,
    ...marcas(alteracao),
  };
}

const lerProgresso = (
  leitura: LeituraDaArea,
  id: string,
): Linha<LeituraGuardada | AssistidoGuardado> | undefined =>
  gravado<LeituraGuardada>(leitura, LEITURA, id) ??
  gravado<AssistidoGuardado>(leitura, ASSISTIDO, id);

/* Notas ligadas */

const ligacoesDaObra = (leitura: LeituraDaArea, obra: string) =>
  todos<NotaGuardada>(leitura, NOTA).filter(({ work_id }) => work_id === obra);

const jaLigada = (leitura: LeituraDaArea, obra: string, nota: string) =>
  ligacoesDaObra(leitura, obra).find(
    ({ note_id, removed_at }) => note_id === nota && removed_at === null,
  );

/** A obra excluída solta as notas dela; desfeita a exclusão, elas voltam. A nota não é tocada. */
function acompanharAObra(escrita: EscritaDaArea, obra: string, saindo: boolean, agora: Instante) {
  for (const ligacao of ligacoesDaObra(escrita, obra)) {
    if (saindo ? ligacao.removed_at !== null : !ligacao.removed_with_work) continue;
    mudar<NotaGuardada>(escrita, NOTA, ligacao.id, ligacao.version + 1, {
      removed_at: saindo ? agora : null,
      removed_with_work: saindo,
      changed_at: agora,
    });
  }
}

/* Leitura em andamento */

const aberta = (sessao: Linha<SessaoGuardada>): sessao is Linha<SessaoAberta> =>
  sessao.status === "andando" || sessao.status === "pausada";

const sessaoAberta = (leitura: LeituraDaArea, id: string) => {
  const sessao = gravado<SessaoGuardada>(leitura, SESSAO, id);
  return sessao && aberta(sessao) && livroVivo(leitura, sessao.work_id) ? sessao : undefined;
};

/** A que está correndo ou parada: uma só por vez. */
const sessaoEmCurso = (leitura: LeituraDaArea) =>
  todos<SessaoGuardada>(leitura, SESSAO)
    .filter(aberta)
    .find(({ work_id }) => livroVivo(leitura, work_id));

/* Entidades */

function versaoDe<T extends Marcas>(
  linha: Linha<T> | undefined,
  campos: (linha: Linha<T>) => Record<string, unknown>,
) {
  return linha
    ? {
        versao: linha.version,
        campos: campos(linha),
        alteradoEm: linha.changed_at,
        canal: linha.changed_channel,
      }
    : null;
}

const semExclusao = () => {
  throw new Error("Este registro da Biblioteca não se exclui por este caminho.");
};

function novaObra(
  escrita: EscritaDaArea,
  id: string,
  alteracao: AlteracaoDaArea,
  campos: Pick<ObraGuardada, "kind" | "title"> & Partial<ObraGuardada>,
) {
  gravar(escrita, OBRA, id, alteracao.versao, {
    author: null,
    edition: null,
    page_count: null,
    release_year: null,
    season_episodes: null,
    duration_minutes: null,
    status: null,
    status_at: null,
    cover_id: null,
    ...campos,
    created_at: alteracao.agora,
    deleted_at: null,
    ...marcas(alteracao),
  });
}

/** A obra, de qualquer tipo. O comando que só serve a um tipo confere no impedimento. */
const entidadeDaObra: EntidadeLocal = {
  tipo: OBRA,
  ler: (leitura, id) =>
    versaoDe(gravado<ObraGuardada>(leitura, OBRA, id), (obra) => ({
      title: obra.title,
      author: obra.author,
      edition: obra.edition,
      page_count: obra.page_count,
      release_year: obra.release_year,
      season_episodes: obra.season_episodes,
      duration_minutes: obra.duration_minutes,
      status: obra.status,
      cover_id: obra.cover_id,
      deleted: obra.deleted_at !== null,
    })),
  inserir(escrita, id, alteracao) {
    const { initial_page, cover_id, ...dados } = alteracao.campos as unknown as EntradaLivro;
    novaObra(escrita, id, alteracao, { ...dados, kind: "book", cover_id: cover_id ?? null });
    // O registro que nasce com a obra leva o identificador dela.
    if (initial_page !== null) {
      gravar(escrita, LEITURA, id, 1, {
        ...novoProgresso(escrita, alteracao, id),
        page: initial_page,
        minutes: null,
      });
    }
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    const { status, deleted, ...dados } = campos as AlteracaoDeObra & { deleted?: boolean };
    mudar<ObraGuardada>(escrita, OBRA, id, versao, {
      ...(Object.fromEntries(
        Object.entries(dados).filter(([, valor]) => valor !== undefined),
      ) as Partial<ObraGuardada>),
      ...(status === undefined ? {} : { status, status_at: agora }),
      ...(deleted === undefined ? {} : { deleted_at: deleted ? agora : null }),
      ...marcas({ agora, canal }),
    });
    if (deleted === undefined) return;
    acompanharAObra(escrita, id, deleted, agora);
    // Livro excluído não deixa leitura em andamento para trás.
    if (!deleted) return;
    for (const sessao of todos<SessaoGuardada>(escrita, SESSAO)) {
      if (sessao.work_id !== id || !aberta(sessao)) continue;
      mudar<SessaoGuardada>(escrita, SESSAO, sessao.id, sessao.version + 1, {
        status: "descartada",
        changed_at: agora,
      });
    }
  },
  remover: semExclusao,
};

const entidadeDaSerie: EntidadeLocal = {
  ...entidadeDaObra,
  inserir(escrita, id, alteracao) {
    const { season, episode, ...dados } = alteracao.campos as unknown as EntradaSerie;
    novaObra(escrita, id, alteracao, { ...dados, kind: "series" });
    // Quem ainda não começou fica sem registro, e a série fica em "Quero ver".
    if (season > 1 || episode > 0) {
      gravar(escrita, ASSISTIDO, id, 1, {
        ...novoProgresso(escrita, alteracao, id),
        season,
        episode,
        film_minute: null,
      });
    }
  },
};

const entidadeDoFilme: EntidadeLocal = {
  ...entidadeDaObra,
  inserir(escrita, id, alteracao) {
    const { initial_minute, ...dados } = alteracao.campos as unknown as EntradaFilme;
    novaObra(escrita, id, alteracao, { ...dados, kind: "film" });
    if (initial_minute !== null && initial_minute > 0) {
      gravar(escrita, ASSISTIDO, id, 1, {
        ...novoProgresso(escrita, alteracao, id),
        season: null,
        episode: null,
        film_minute: initial_minute,
      });
    }
  },
};

/** Só para desfazer um cadastro em que nada mais aconteceu. */
const livroRecemCadastrado: EntidadeLocal = {
  ...entidadeDaObra,
  remover(escrita, id) {
    for (const { id: ligacao } of ligacoesDaObra(escrita, id)) escrita.apagar(NOTA, ligacao);
    for (const sessao of todos<SessaoGuardada>(escrita, SESSAO)) {
      if (sessao.work_id === id) escrita.apagar(SESSAO, sessao.id);
    }
    for (const registro of todos<LeituraGuardada>(escrita, LEITURA)) {
      if (registro.work_id === id) escrita.apagar(LEITURA, registro.id);
    }
    escrita.apagar(OBRA, id);
  },
};

const entidadeDaLeitura: EntidadeLocal = {
  tipo: LEITURA,
  // Um identificador já usado em série ou filme não vale para leitura.
  ler: (leitura, id) =>
    versaoDe(lerProgresso(leitura, id), (registro) => ({
      page: "page" in registro ? registro.page : null,
      minutes: "minutes" in registro ? registro.minutes : null,
      deleted: registro.deleted_at !== null,
      confirmed_rewind: false,
    })),
  inserir(escrita, id, alteracao) {
    const { work_id, page, minutes } = alteracao.campos as unknown as EntradaLeitura;
    gravar(escrita, LEITURA, id, alteracao.versao, {
      ...novoProgresso(escrita, alteracao, work_id),
      page,
      minutes,
    });
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    const { page, minutes, deleted } = campos as MudancaNaLeitura;
    mudar<LeituraGuardada>(escrita, LEITURA, id, versao, {
      ...(page === undefined ? {} : { page }),
      ...(minutes === undefined ? {} : { minutes }),
      ...(deleted === undefined ? {} : { deleted_at: deleted ? agora : null }),
      ...marcas({ agora, canal }),
    });
  },
  remover: semExclusao,
};

const entidadeDoAssistido: EntidadeLocal = {
  tipo: ASSISTIDO,
  ler: (leitura, id) =>
    versaoDe(lerProgresso(leitura, id), (registro) => ({ deleted: registro.deleted_at !== null })),
  inserir(escrita, id, alteracao) {
    const { work_id, season, episode, minute } = alteracao.campos as unknown as EntradaAssistido;
    gravar(escrita, ASSISTIDO, id, alteracao.versao, {
      ...novoProgresso(escrita, alteracao, work_id),
      season,
      episode,
      film_minute: minute,
    });
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    const { deleted } = campos as { deleted: boolean };
    mudar<AssistidoGuardado>(escrita, ASSISTIDO, id, versao, {
      deleted_at: deleted ? agora : null,
      ...marcas({ agora, canal }),
    });
  },
  remover: semExclusao,
};

const entidadeDaNota: EntidadeLocal = {
  tipo: NOTA,
  ler(leitura, id) {
    const ligacao = gravado<NotaGuardada>(leitura, NOTA, id);
    return versaoDe(ligacao?.removed_at === null ? ligacao : undefined, () => ({}));
  },
  inserir(escrita, id, alteracao) {
    gravar(escrita, NOTA, id, alteracao.versao, {
      ...(alteracao.campos as unknown as EntradaNotaDaObra),
      removed_at: null,
      removed_with_work: false,
      created_at: alteracao.agora,
      ...marcas(alteracao),
    });
  },
  atualizar() {
    throw new Error("O vínculo não se edita: ele se desliga e se liga de novo.");
  },
  // Só a ligação sai. A nota e a obra não são tocadas.
  remover(escrita, id, { versao, agora }) {
    mudar<NotaGuardada>(escrita, NOTA, id, versao, { removed_at: agora });
  },
};

/** O que a pessoa desligou e ainda pode religar. O que saiu com a obra volta só com ela. */
const entidadeDaNotaDesligada: EntidadeLocal = {
  ...entidadeDaNota,
  ler(leitura, id) {
    const ligacao = gravado<NotaGuardada>(leitura, NOTA, id);
    return versaoDe(ligacao?.removed_with_work === false ? ligacao : undefined, (linha) => ({
      removed: linha.removed_at !== null,
    }));
  },
  atualizar(escrita, id, { versao, agora, canal }) {
    mudar<NotaGuardada>(escrita, NOTA, id, versao, {
      removed_at: null,
      ...marcas({ agora, canal }),
    });
  },
};

const entidadeDaSessao: EntidadeLocal = {
  tipo: SESSAO,
  ler: (leitura, id) =>
    versaoDe(sessaoAberta(leitura, id), ({ work_id, status, accumulated_ms, marked_at }) => ({
      work_id,
      status,
      accumulated_ms,
      marked_at,
    })),
  inserir(escrita, id, alteracao) {
    const { work_id, at } = alteracao.campos as unknown as EntradaSessaoDeLeitura;
    const { agora } = alteracao;
    gravar(escrita, SESSAO, id, alteracao.versao, {
      work_id,
      status: "andando",
      accumulated_ms: 0,
      marked_at: horaDoToque(at, Date.parse(agora) - ATRASO_MAXIMO, agora),
      ...marcas(alteracao),
    });
  },
  atualizar(escrita, id, { versao, campos, agora, canal }) {
    const sessao = gravado<SessaoAberta>(escrita, SESSAO, id);
    if (!sessao) return;
    const { status, at } = campos as { status: SessaoGuardada["status"]; at?: string };
    const quando = horaDoToque(at, Date.parse(sessao.marked_at), agora);
    mudar<SessaoGuardada>(escrita, SESSAO, id, versao, {
      status,
      ...(status === "andando" || status === "pausada"
        ? { accumulated_ms: tempoAte(sessao, quando), marked_at: quando }
        : {}),
      ...marcas({ agora, canal }),
    });
  },
  remover: semExclusao,
};

/* Recusas */

const paraImpedimento = (recusa: Recusa | null): Impedimento | null =>
  recusa && { code: recusa.motivo, message: recusa.mensagem };

function impedirNovaLeitura(leitura: LeituraDaArea, campos: Record<string, unknown>) {
  const { work_id, page, confirmed_rewind } = campos as unknown as EntradaLeitura;
  const livro = livroVivo(leitura, work_id);
  if (!livro) return INEXISTENTE;
  const anterior = ultimasPaginas(leitura, work_id)[0]?.page ?? null;
  return conferirPagina(page, livro.page_count, anterior, confirmed_rewind);
}

/** Reaplica a edição sobre o que está gravado, depois de resolvidos os conflitos de campo. */
function impedirMudancaNaLeitura(
  leitura: LeituraDaArea,
  id: string,
  campos: Record<string, unknown>,
) {
  const atual = gravado<LeituraGuardada>(leitura, LEITURA, id);
  const obra = atual && livroVivo(leitura, atual.work_id);
  if (!atual || !obra) return INEXISTENTE;
  const mudanca = campos as MudancaNaLeitura;
  const aplicada = aplicarMudancaNaLeitura(atual, mudanca);
  if (!aplicada.depois) return aplicada.recusa;
  const { depois } = aplicada;
  const total = obra.page_count;
  const recusa = semMedida(depois) ?? conferirPagina(depois.page, total, null, true);
  if (recusa) return recusa;
  return recusaDaPaginaDepois<RegistroGravado>(
    depois,
    ultimasPaginas(leitura, atual.work_id).slice(0, 2),
    {
      total,
      excluindo: mudanca.deleted === true,
      confirmou: mudanca.confirmed_rewind ?? false,
    },
  );
}

function impedirAssistido(leitura: LeituraDaArea, campos: Record<string, unknown>) {
  const { work_id, season, episode, minute, confirmed_rewind } =
    campos as unknown as EntradaAssistido;
  const obra = obraViva(leitura, work_id);
  // A medida tem de ser a do tipo da obra: minuto em série, ou episódio em filme, não existe.
  if (!obra || obra.kind === "book" || (obra.kind === "film") !== (minute !== null)) {
    return INEXISTENTE;
  }
  const anterior = assistidosAtivos(leitura, work_id).at(-1);
  if (minute !== null) {
    return paraImpedimento(
      recusaDoMinuto({
        duracao: obra.duration_minutes as number,
        minuto: minute,
        anterior: anterior?.film_minute ?? null,
        confirmouVolta: confirmed_rewind,
      }),
    );
  }
  return paraImpedimento(
    recusaDoEpisodio({
      temporadas: obra.season_episodes ?? [],
      destino: { temporada: season as number, episodio: episode as number },
      anterior: anterior
        ? { temporada: anterior.season as number, episodio: anterior.episode as number }
        : null,
      confirmouVolta: confirmed_rewind,
    }),
  );
}

function impedirAlteracaoDeObra(
  leitura: LeituraDaArea,
  id: string,
  campos: Record<string, unknown>,
) {
  const { season_episodes, duration_minutes, cover_id } = campos as AlteracaoDeObra;
  const obra = obraViva(leitura, id);
  if (!obra) return INEXISTENTE;
  if (cover_id !== undefined && obra.kind !== "book") return RECUSAS_DE_OBRA.capaSoEmLivro;
  if (
    (season_episodes !== undefined && obra.kind !== "series") ||
    (duration_minutes !== undefined && obra.kind !== "film")
  ) {
    return RECUSAS_DE_OBRA.medidaDeOutroTipo;
  }
  if (season_episodes === undefined && duration_minutes === undefined) return null;
  return paraImpedimento(
    recusaDaNovaMedida({
      temporadas: season_episodes,
      duracao: duration_minutes,
      vistos: assistidosAtivos(leitura, id).map((v) => ({
        temporada: v.season,
        episodio: v.episode,
        minuto: v.film_minute,
      })),
    }),
  );
}

/* Comandos */

const criarLivro: ComandoLocal = {
  operacao: "criar",
  entidade: entidadeDaObra,
  campos: novoLivro,
  impedimento(_leitura, _id, campos) {
    const { initial_page, page_count } = campos as unknown as EntradaLivro;
    return conferirPagina(initial_page, page_count, null, false);
  },
  sigilosos: ["title", "author", "edition", "cover_id"],
};

const desfazerCadastroDeLivro: ComandoLocal = {
  operacao: "excluir",
  entidade: livroRecemCadastrado,
  impedimento(leitura, id) {
    const livro = livroVivo(leitura, id);
    if (!livro) return INEXISTENTE;
    // O registro que nasce com o livro tem a hora dele e a primeira versão.
    const mexido = todos<LeituraGuardada>(leitura, LEITURA).some(
      (registro) =>
        registro.work_id === id &&
        (registro.version > 1 ||
          registro.deleted_at !== null ||
          registro.created_at !== livro.created_at),
    );
    return mexido ? RECUSAS_DE_OBRA.comRegistros : null;
  },
};

const registrarLeitura: ComandoLocal = {
  operacao: "criar",
  entidade: entidadeDaLeitura,
  campos: novoRegistroDeLeitura,
  impedimento: (leitura, _id, campos) => impedirNovaLeitura(leitura, campos),
};

const alteracaoDeLeitura = {
  operacao: "editar",
  entidade: entidadeDaLeitura,
  impedimento: impedirMudancaNaLeitura,
} as const;

const criarSerie: ComandoLocal = {
  operacao: "criar",
  entidade: entidadeDaSerie,
  campos: novaSerie,
  sigilosos: ["title"],
  impedimento(_leitura, _id, campos) {
    const { season_episodes, season, episode } = campos as unknown as EntradaSerie;
    return paraImpedimento(
      recusaDoEpisodio({
        temporadas: season_episodes,
        destino: { temporada: season, episodio: episode },
        anterior: null,
        confirmouVolta: false,
      }),
    );
  },
};

const criarFilme: ComandoLocal = {
  operacao: "criar",
  entidade: entidadeDoFilme,
  campos: novoFilme,
  sigilosos: ["title"],
  impedimento(_leitura, _id, campos) {
    const { duration_minutes, initial_minute } = campos as unknown as EntradaFilme;
    return initial_minute === null
      ? null
      : paraImpedimento(
          recusaDoMinuto({
            duracao: duration_minutes,
            minuto: initial_minute,
            anterior: null,
            confirmouVolta: false,
          }),
        );
  },
};

const registrarAssistido: ComandoLocal = {
  operacao: "criar",
  entidade: entidadeDoAssistido,
  campos: novoAssistido,
  impedimento: (leitura, _id, campos) => impedirAssistido(leitura, campos),
};

const desfazerAssistido: ComandoLocal = {
  operacao: "editar",
  entidade: entidadeDoAssistido,
  campos: exclusaoDeAssistido,
  impedimento(leitura, id) {
    const registro = gravado<AssistidoGuardado>(leitura, ASSISTIDO, id);
    return registro && obraViva(leitura, registro.work_id) ? null : INEXISTENTE;
  },
};

const alterarObra: ComandoLocal = {
  operacao: "editar",
  entidade: entidadeDaObra,
  campos: alteracaoDeObra,
  exigeVersaoVista: (campos) => campos.cover_id !== undefined,
  impedimento: impedirAlteracaoDeObra,
  sigilosos: ["title", "cover_id"],
};

const excluirObra: ComandoLocal = {
  operacao: "editar",
  entidade: entidadeDaObra,
  campos: exclusaoDeObra,
  impedimento: (leitura, id) => (leitura.registro(OBRA, id) ? null : INEXISTENTE),
};

const ligacaoDeNotas = (notas: NotasNoAparelho | undefined): Record<string, ComandoLocal> => ({
  ligarNotaAObra: {
    operacao: "criar",
    entidade: entidadeDaNota,
    campos: novaNotaDaObra,
    impedimento(leitura, _id, campos) {
      const { work_id, note_id, ...referencia } = campos as unknown as EntradaNotaDaObra;
      const obra = obraViva(leitura, work_id);
      if (!obra) return RECUSAS_DE_NOTA.obra;
      if (!notas?.ler(leitura, [note_id]).has(note_id)) return RECUSAS_DE_NOTA.nota;
      const motivo = recusaDaReferencia(obra, referencia);
      if (motivo) return { code: CODIGOS.referencia, message: motivo };
      return jaLigada(leitura, work_id, note_id) ? RECUSAS_DE_NOTA.repetida : null;
    },
  },
  desligarNotaDaObra: { operacao: "excluir", entidade: entidadeDaNota },
  religarNotaAObra: {
    operacao: "editar",
    entidade: entidadeDaNotaDesligada,
    campos: religacaoDeNota,
    impedimento(leitura, id) {
      const ligacao = gravado<NotaGuardada>(leitura, NOTA, id);
      if (!ligacao || !obraViva(leitura, ligacao.work_id)) return RECUSAS_DE_NOTA.obra;
      const outra = jaLigada(leitura, ligacao.work_id, ligacao.note_id);
      return outra && outra.id !== id ? RECUSAS_DE_NOTA.repetida : null;
    },
  },
});

/** Pausar só o que está andando, e retomar só o que está parado. */
const partindoDe =
  (status: SessaoAberta["status"], recusa: Impedimento) => (leitura: LeituraDaArea, id: string) =>
    sessaoAberta(leitura, id)?.status === status ? null : recusa;

// A sessão não se junta por campo: quem viu uma versão antiga lê de novo.
const naSessao = { operacao: "editar", entidade: entidadeDaSessao, semJuncao: true } as const;

const comandosDaSessao: Record<string, ComandoLocal> = {
  iniciarSessaoDeLeitura: {
    operacao: "criar",
    entidade: entidadeDaSessao,
    campos: novaSessaoDeLeitura,
    impedimento(leitura, _id, campos) {
      const { work_id } = campos as unknown as EntradaSessaoDeLeitura;
      if (!livroVivo(leitura, work_id)) return INEXISTENTE;
      return sessaoEmCurso(leitura) ? RECUSAS_DE_SESSAO.emAndamento : null;
    },
  },
  pausarSessaoDeLeitura: {
    ...naSessao,
    campos: pausaDeLeitura,
    impedimento: partindoDe("andando", RECUSAS_DE_SESSAO.jaPausada),
  },
  retomarSessaoDeLeitura: {
    ...naSessao,
    campos: retomadaDeLeitura,
    impedimento: partindoDe("pausada", RECUSAS_DE_SESSAO.jaAndando),
  },
  encerrarSessaoDeLeitura: {
    ...naSessao,
    campos: fimDeLeitura,
    // O registro nasce na mesma transação: recusada a página, a leitura continua aberta.
    junto(leitura, id, campos, { agora }): readonly ComandoJunto[] {
      const { page, minutes, confirmed_rewind, at } = campos as unknown as EntradaFimDeLeitura;
      const sessao = sessaoAberta(leitura, id);
      if (!sessao) return [];
      // Os mesmos minutos que o serviço grava quando a pessoa não corrige o tempo.
      const contados = minutosDaSessao(sessao, at, agora);
      return [
        {
          command: "registrarLeitura",
          entity_id: id,
          observed_version: null,
          changes: {
            work_id: { next: sessao.work_id },
            page: { next: page },
            minutes: { next: minutes ?? contados },
            confirmed_rewind: { next: confirmed_rewind },
          },
        },
      ];
    },
  },
  descartarSessaoDeLeitura: { ...naSessao, campos: descarteDeLeitura },
};

/** Apaga de vez o que já estava excluído no pedido, e o que era só dele. A nota ligada fica. */
function esvaziarObras(escrita: EscritaDaArea, { agora }: Momento) {
  const passos = todos<ObraGuardada>(escrita, OBRA)
    .filter(({ deleted_at }) => deleted_at !== null && deleted_at <= agora)
    .flatMap(({ id }) => [
      ...ligacoesDaObra(escrita, id).map((linha) => ({ tipo: NOTA, id: linha.id })),
      ...todos<SessaoGuardada>(escrita, SESSAO)
        .filter(({ work_id }) => work_id === id)
        .map((linha) => ({ tipo: SESSAO, id: linha.id })),
      ...progressoDaObra(escrita, id).map((linha) => ({
        tipo: "page" in linha ? LEITURA : ASSISTIDO,
        id: linha.id,
      })),
      // A obra por último: interrompido no meio, ela continua em Excluídas.
      { tipo: OBRA, id },
    ]);
  for (const { tipo, id } of passos.slice(0, LOTE_DO_ESVAZIAR)) escrita.apagar(tipo, id);
  return passos.length > LOTE_DO_ESVAZIAR;
}

/* Consultas */

const nada = z.strictObject({});

function consultas(
  notas: NotasNoAparelho | undefined,
  capas: CatalogoDeCapas | undefined,
): Record<string, ConsultaLocal> {
  const resumoDaBiblioteca: ConsultaLocal<unknown, Parameters<typeof montarBiblioteca>[0]> = {
    entrada: nada,
    carregar: (leitura, _entrada, { agora, fuso }) => ({
      hoje: diaCivilDe(agora, fuso),
      livros: livrosVivos(leitura)
        .sort(maisNovas)
        .map((livro) => ({ ...comoLivro(livro), pending_photo_id: null })),
      registros: leiturasAtivas(leitura).map((linha) => ({
        ...paraDominio(linha),
        obra: linha.work_id,
      })),
    }),
    montar: (linhas) =>
      capas ? { ...montarBiblioteca(linhas), busca_de_capas: true } : montarBiblioteca(linhas),
  };

  const leituraAtual: ConsultaLocal<unknown, Parameters<typeof montarLeituraAtual>[0]> = {
    entrada: nada,
    carregar(leitura, _entrada, { fuso }) {
      const ultimo = leiturasAtivas(leitura).at(-1);
      const livro = ultimo
        ? livroVivo(leitura, ultimo.work_id)
        : livrosVivos(leitura).sort(maisNovas)[0];
      return {
        livro: livro ? comoLivro(livro) : null,
        registros: livro ? leiturasDoLivro(leitura, livro.id).map(paraDominio) : [],
        fuso,
      };
    },
    montar: montarLeituraAtual,
  };

  const historicoDeLeitura: ConsultaLocal<
    z.infer<typeof historicoPedido>,
    | {
        id: string;
        version: number;
        read_on: string;
        page: number | null;
        minutes: number | null;
      }[]
    | null
  > = {
    entrada: historicoPedido,
    carregar(leitura, { id, offset = 0, registro }) {
      if (!livroVivo(leitura, id)) return null;
      const linhas = leiturasDoLivro(leitura, id)
        .sort((a, b) => b.read_on.localeCompare(a.read_on) || b.entry_order - a.entry_order)
        .map(({ id, version, read_on, page, minutes }) => ({
          id,
          version,
          read_on,
          page,
          minutes,
        }));
      return registro
        ? linhas.filter((linha) => linha.id === registro)
        : linhas.slice(offset, offset + LIMITES.historico + 1);
    },
    montar: (linhas) =>
      linhas && {
        registros: linhas.slice(0, LIMITES.historico),
        mais: linhas.length > LIMITES.historico,
      },
  };

  const estanteDaBiblioteca: ConsultaLocal<unknown, Parameters<typeof montarEstante>[0]> = {
    entrada: nada,
    carregar: (leitura) => ({
      obras: obrasVivas(leitura).sort(maisNovas),
      registros: naOrdem(
        [
          ...todos<LeituraGuardada>(leitura, LEITURA).map((linha) => ({
            ...linha,
            season: null,
            episode: null,
            film_minute: null,
          })),
          ...todos<AssistidoGuardado>(leitura, ASSISTIDO).map((linha) => ({
            ...linha,
            page: null,
            minutes: null,
          })),
        ].filter(({ deleted_at }) => deleted_at === null),
      ),
    }),
    montar: montarEstante,
  };

  const sessaoDeLeitura: ConsultaLocal<unknown, Parameters<typeof montarSessao>[0]> = {
    entrada: nada,
    carregar(leitura, _entrada, { agora }) {
      const sessao = sessaoEmCurso(leitura);
      const livro = sessao && livroVivo(leitura, sessao.work_id);
      return {
        livro: livro ? comoLivro(livro) : null,
        sessao: sessao ?? null,
        registros: livro ? leiturasDoLivro(leitura, livro.id).map(paraDominio) : [],
        agora,
      };
    },
    montar: montarSessao,
  };

  const notasDasObras: ConsultaLocal = {
    entrada: nada,
    carregar(leitura) {
      if (!notas) return { ligacoes: [], disponiveis: null };
      const obras = new Map(obrasVivas(leitura).map((obra) => [obra.id, obra]));
      const linhas = todos<NotaGuardada>(leitura, NOTA)
        .filter(({ removed_at }) => removed_at === null)
        .sort(maisNovas)
        .slice(0, LIMITES.ligacoes);
      const lidas = notas.ler(
        leitura,
        linhas.map(({ note_id }) => note_id),
      );
      return {
        ligacoes: linhas.flatMap((linha) => {
          const obra = obras.get(linha.work_id);
          const nota = lidas.get(linha.note_id);
          // A nota excluída some daqui e volta se for restaurada: o vínculo fica guardado.
          if (!obra || !nota) return [];
          const { id, version, chapter, page, season, episode, note_id } = linha;
          return [
            {
              id,
              version,
              chapter,
              page,
              season,
              episode,
              obra: { id: obra.id, tipo: obra.kind, titulo: obra.title },
              nota: { id: note_id, titulo: nota.titulo, destino: nota.destino },
            },
          ];
        }),
        disponiveis: notas
          .listar(leitura, LIMITES.notasParaLigar)
          .map(({ id, titulo }) => ({ id, titulo })),
      };
    },
    montar: (lidos) => lidos,
  };

  /** Só no app sem conta: lá não há prazo, e esvaziar é o único jeito de apagar. */
  const obrasExcluidas: ConsultaLocal = {
    entrada: nada,
    carregar: (leitura) => ({
      obras: todos<ObraGuardada>(leitura, OBRA)
        .filter(({ deleted_at }) => deleted_at !== null)
        .sort(
          (a, b) =>
            String(b.deleted_at).localeCompare(String(a.deleted_at)) || b.id.localeCompare(a.id),
        )
        .map(({ id, version, kind, title }) => ({ id, version, tipo: kind, titulo: title })),
    }),
    montar: (lidos) => lidos,
  };

  return {
    resumoDaBiblioteca,
    leituraAtual,
    historicoDeLeitura,
    estanteDaBiblioteca,
    sessaoDeLeitura,
    notasDasObras,
    obrasExcluidas,
  };
}

export function montarAreaDeBiblioteca({
  notas,
  capas,
}: {
  notas?: NotasNoAparelho;
  /** A mesma porta de `capasDaBiblioteca`: com ela, o resumo diz que a busca está ligada. */
  capas?: CatalogoDeCapas | undefined;
} = {}): AreaLocal {
  return {
    consultas: consultas(notas, capas),
    comandos: {
      criarLivro,
      desfazerCadastroDeLivro,
      registrarLeitura,
      corrigirRegistroDeLeitura: { ...alteracaoDeLeitura, campos: correcaoDeLeitura },
      excluirRegistroDeLeitura: { ...alteracaoDeLeitura, campos: exclusaoDeLeitura },
      desfazerExclusaoDeLeitura: { ...alteracaoDeLeitura, campos: restauracaoDeLeitura },
      criarSerie,
      criarFilme,
      registrarAssistido,
      desfazerAssistido,
      alterarObra,
      excluirObra,
      desfazerExclusaoDeObra: { ...excluirObra, campos: restauracaoDeObra },
      esvaziarObrasExcluidas: {
        operacao: "esvaziar",
        entidade: entidadeDaObra,
        esvaziar: esvaziarObras,
      },
      ...ligacaoDeNotas(notas),
      ...comandosDaSessao,
    },
  };
}

/**
 * A procura de capa sai do Mac, e por isso fica fora da área dos dados. Sem a porta, ou com ela
 * falhando, responde indisponível, e nada mais depende dela.
 */
export function capasDaBiblioteca(capas?: CatalogoDeCapas): AreaDeFora {
  return {
    comandos: {},
    consultas: {
      procurarCapas: {
        entrada: buscaDeCapas,
        async responder(_acesso, pedido: z.output<typeof buscaDeCapas>) {
          const indisponivel = { situacao: "indisponivel", capas: [] };
          if (!capas) return indisponivel;
          try {
            const achadas = await capas.procurar(pedido);
            return {
              situacao: "ok",
              capas: achadas.map((capa) => ({ ...capa, preview: enderecoDaCapa(capa.cover_id) })),
            };
          } catch {
            return indisponivel;
          }
        },
      },
    },
  };
}

/* O que as outras áreas leem */

const NOME_DA_OBRA = { book: "Livro", series: "Série", film: "Filme" } as const;

/** O que a busca do app olha: livros, séries e filmes que não foram excluídos. */
export const obrasParaBusca = (leitura: LeituraDaArea) =>
  obrasVivas(leitura).map(({ id, kind, title, author, edition, changed_at }) => ({
    id,
    titulo: title,
    texto: [author, edition].filter(Boolean).join(" · "),
    origem: NOME_DA_OBRA[kind],
    mudadoEm: changed_at,
  }));

function vinculavel(
  kind: ObraGuardada["kind"],
  dados: { tipo: string; titulo: string; icone: string },
  situacao: (obra: Linha<ObraGuardada>) => string | null,
  destino: (id: string) => string,
) {
  const vivas = (leitura: LeituraDaArea) =>
    obrasVivas(leitura).filter((obra) => obra.kind === kind);
  return {
    ...dados,
    modulo: "biblioteca",
    ler(leitura: LeituraDaArea, alvos: readonly string[]) {
      const pedidas = new Set(alvos);
      return new Map(
        vivas(leitura)
          .filter(({ id }) => pedidas.has(id))
          .map((obra) => [
            obra.id,
            { titulo: obra.title, situacao: situacao(obra), destino: destino(obra.id) },
          ]),
      );
    },
    listar: (leitura: LeituraDaArea, limite: number) =>
      vivas(leitura)
        .sort(mexidasPorUltimo)
        .slice(0, limite)
        .map((obra) => ({ id: obra.id, titulo: obra.title, situacao: situacao(obra) })),
  };
}

// O ano, quando a pessoa o informou, distingue duas obras de mesmo título.
const ano = ({ release_year }: ObraGuardada) =>
  release_year === null ? null : String(release_year);

export const livroVinculavelNoApp = vinculavel(
  "book",
  TIPO_VINCULAVEL,
  ({ author }) => author,
  (id) => `/biblioteca?livro=${id}`,
);
export const serieVinculavelNoApp = vinculavel(
  "series",
  { tipo: "serie", titulo: "Séries", icone: "serie" },
  ano,
  () => "/biblioteca",
);
export const filmeVinculavelNoApp = vinculavel(
  "film",
  { tipo: "filme", titulo: "Filmes", icone: "filme" },
  ano,
  () => "/biblioteca",
);
