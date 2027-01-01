import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  anotarNoDiario,
  CANAIS,
  type ComandoComImpedimento,
  type Contexto,
  consultaDeFora,
  definirServidor,
  type Entidade,
  type FonteDeBusca,
  parteDaContaPorId,
  SO_COMANDOS_E_BLOCOS,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  alteracaoDeObra,
  buscaDeCapas,
  correcaoDeLeitura,
  exclusaoDeAssistido,
  exclusaoDeLeitura,
  exclusaoDeObra,
  historicoPedido,
  LIMITES,
  novaSerie,
  novoAssistido,
  novoFilme,
  novoLivro,
  novoRegistroDeLeitura,
  restauracaoDeLeitura,
  restauracaoDeObra,
} from "./contrato.ts";
import { SITUACOES } from "./lib/assistir.ts";
import { type CatalogoDeCapas, enderecoDaCapa } from "./lib/capas.ts";
import { filme, livro, registroAssistido, registroDeLeitura, serie } from "./lib/entidades.ts";
import {
  alterarCapaDoLivro,
  apagarFotosDaConta,
  fotosDeLivros,
  limparFotos,
  soltarFoto,
} from "./lib/foto-servidor.ts";
import { inventario } from "./lib/inventario.ts";
import {
  carregarBiblioteca,
  carregarEstante,
  carregarHistorico,
  carregarLeituraAtual,
  montarBiblioteca,
  montarEstante,
  montarLeituraAtual,
} from "./lib/leitura.ts";
import {
  apagarVinculosDaObra,
  apagarVinculosVencidos,
  criarNotasDasObras,
  mudancasComAObra,
  type PortaDeNotas,
  vinculosDaObra,
} from "./lib/notas.ts";
import { criarSessaoDeLeitura } from "./lib/sessao.ts";
import {
  camposDoLivro,
  diaDoRegistro,
  obras,
  obrasPresentes,
  registros,
  tabelas,
  todasAsNotasDeObras,
  todasAsObras,
  todosOsRegistros,
} from "./lib/tabelas.ts";
import {
  impedirAlteracaoDeObra,
  impedirAssistido,
  impedirDesfazerAssistido,
  impedirExclusaoDeObra,
  impedirMudancaNaLeitura,
  impedirNovaLeitura,
  impedirNovaSerie,
  impedirNovoFilme,
  impedirNovoLivro,
} from "./lib/validacao.ts";
import { filmeVinculavel, livroVinculavel, serieVinculavel } from "./lib/vinculavel.ts";

const LER = "biblioteca.ler";
const ESCREVER = "biblioteca.escrever";

const criarLivro: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: livro,
  capacidade: ESCREVER,
  campos: novoLivro,
  impedimento: impedirNovoLivro,
  sigilosos: ["title", "author", "edition", "cover_id"],
};

