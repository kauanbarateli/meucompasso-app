import {
  CANAIS,
  type ComandoComImpedimento,
  definirServidor,
  parteDaContaPorId,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import {
  correcaoDeLeitura,
  exclusaoDeLeitura,
  historicoPedido,
  LIMITES,
  novoLivro,
  novoRegistroDeLeitura,
  restauracaoDeLeitura,
} from "./contrato.ts";
import { livro, registroDeLeitura } from "./lib/entidades.ts";
import { inventario } from "./lib/inventario.ts";
import {
  carregarBiblioteca,
  carregarHistorico,
  carregarLeituraAtual,
  montarBiblioteca,
  montarLeituraAtual,
} from "./lib/leitura.ts";
import { camposDoLivro, diaDoRegistro, obras, registros, tabelas } from "./lib/tabelas.ts";
import { impedirMudancaNaLeitura, impedirNovaLeitura, impedirNovoLivro } from "./lib/validacao.ts";

const LER = "biblioteca.ler";
const ESCREVER = "biblioteca.escrever";

const criarLivro: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: livro,
  capacidade: ESCREVER,
  campos: novoLivro,
  impedimento: impedirNovoLivro,
  sigilosos: ["title", "author", "edition"],
};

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

const canais = {
  web: "Navegador",
  mac: "App do Mac",
  timbro: "Timbro",
  assistente: "Assistente",
  agente: "Agente",
  trabalho: "Trabalho em segundo plano",
};

const livrosNaCopia = parteDaContaPorId(
  "obras",
  (contexto) =>
    obras(contexto).select([
      ...camposDoLivro,
      "kind",
      "page_limit",
      "created_at",
      "changed_at",
      "changed_channel",
    ]),
  "id",
  {
    data: "created_at",
    leitura: {
      titulo: "Livros",
      arquivo: "livros",
      omitir: ["page_limit"],
      campos: {
        title: { rotulo: "Título" },
        author: { rotulo: "Autor" },
        edition: { rotulo: "Edição" },
        page_count: { rotulo: "Total de páginas" },
        kind: { rotulo: "Tipo", codigos: ["book"], valores: { book: "Livro" } },
        created_at: { rotulo: "Criado em", formato: "instante" },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
        changed_channel: { rotulo: "Canal da alteração", codigos: CANAIS, valores: canais },
      },
    },
  },
);

const leiturasNaCopia = parteDaContaPorId(
  "registros",
  (contexto) =>
    registros(contexto).select([
      "id",
      "version",
      "work_id",
      "work_kind",
      "page_limit",
      "page",
      "minutes",
      diaDoRegistro,
      "entry_order",
      "created_at",
      "changed_at",
      "changed_channel",
      "deleted_at",
      sql<string>`(SELECT w.title FROM works w
      WHERE w.owner_id = progress_entries.owner_id AND w.id = progress_entries.work_id)`.as(
        "work_title",
      ),
    ]),
  "id",
  {
    data: "read_on",
    leitura: {
      titulo: "Histórico de leitura",
      arquivo: "historico-de-leitura",
      omitir: ["work_id", "work_kind", "page_limit", "entry_order"],
      campos: {
        work_title: { rotulo: "Livro" },
        read_on: { rotulo: "Dia da leitura", formato: "dia" },
        page: { rotulo: "Página" },
        minutes: { rotulo: "Minutos de leitura" },
        created_at: { rotulo: "Criado em", formato: "instante" },
        changed_at: { rotulo: "Alterado em", formato: "instante" },
        changed_channel: { rotulo: "Canal da alteração", codigos: CANAIS, valores: canais },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
      },
    },
  },
);

export const bibliotecaNoServidor = definirServidor({
  id: "biblioteca",
  inventario,
  rotulosDeCapacidade: {
    [LER]: "Ler a biblioteca",
    [ESCREVER]: "Cadastrar livros e registrar leituras",
  },
  comandos: {
    criarLivro,
    registrarLeitura,
    corrigirRegistroDeLeitura,
    excluirRegistroDeLeitura,
    desfazerExclusaoDeLeitura,
  },
  consultas: {
    resumoDaBiblioteca: {
      capacidade: LER,
      entrada: z.strictObject({}),
      carregar: carregarBiblioteca,
      montar: montarBiblioteca,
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
    partes: [livrosNaCopia, leiturasNaCopia],
    async exportar(contexto) {
      return {
        obras: await obras(contexto)
          .select([
            ...camposDoLivro,
            "owner_id",
            "kind",
            "page_limit",
            "created_at",
            "changed_at",
            "changed_channel",
          ])
          .orderBy("id")
          .execute(),
        registros: await registros(contexto)
          .select([
            "id",
            "owner_id",
            "version",
            "work_id",
            "work_kind",
            "page_limit",
            "page",
            "minutes",
            diaDoRegistro,
            "created_at",
            "changed_at",
            "changed_channel",
            "deleted_at",
          ])
          .orderBy("entry_order")
          .execute(),
      };
    },
    async excluir(contexto) {
      const banco = tabelas(contexto);
      // A exclusão da conta remove primeiro os registros, na mesma transação que os livros.
      await banco.deleteFrom("progress_entries").where("owner_id", "=", contexto.titular).execute();
      await banco.deleteFrom("works").where("owner_id", "=", contexto.titular).execute();
    },
  },
  excluidos: {
    prazoEmDias: 90,
    async apagarAnteriores(contexto, ate) {
      await tabelas(contexto)
        .deleteFrom("progress_entries")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", ate)
        .execute();
    },
  },
});
