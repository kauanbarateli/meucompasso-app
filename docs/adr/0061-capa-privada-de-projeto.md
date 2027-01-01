/** Comandos, consultas e dados da conta de Projetos. */
import type { Comando, ComandoComImpedimento, ModuloNoServidor } from "@app/servidor/modulo";
import { apagarObjetosPrivados, definirServidor, SO_COMANDOS_E_BLOCOS } from "@app/servidor/modulo";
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
import { alterarCapaDoProjeto, entradaDaCapa, FINALIDADE_DA_CAPA } from "./lib/capa-servidor.ts";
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
    inventario,
    finalidadesDeArquivo: {
      [FINALIDADE_DA_CAPA]: {
        tamanhoMaximo: 10_000_000,
        imagem: true,
        tipos: ["image/jpeg", "image/png"],
        ladoMaximo: 4096,
        lerEntrada: entradaDaCapa,
      },
    },
    comandos: {
      criarProjeto: { ...noProjeto, operacao: "criar", acaoUtil: true, campos: novoProjeto },
      editarProjeto: { ...editar(edicaoDeProjeto), acaoUtil: true },
      alterarCapaDoProjeto,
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
        const capas = await banco
          .selectFrom("projects")
          .select(["cover_id", "pending_cover_id"])
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        await banco
          .deleteFrom("projects")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        await apagarObjetosPrivados(
          contexto,
          capas.flatMap(({ cover_id, pending_cover_id }) =>
            [cover_id, pending_cover_id].filter((id): id is string => id !== null),
          ),
          FINALIDADE_DA_CAPA,
        );
        const orfaos = await sql<{ id: string }>`SELECT o.id FROM stored_objects o
          WHERE o.owner_id = ${contexto.titular} AND o.purpose = ${FINALIDADE_DA_CAPA}
            AND o.created_at < ${contexto.agora}::timestamptz - interval '24 hours'
            AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.owner_id = o.owner_id
              AND (p.cover_id = o.id OR p.pending_cover_id = o.id))`.execute(contexto.banco);
        await apagarObjetosPrivados(
          contexto,
          orfaos.rows.map(({ id }) => id),
          FINALIDADE_DA_CAPA,
        );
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
          omitir: ["pending_cover_id"],
          campos: {
            name: { rotulo: "Nome" },
            archived: { rotulo: "Arquivado" },
            cover_id: { rotulo: "Capa", formato: "arquivo-da-copia" },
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
            .select(["id", "version", "name", "archived", "cover_id", "created_at", "deleted_at"])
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
        const capas = await tabelas(contexto)
          .selectFrom("projects")
          .select(["cover_id", "pending_cover_id"])
          .where("owner_id", "=", contexto.titular)
          .execute();
        for (const tabela of ["project_links", "project_tasks", "projects"] as const) {
          await tabelas(contexto)
            .deleteFrom(tabela)
            .where("owner_id", "=", contexto.titular)
            .execute();
        }
        const objetos = await sql<{
          id: string;
        }>`SELECT id FROM stored_objects WHERE owner_id = ${contexto.titular}
          AND purpose = ${FINALIDADE_DA_CAPA}`.execute(contexto.banco);
        await apagarObjetosPrivados(
          contexto,
          [
            ...capas.flatMap(({ cover_id, pending_cover_id }) =>
              [cover_id, pending_cover_id].filter((id): id is string => id !== null),
            ),
            ...objetos.rows.map(({ id }) => id),
          ],
          FINALIDADE_DA_CAPA,
        );
      },
    },
  });
}