/** Só para desfazer um cadastro em que nada mais aconteceu. */
const livroRecemCadastrado: Entidade = {
  ...livro,
  async remover(contexto, id) {
    const banco = tabelas(contexto);
    // Sem cascata: o vínculo com nota sai antes da obra. A nota fica.
    await apagarVinculosDaObra(contexto, id);
    await soltarFoto(contexto, id);
    await banco
      .deleteFrom("progress_entries")
      .where("owner_id", "=", contexto.titular)
      .where("work_id", "=", id)
      .execute();
    await banco
      .deleteFrom("works")
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

const desfazerCadastroDeLivro: ComandoComImpedimento = {
  operacao: "excluir",
  entidade: livroRecemCadastrado,
  capacidade: ESCREVER,
  // Os vínculos saem junto, e o diário conta.
  tambemMudam: (contexto, id) => vinculosDaObra(contexto, id),
  async impedimento(contexto, id) {
    if (!(await obras(contexto).select("id").where("id", "=", id).executeTakeFirst())) {
      return { code: "nao_encontrado", message: "Registro não encontrado." };
    }
    // O registro que nasce com o livro tem a hora dele e a primeira versão.
    const mexido = await registros(contexto)
      .select("progress_entries.id")
      .where("work_id", "=", id)
      .where((e) =>
        e.or([
          e("version", ">", 1),
          e("deleted_at", "is not", null),
          e(
            "created_at",
            "<>",
            e
              .selectFrom("works")
              .select("works.created_at")
              .where("works.owner_id", "=", contexto.titular)
              .where("works.id", "=", id),
          ),
        ]),
      )
      .limit(1)
      .executeTakeFirst();
    return mexido
      ? { code: "livro_com_registros", message: "Este livro já tem leitura registrada." }
      : null;
  },
};

/** Título dos livros que ainda existem para este titular. */
export async function lerTitulosDeLivros(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlyMap<Id, string>> {
  if (!ids.length) return new Map();
  const linhas = await obras(contexto)
    .select(["id", "title"])
    .where("id", "in", [...ids.slice(0, 500)])
    .execute();
  return new Map(linhas.map(({ id, title }) => [id as Id, title]));
}

const registrarLeitura: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: registroDeLeitura,
  capacidade: ESCREVER,
  campos: novoRegistroDeLeitura,
  impedimento: impedirNovaLeitura,
};

const alteracaoDeLeitura = {
  operacao: "editar",
  entidade: registroDeLeitura,
  capacidade: ESCREVER,
  impedimento: impedirMudancaNaLeitura,
} as const;

const corrigirRegistroDeLeitura: ComandoComImpedimento = {
  acaoUtil: true,
  ...alteracaoDeLeitura,
  campos: correcaoDeLeitura,
};
const excluirRegistroDeLeitura: ComandoComImpedimento = {
  ...alteracaoDeLeitura,
  campos: exclusaoDeLeitura,
};
const desfazerExclusaoDeLeitura: ComandoComImpedimento = {
  ...alteracaoDeLeitura,
  campos: restauracaoDeLeitura,
};

/**
 * Títulos de livros, filmes e séries que ainda existem: é o que um vínculo com nota precisa para
 * mostrar a obra, ou dizer que o vínculo acabou.
 */
export async function lerTitulosDeObras(
  contexto: Contexto,
  ids: readonly Id[],
): Promise<ReadonlyMap<Id, string>> {
  if (!ids.length) return new Map();
  const linhas = await obrasPresentes(contexto)
    .select(["id", "title"])
    .where("id", "in", [...ids.slice(0, 500)])
    .execute();
  return new Map(linhas.map(({ id, title }) => [id as Id, title]));
}

const cadastroDeVideo = {
  acaoUtil: true,
  operacao: "criar",
  capacidade: ESCREVER,
  sigilosos: ["title"],
} as const;

const criarSerie: ComandoComImpedimento = {
  ...cadastroDeVideo,
  entidade: serie,
  campos: novaSerie,
  impedimento: impedirNovaSerie,
};
const criarFilme: ComandoComImpedimento = {
  ...cadastroDeVideo,
  entidade: filme,
  campos: novoFilme,
  impedimento: impedirNovoFilme,
};
const registrarAssistido: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: registroAssistido,
  capacidade: ESCREVER,
  campos: novoAssistido,
  impedimento: impedirAssistido,
};
const desfazerAssistido: ComandoComImpedimento = {
  operacao: "editar",
  entidade: registroAssistido,
  capacidade: ESCREVER,
  campos: exclusaoDeAssistido,
  impedimento: impedirDesfazerAssistido,
};
const alterarObra: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "editar",
  entidade: livro,
  capacidade: ESCREVER,
  campos: alteracaoDeObra,
  // A foto e a reserva podem ter mudado mesmo com o mesmo número da Open Library.
  exigeVersaoVista: (campos) => campos.cover_id !== undefined,
  impedimento: impedirAlteracaoDeObra,
  sigilosos: ["title", "cover_id"],
};
const excluirObra: ComandoComImpedimento = {
  operacao: "editar",
  entidade: livro,
  capacidade: ESCREVER,
  campos: exclusaoDeObra,
  impedimento: impedirExclusaoDeObra,
  tambemMudam: (contexto, id, campos) =>
    mudancasComAObra(contexto, id, (campos as { deleted: boolean }).deleted),
};
const desfazerExclusaoDeObra: ComandoComImpedimento = {
  ...excluirObra,
  campos: restauracaoDeObra,
};

