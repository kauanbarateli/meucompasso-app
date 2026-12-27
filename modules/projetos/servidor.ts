/** Comandos, consultas e dados da conta de Projetos. */
import type { Comando, ComandoComImpedimento } from "@app/servidor/modulo";
import { definirServidor, SO_COMANDOS_E_BLOCOS } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  arquivamentoDeProjeto,
  desarquivamentoDeProjeto,
  edicaoDeProjeto,
  novoProjeto,
  restauracaoDeProjeto,
  vinculoDaTarefa,
} from "./contrato.ts";
import { DIAS_PARA_DESFAZER_EXCLUSAO } from "./dominio.ts";
import { consultas } from "./lib/consultas.ts";
import { impedimentoDoVinculo, projeto, projetoParaRestaurar, vinculo } from "./lib/entidades.ts";
import { inventario } from "./lib/inventario.ts";
import { tabelas } from "./lib/tabelas.ts";

/** Reservado ao aplicativo: a leitura traz títulos de tarefas junto. */
const RESERVADO = { soNoAplicativo: true } as const;
// O nome não vai para recibo, diário nem diagnóstico.
const noProjeto = { ...RESERVADO, entidade: projeto, sigilosos: ["name"] };

const editar = (campos: NonNullable<Comando["campos"]>): Comando => ({
  ...noProjeto,
  operacao: "editar",
  campos,
});

const vincularTarefa: ComandoComImpedimento = {
  ...RESERVADO,
  acaoUtil: true,
  operacao: "editar",
  entidade: vinculo,
  campos: vinculoDaTarefa,
  impedimento: impedimentoDoVinculo,
};

export const projetosNoServidor = definirServidor({
  id: "projetos",
  desativacao: SO_COMANDOS_E_BLOCOS,
  inventario,
  comandos: {
    criarProjeto: { ...noProjeto, operacao: "criar", acaoUtil: true, campos: novoProjeto },
    editarProjeto: { ...editar(edicaoDeProjeto), acaoUtil: true },
    arquivarProjeto: editar(arquivamentoDeProjeto),
    desarquivarProjeto: editar(desarquivamentoDeProjeto),
    excluirProjeto: { ...noProjeto, operacao: "excluir" },
    restaurarProjeto: { ...editar(restauracaoDeProjeto), entidade: projetoParaRestaurar },
    vincularTarefa,
  },
  consultas,
  excluidos: {
    prazoEmDias: DIAS_PARA_DESFAZER_EXCLUSAO,
    async apagarAnteriores(contexto, limite) {
      const banco = tabelas(contexto);
      const antigos = banco
        .selectFrom("projects")
        .select("id")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", limite);
      await banco
        .updateTable("project_tasks")
        .set({ project_id: null, version: sql`version + 1` })
        .where("owner_id", "=", contexto.titular)
        .where("project_id", "in", antigos)
        .execute();
      await banco
        .deleteFrom("projects")
        .where("owner_id", "=", contexto.titular)
        .where("deleted_at", "<", limite)
        .execute();
    },
  },
  dadosDaConta: {
    leitura: {
      projetos: {
        titulo: "Projetos",
        arquivo: "projetos",
        campos: {
          name: { rotulo: "Nome" },
          archived: { rotulo: "Arquivado" },
          created_at: { rotulo: "Criado em", formato: "instante" },
          deleted_at: { rotulo: "Exclusão", formato: "instante" },
        },
      },
      tarefas_dos_projetos: {
        titulo: "Tarefas dos projetos",
        arquivo: "tarefas-dos-projetos",
        campos: {
          task_id: { rotulo: "Tarefa" },
          project_id: { rotulo: "Projeto" },
        },
      },
    },
    async exportar(contexto) {
      const banco = tabelas(contexto);
      const { titular } = contexto;
      return {
        projetos: await banco
          .selectFrom("projects")
          .select(["id", "version", "name", "archived", "created_at", "deleted_at"])
          .where("owner_id", "=", titular)
          .orderBy("id")
          .execute(),
        tarefas_dos_projetos: await banco
          .selectFrom("project_tasks")
          .select(["task_id", "project_id"])
          .where("owner_id", "=", titular)
          .where("project_id", "is not", null)
          .orderBy("task_id")
          .execute(),
      };
    },
    async excluir(contexto) {
      for (const tabela of ["project_tasks", "projects"] as const) {
        await tabelas(contexto)
          .deleteFrom(tabela)
          .where("owner_id", "=", contexto.titular)
          .execute();
      }
    },
  },
});
