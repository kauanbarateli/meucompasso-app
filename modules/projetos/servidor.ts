/** Comandos, consultas e dados da conta de Projetos. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  Comando,
  ComandoComImpedimento,
  FonteDeBusca,
  ModuloNoServidor,
  OrigemDaBusca,
} from "@app/servidor/modulo";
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
import { criarVinculos } from "./lib/vinculos.ts";

export { reunirVinculaveis } from "./lib/vinculaveis.ts";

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

/** O que a busca acha: o nome dos projetos que não foram excluídos. */
const naBusca: FonteDeBusca = {
  ...RESERVADO,
  tipo: "projeto",
  grupo: "Projetos",
  ordem: 3,
  destino: { tela: "/projetos", parametro: "projeto" },
  async ler(contexto, ids) {
    if (!ids.length) return [];
    const linhas = await tabelas(contexto)
      .selectFrom("projects")
      .select(["id", "name", "archived", "changed_at"])
      .where("owner_id", "=", contexto.titular)
      .where("id", "in", ids)
      .where("deleted_at", "is", null)
      .execute();
    return linhas.map((linha) => ({
      id: linha.id as Id,
      titulo: linha.name,
      texto: "",
      origem: linha.archived ? "Arquivado" : null,
      mudadoEm: instante(new Date(linha.changed_at).toISOString()),
    }));
  },
  async listar(contexto, depois, limite) {
    let consulta = tabelas(contexto)
      .selectFrom("projects")
      .select("id")
      .where("owner_id", "=", contexto.titular)
      .where("deleted_at", "is", null);
    if (depois) consulta = consulta.where("id", ">", depois);
    const linhas = await consulta.orderBy("id").limit(limite).execute();
    return linhas.map((linha) => linha.id as Id);
  },
};

/**
 * De onde é um achado: o projeto dele, seja a tarefa posta no projeto ou o registro ligado a ele.
 * Vale para qualquer tipo, porque Projetos guarda só o identificador e não conhece os donos.
 */
const projetoDoAchado: OrigemDaBusca = {
  async ler(contexto, ids) {
    const banco = tabelas(contexto);
    const linhas = await banco
      .selectFrom("project_tasks as v")
      .innerJoin("projects as p", (join) =>
        join.onRef("p.owner_id", "=", "v.owner_id").onRef("p.id", "=", "v.project_id"),
      )
      .select(["v.task_id as id", "p.name"])
      .where("v.owner_id", "=", contexto.titular)
      .where("v.task_id", "in", ids)
      .where("p.deleted_at", "is", null)
      .union(
        banco
          .selectFrom("project_links as l")
          .innerJoin("projects as p", (join) =>
            join.onRef("p.owner_id", "=", "l.owner_id").onRef("p.id", "=", "l.project_id"),
          )
          .select(["l.target_id as id", "p.name"])
          .where("l.owner_id", "=", contexto.titular)
          .where("l.target_id", "in", ids)
          .where("l.removed_at", "is", null)
          .where("p.deleted_at", "is", null),
      )
      .execute();
    // Ligado a vários, vale sempre o mesmo: o primeiro pelo nome.
    const nomes = new Map<Id, string>();
    for (const { id, name } of linhas.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))) {
      if (!nomes.has(id as Id)) nomes.set(id as Id, name);
    }
    return nomes;
  },
};

/** `modulos` é o registro inteiro do serviço: é dele que saem os tipos que se ligam a um projeto. */
export function criarProjetosNoServidor({
  modulos,
}: {
  modulos: () => readonly ModuloNoServidor[];
}) {
  const vinculos = criarVinculos(modulos);
  return definirServidor({
    id: "projetos",
    desativacao: SO_COMANDOS_E_BLOCOS,
    busca: { fontes: [naBusca], origens: [projetoDoAchado] },
    inventario,
    comandos: {
      criarProjeto: { ...noProjeto, operacao: "criar", acaoUtil: true, campos: novoProjeto },
      editarProjeto: { ...editar(edicaoDeProjeto), acaoUtil: true },
      arquivarProjeto: editar(arquivamentoDeProjeto),
      desarquivarProjeto: editar(desarquivamentoDeProjeto),
      excluirProjeto: { ...noProjeto, operacao: "excluir" },
      restaurarProjeto: { ...editar(restauracaoDeProjeto), entidade: projetoParaRestaurar },
      vincularTarefa,
      ...vinculos.comandos,
    },
    consultas: { ...consultas, ...vinculos.consultas },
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
        // O desligado há mais tempo que o desfazer alcança sai de vez.
        await banco
          .deleteFrom("project_links")
          .where("owner_id", "=", contexto.titular)
          .where("removed_at", "<", limite)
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
        itens_dos_projetos: {
          titulo: "Itens ligados aos projetos",
          arquivo: "itens-dos-projetos",
          campos: {
            project_id: { rotulo: "Projeto" },
            kind: { rotulo: "Tipo" },
            target_id: { rotulo: "Item" },
            removed_at: { rotulo: "Desligado em", formato: "instante" },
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
          itens_dos_projetos: await banco
            .selectFrom("project_links")
            .select(["id", "version", "project_id", "kind", "target_id", "removed_at"])
            .where("owner_id", "=", titular)
            .orderBy("id")
            .execute(),
        };
      },
      async excluir(contexto) {
        for (const tabela of ["project_links", "project_tasks", "projects"] as const) {
          await tabelas(contexto)
            .deleteFrom(tabela)
            .where("owner_id", "=", contexto.titular)
            .execute();
        }
      },
    },
  });
}