const canais = {
  web: "Navegador",
  mac: "App do Mac",
  timbro: "Timbro",
  assistente: "Assistente",
  agente: "Agente",
  trabalho: "Trabalho em segundo plano",
};

const camposDaObra = [
  ...camposDoLivro,
  "pending_photo_id",
  "kind",
  "page_limit",
  "release_year",
  "season_episodes",
  "duration_minutes",
  "status",
  "status_at",
  "created_at",
  "changed_at",
  "changed_channel",
  "deleted_at",
  "reading_session",
] as const;

const camposDoHistorico = [
  "id",
  "version",
  "work_id",
  "work_kind",
  "page_limit",
  "page",
  "minutes",
  "season",
  "episode",
  "film_minute",
  diaDoRegistro,
  "created_at",
  "changed_at",
  "changed_channel",
  "deleted_at",
] as const;

const livrosNaCopia = parteDaContaPorId(
  "obras",
  (contexto) => todasAsObras(contexto).select(camposDaObra),
  "id",
  {
    data: "created_at",
    leitura: {
      titulo: "Livros, filmes e séries",
      arquivo: "livros",
      // A reserva vai no JSON, mas só a foto aplicada aponta para um arquivo na cópia.
      omitir: ["page_limit", "pending_photo_id"],
      campos: {
        title: { rotulo: "Título" },
        author: { rotulo: "Autor" },
        edition: { rotulo: "Edição" },
        page_count: { rotulo: "Total de páginas" },
        release_year: { rotulo: "Ano" },
        season_episodes: { rotulo: "Episódios por temporada" },
        duration_minutes: { rotulo: "Duração em minutos" },
        status: {
          rotulo: "Situação escolhida",
          codigos: SITUACOES,
          valores: {
            quero_ver: "Quero ver",
            em_andamento: "Em andamento",
            concluido: "Concluído",
            abandonado: "Abandonado",
          },
        },
        status_at: { rotulo: "Situação escolhida em", formato: "instante" },
        cover_id: { rotulo: "Capa escolhida na Open Library" },
        photo_id: { rotulo: "Foto da capa", formato: "arquivo-da-copia" },
        reading_session: { rotulo: "Leitura em andamento" },
        kind: {
          rotulo: "Tipo",
          codigos: ["book", "series", "film"],
          valores: { book: "Livro", series: "Série", film: "Filme" },
        },
        created_at: { rotulo: "Criado em", formato: "instante" },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
        changed_channel: { rotulo: "Canal da alteração", codigos: CANAIS, valores: canais },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
      },
    },
  },
);

const leiturasNaCopia = parteDaContaPorId(
  "registros",
  (contexto) =>
    todosOsRegistros(contexto).select([
      ...camposDoHistorico,
      "entry_order",
      sql<string>`(SELECT w.title FROM works w
      WHERE w.owner_id = progress_entries.owner_id AND w.id = progress_entries.work_id)`.as(
        "work_title",
      ),
    ]),
  "id",
  {
    data: "read_on",
    leitura: {
      titulo: "Histórico da Biblioteca",
      arquivo: "historico-de-leitura",
      omitir: ["work_id", "work_kind", "page_limit", "entry_order"],
      campos: {
        work_title: { rotulo: "Obra" },
        read_on: { rotulo: "Dia", formato: "dia" },
        page: { rotulo: "Página" },
        minutes: { rotulo: "Minutos de leitura" },
        season: { rotulo: "Temporada" },
        episode: { rotulo: "Episódios vistos da temporada" },
        film_minute: { rotulo: "Minuto do filme" },
        created_at: { rotulo: "Criado em", formato: "instante" },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
        changed_channel: { rotulo: "Canal da alteração", codigos: CANAIS, valores: canais },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
      },
    },
  },
);

const NOME_DA_OBRA = { book: "Livro", series: "Série", film: "Filme" } as const;

