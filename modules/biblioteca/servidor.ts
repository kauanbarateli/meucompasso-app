import { type ComandoComImpedimento, definirServidor } from "@app/servidor/modulo";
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
  operacao: "criar",
  entidade: livro,
  capacidade: ESCREVER,
  campos: novoLivro,
  impedimento: impedirNovoLivro,
  sigilosos: ["title", "author", "edition"],
};

const registrarLeitura: ComandoComImpedimento = {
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

export const bibliotecaNoServidor = definirServidor({
  id: "biblioteca",
  inventario,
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
