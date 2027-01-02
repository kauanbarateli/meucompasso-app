/** Comandos, consultas e dados da conta de Projetos. */
import { type Id, identificador } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import { descreverFalha } from "@app/servidor/api";
import type {
  Comando,
  ComandoComImpedimento,
  Consulta,
  Contexto,
  FonteDeBusca,
  ModuloNoServidor,
  OrigemDaBusca,
} from "@app/servidor/modulo";
import {
  apagarObjetosPrivados,
  consultaDeFora,
  definirServidor,
  SO_COMANDOS_E_BLOCOS,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { lerResumosDeTarefas, type ResumoDaTarefa } from "@app/tarefas/servidor";
import { sql } from "kysely";
import { z } from "zod";
import {
  arquivamentoDeProjeto,
  desarquivamentoDeProjeto,
  edicaoDeProjeto,
  novoProjeto,
  projetoPedido,
  restauracaoDeProjeto,
  vinculoDaTarefa,
} from "./contrato.ts";
import { DIAS_PARA_DESFAZER_EXCLUSAO } from "./dominio.ts";
import {
  alterarCapaDoProjeto,
  cancelarCapaPendente,
  entradaDaCapa,
  FINALIDADE_DA_CAPA,
} from "./lib/capa-servidor.ts";

import { criarConsultas, type FonteDeAulas, type ListaDeTarefas } from "./lib/consultas.ts";
import { delegacoesDoProjeto } from "./lib/delegacao-servidor.ts";
import {
  criarVinculo,
  impedimentoDoVinculo,
  projeto,
  projetoParaRestaurar,
} from "./lib/entidades.ts";

import { inventario } from "./lib/inventario.ts";
import { projetoGuardado } from "./lib/leitura.ts";
import {
  apagarAnteriores as apagarProjetosAnteriores,
  soltarTarefasVencidas,
} from "./lib/limpeza.ts";
import { tabelas } from "./lib/tabelas.ts";
import { criarVinculos } from "./lib/vinculos.ts";

export {
  apagarPropostasDeDelegacao,
  concluirDelegacao,
  delegacaoParaRetorno,
  delegacoesDoProjeto,
  guardarPropostaDeDelegacao,
  omitirNomesDasDelegacoes,
  propostasDeDelegacao,
} from "./lib/delegacao-servidor.ts";
export { reunirVinculaveis } from "./lib/vinculaveis.ts";
export { registrarVinculosCriados } from "./lib/vinculos.ts";

/** Curso só pode ser ligado a projeto ativo do mesmo titular. */
export async function projetoRecebeCurso(
  contexto: import("@app/servidor/modulo").Contexto,
  id: Id,
): Promise<boolean> {
  const projeto = await projetoGuardado(contexto, id);
  return !!projeto && !projeto.deleted_at && !projeto.archived;
}

/** Reservado ao aplicativo: a leitura traz títulos de tarefas junto. */
const RESERVADO = { soNoAplicativo: true } as const;
// O nome não vai para recibo, diário nem diagnóstico.
const noProjeto = { ...RESERVADO, entidade: projeto, sigilosos: ["name", "description"] };

const editar = (campos: NonNullable<Comando["campos"]>): Comando => ({
  ...noProjeto,
  operacao: "editar",
  campos,
});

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

  lerAulas,
  tarefasExternas,
  historicoDeDelegacoes,
  apagarParticipantesExternos,
}: {
  modulos: () => readonly ModuloNoServidor[];
  lerAulas?: FonteDeAulas;
  tarefasExternas?: (contexto: Contexto) => Promise<ListaDeTarefas>;
  historicoDeDelegacoes?: Consulta<{ id: string; antes?: string | undefined }, never>;
  apagarParticipantesExternos?: (contexto: Contexto, ids: readonly Id[]) => Promise<void>;
}) {
  const historicoSemOrigem = consultaDeFora({
    soNoAplicativo: true,
    entrada: projetoPedido.extend({ antes: z.uuid().optional() }),
    async deFora(ler, { id, antes }) {
      return ler(async (contexto) => {
        const pagina = await delegacoesDoProjeto(
          contexto,
          identificador(id),
          antes ? identificador(antes) : undefined,
        );
        if (!pagina) return null;
        return {
          continuar: pagina.continuar,
          itens: pagina.registros.map((item) => ({
            id: item.id,
            dia: diaCivilDe(
              instante(new Date(item.confirmed_at as Date | string).toISOString()),
              contexto.fuso,
            ),
            pessoas: null,
            url: null,
          })),
        };
      });
    },
  });
  async function lerTarefas(contexto: Contexto, ids?: readonly Id[]) {
    const proprias = await lerResumosDeTarefas(contexto, ids);
    if (!tarefasExternas || !contexto.doAplicativo || (ids && proprias.length === ids.length))
      return proprias;
    const externas: ListaDeTarefas = await tarefasExternas(contexto).catch((erro: unknown) => {
      // Na transação do pedido, uma falha do banco não pode ser escondida.
      if (descreverFalha(erro).tipo === "DatabaseError") throw erro;
      return Object.assign([] as ResumoDaTarefa[], { indisponiveis: ["clickup"] });
    });
    const conhecidos = new Set(proprias.map(({ id }) => id));
    const pedidos = ids ? new Set(ids) : null;
    return Object.assign(
      [
        ...proprias,
        ...externas.filter(
          ({ id, status }) =>
            !conhecidos.has(id) &&
            (pedidos ? pedidos.has(id) : ["open", "in_progress", "paused"].includes(status)),
        ),
      ],
      { indisponiveis: externas.indisponiveis ?? [] },
    );
  }
  const vincularTarefa: ComandoComImpedimento = {
    ...RESERVADO,
    acaoUtil: true,
    operacao: "editar",
    entidade: criarVinculo(lerTarefas),
    campos: vinculoDaTarefa,
    impedimento: impedimentoDoVinculo,
  };
  const consultas = criarConsultas(lerTarefas, lerAulas);
  const vinculos = criarVinculos(modulos);
  return definirServidor({
    id: "projetos",
    desativacao: SO_COMANDOS_E_BLOCOS,
    busca: { fontes: [naBusca], origens: [projetoDoAchado] },
    async ligadoA(contexto, tipo, id) {
      if (tipo !== "tarefa") return false;
      const linha = await tabelas(contexto)
        .selectFrom("project_tasks")
        .select("task_id")
        .where("owner_id", "=", contexto.titular)
        .where("task_id", "=", id)
        .where("project_id", "is not", null)
        .executeTakeFirst();
      return !!linha;
    },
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

    consultas: {
      ...consultas,
      ...vinculos.consultas,
      historicoDeDelegacoesDoProjeto: historicoDeDelegacoes ?? historicoSemOrigem,
    },

    copia: [
      { tipo: "projeto", consulta: "projetos", vista: "sync_project_records" },
      {
        tipo: "projeto_da_tarefa",
        consulta: "projetosDasTarefas",
        vista: "sync_project_task_records",
      },
      {
        tipo: "vinculo_de_projeto",
        consulta: "itensDoProjeto",
        vista: "sync_project_link_records",
      },
    ],
    excluidos: {
      prazoEmDias: DIAS_PARA_DESFAZER_EXCLUSAO,
      async apagarAnteriores(contexto, limite) {
        // A limpeza disputa a mesma trava que os comandos e a confirmação de arquivos.
        await travarContadorDeMudancas(contexto);
        const banco = tabelas(contexto);
        const pendenciasVencidas = await sql<{ id: string }>`SELECT p.id FROM projects p
          JOIN stored_objects o ON o.owner_id = p.owner_id AND o.id = p.pending_cover_id
          WHERE p.owner_id = ${contexto.titular}
            AND o.created_at < ${contexto.agora}::timestamptz - interval '24 hours'`.execute(
          contexto.banco,
        );
        for (const { id } of pendenciasVencidas.rows)
          await cancelarCapaPendente(contexto, identificador(id));
        const capas = await banco
          .selectFrom("projects")
          .select(["cover_id", "pending_cover_id"])
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", limite)
          .execute();
        // A limpeza compartilhada retira vínculos e avisa a cópia antes dos projetos.
        await apagarProjetosAnteriores(contexto, limite, apagarParticipantesExternos);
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
      },
    },
    // O vínculo sai antes da tarefa que a limpeza de Tarefas vai apagar.
    antesDeApagar: { tarefas: soltarTarefasVencidas },
    dadosDaConta: {
      leitura: {
        projetos: {
          titulo: "Projetos",
          arquivo: "projetos",
          omitir: ["pending_cover_id"],
          campos: {
            name: { rotulo: "Nome" },
            description: { rotulo: "Descrição" },
            archived: { rotulo: "Arquivado" },
            cover_id: { rotulo: "Capa", formato: "arquivo-da-copia" },
            cover_scene: { rotulo: "Gravura da pasta" },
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
        tarefas_externas_dos_projetos: {
          titulo: "Tarefas externas dos projetos",
          arquivo: "tarefas-externas-dos-projetos",
          campos: { task_id: { rotulo: "Tarefa" }, project_id: { rotulo: "Projeto" } },
        },
        delegacoes_dos_projetos: {
          titulo: "Delegações dos projetos",
          arquivo: "delegacoes-dos-projetos",
          campos: {
            task_id: { rotulo: "Tarefa" },
            project_id: { rotulo: "Projeto" },
            recipients: { rotulo: "Pessoas" },
            created_at: { rotulo: "Proposta em", formato: "instante" },
            confirmed_at: { rotulo: "Confirmada em", formato: "instante" },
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
            .select([
              "id",
              "version",
              "name",
              "description",
              "archived",
              "cover_id",
              "cover_scene",
              "created_at",
              "deleted_at",
            ])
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
          tarefas_externas_dos_projetos: await banco
            .selectFrom("project_clickup_tasks")
            .select(["task_id", "project_id"])
            .where("owner_id", "=", titular)
            .orderBy("task_id")
            .execute(),
          delegacoes_dos_projetos: await banco
            .selectFrom("project_delegations")
            .select([
              "id",
              "version",
              "task_id",
              "project_id",
              "recipients",
              "created_at",
              "confirmed_at",
            ])
            .where("owner_id", "=", titular)
            .orderBy("id")
            .execute(),
          itens_dos_projetos: await banco
            .selectFrom("project_links")
            .select(["id", "version", "project_id", "kind", "target_id", "removed_at"])
            .where("owner_id", "=", titular)
            .orderBy("id")
            .execute(),
        };
      },
      async excluirDoTitular(contexto) {
        const capas = await tabelas(contexto)
          .selectFrom("projects")
          .select(["cover_id", "pending_cover_id"])
          .where("owner_id", "=", contexto.titular)
          .execute();
        for (const tabela of [
          "project_delegations",
          "project_clickup_tasks",
          "project_links",
          "project_tasks",
          "projects",
        ] as const) {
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