/** O que a busca acha: livros, séries e filmes não excluídos, pelo título e, no livro, pelo autor. */
const naBusca: FonteDeBusca = {
  capacidade: LER,
  tipo: "obra",
  grupo: "Biblioteca",
  ordem: 4,
  destino: { tela: "/biblioteca", parametro: "obra" },
  async ler(contexto, ids) {
    if (!ids.length) return [];
    const linhas = await obrasPresentes(contexto)
      .select(["id", "kind", "title", "author", "edition", "changed_at"])
      .where("id", "in", ids)
      .execute();
    return linhas.map((linha) => ({
      id: linha.id as Id,
      titulo: linha.title,
      texto: [linha.author, linha.edition].filter(Boolean).join(" · "),
      origem: NOME_DA_OBRA[linha.kind],
      mudadoEm: instante(new Date(linha.changed_at).toISOString()),
    }));
  },
  async listar(contexto, depois, limite) {
    let consulta = obrasPresentes(contexto).select("id");
    if (depois) consulta = consulta.where("id", ">", depois);
    const linhas = await consulta.orderBy("id").limit(limite).execute();
    return linhas.map((linha) => linha.id as Id);
  },
};

const camposDoVinculo = [
  "id",
  "version",
  "work_id",
  "note_id",
  "chapter",
  "page",
  "season",
  "episode",
  "removed_at",
  "removed_with_work",
  "created_at",
  "changed_at",
  "changed_channel",
] as const;

const notasDasObrasNaCopia = parteDaContaPorId(
  "vinculos",
  (contexto) =>
    todasAsNotasDeObras(contexto).select([
      ...camposDoVinculo,
      sql<string>`(SELECT w.title FROM works w
      WHERE w.owner_id = work_notes.owner_id AND w.id = work_notes.work_id)`.as("work_title"),
    ]),
  "id",
  {
    data: "created_at",
    leitura: {
      titulo: "Notas ligadas a obras",
      arquivo: "notas-das-obras",
      omitir: ["work_id", "removed_with_work"],
      campos: {
        work_title: { rotulo: "Obra" },
        note_id: { rotulo: "Nota" },
        chapter: { rotulo: "Capítulo" },
        page: { rotulo: "Página" },
        season: { rotulo: "Temporada" },
        episode: { rotulo: "Episódio" },
        created_at: { rotulo: "Ligada em", formato: "instante" },
        changed_at: { rotulo: "Alterada em", formato: "instante" },
        changed_channel: { rotulo: "Canal da alteração", codigos: CANAIS, valores: canais },
        removed_at: { rotulo: "Desligada em", formato: "instante" },
      },
    },
  },
);

export interface DependenciasDaBiblioteca {
  /** O tipo "nota" do registro de vinculáveis, quando este titular o alcança. */
  notas: PortaDeNotas;
  /** Sem ele, a busca de capas fica desligada e nada sai do servidor. */
  capas?: CatalogoDeCapas;
}

/** Sai para o serviço de fora só o que veio em `buscaDeCapas`: nada da pessoa nem da sessão. */
const procurarCapas = (capas: CatalogoDeCapas | undefined) =>
  consultaDeFora({
    soNoAplicativo: true,
    capacidadeDoAplicativo: ESCREVER,
    entrada: buscaDeCapas,
    async deFora(_ler, pedido, contar) {
      if (!capas) return { situacao: "desligada", capas: [] };
      try {
        const achadas = await capas.procurar(pedido);
        contar(achadas.length);
        return {
          situacao: "ok",
          capas: achadas.map((capa) => ({ ...capa, preview: enderecoDaCapa(capa.cover_id) })),
        };
      } catch {
        return { situacao: "indisponivel", capas: [] };
      }
    },
  });

export function criarBibliotecaNoServidor({ notas, capas }: DependenciasDaBiblioteca) {
  const vinculos = criarNotasDasObras(notas, LER, ESCREVER);
  const sessao = criarSessaoDeLeitura(LER, ESCREVER);
  return definirServidor({
    id: "biblioteca",
    desativacao: SO_COMANDOS_E_BLOCOS,
    vinculaveis: [livroVinculavel, serieVinculavel, filmeVinculavel],
    busca: { fontes: [naBusca] },
    inventario,
    finalidadesDeArquivo: fotosDeLivros,
    rotulosDeCapacidade: {
      [LER]: "Ler a biblioteca",
      [ESCREVER]: "Cadastrar livros, filmes e séries e registrar o progresso",
    },
    comandos: {
      criarLivro,
      alterarCapaDoLivro,
      desfazerCadastroDeLivro,
      registrarLeitura,
      corrigirRegistroDeLeitura,
      excluirRegistroDeLeitura,
      desfazerExclusaoDeLeitura,
      criarSerie,
      criarFilme,
      registrarAssistido,
      desfazerAssistido,
      alterarObra,
      excluirObra,
      desfazerExclusaoDeObra,
      ...vinculos.comandos,
      ...sessao.comandos,
    },
    consultas: {
      ...vinculos.consultas,
      ...sessao.consultas,
      procurarCapas: procurarCapas(capas),
      estanteDaBiblioteca: {
        capacidade: LER,
        entrada: z.strictObject({}),
        carregar: carregarEstante,
        montar: montarEstante,
      },
      resumoDaBiblioteca: {
        capacidade: LER,
        entrada: z.strictObject({}),
        carregar: carregarBiblioteca,
        montar: capas
          ? (linhas: Awaited<ReturnType<typeof carregarBiblioteca>>) => ({
              ...montarBiblioteca(linhas),
              busca_de_capas: true,
            })
          : montarBiblioteca,
      },
      leituraAtual: {
        capacidade: LER,
        entrada: z.strictObject({}),
        carregar: carregarLeituraAtual,
        montar: montarLeituraAtual,
      },
      historicoDeLeitura: {
        capacidade: LER,
        entrada: historicoPedido,
        carregar: carregarHistorico,
        montar: (linhas: Awaited<ReturnType<typeof carregarHistorico>>) =>
          linhas === null
            ? null
            : {
                registros: linhas.slice(0, LIMITES.historico),
                mais: linhas.length > LIMITES.historico,
              },
      },
    },
    dadosDaConta: {
      partes: [livrosNaCopia, leiturasNaCopia, notasDasObrasNaCopia],
      async exportar(contexto) {
        return {
          obras: await todasAsObras(contexto)
            .select([...camposDaObra, "owner_id"])
            .orderBy("id")
            .execute(),
          registros: await todosOsRegistros(contexto)
            .select([...camposDoHistorico, "owner_id"])
            .orderBy("entry_order")
            .execute(),
          vinculos: await todasAsNotasDeObras(contexto)
            .select([...camposDoVinculo, "owner_id"])
            .orderBy("id")
            .execute(),
        };
      },
      async excluirDoTitular(contexto) {
        const banco = tabelas(contexto);
        // Sem cascata: os vínculos e os registros saem antes das obras, na mesma transação.
        await banco.deleteFrom("work_notes").where("owner_id", "=", contexto.titular).execute();
        await banco
          .deleteFrom("progress_entries")
          .where("owner_id", "=", contexto.titular)
          .execute();
        await banco.deleteFrom("works").where("owner_id", "=", contexto.titular).execute();
        await apagarFotosDaConta(contexto);
      },
    },
    excluidos: {
      prazoEmDias: 90,
      async apagarAnteriores(contexto, ate) {
        // O contador antes das linhas, na ordem de todo comando.
        await travarContadorDeMudancas(contexto);
        await limparFotos(contexto);
        const banco = tabelas(contexto);
        await anotarNoDiario(contexto, await apagarVinculosVencidos(contexto, ate));
        await banco
          .deleteFrom("progress_entries")
          .where("owner_id", "=", contexto.titular)
          .where((e) =>
            e.or([
              e("deleted_at", "<", ate),
              // A obra excluída há mais que o prazo leva os registros dela.
              e(
                "work_id",
                "in",
                e
                  .selectFrom("works")
                  .select("works.id")
                  .where("works.owner_id", "=", contexto.titular)
                  .where("works.deleted_at", "<", ate),
              ),
            ]),
          )
          .execute();
        await banco
          .deleteFrom("works")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", ate)
          .execute();
      },
    },
  });
}
