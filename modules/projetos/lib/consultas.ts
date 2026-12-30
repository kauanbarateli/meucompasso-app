/** As leituras de Projetos. A conta do progresso é uma só, de `dominio.ts`. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { lerResumosDeTarefas, type ResumoDaTarefa } from "@app/tarefas/servidor";
import { projetoPedido, semEntrada } from "../contrato.ts";
import { linhasDosVinculos, projetosVivos, vinculoGuardado, vinculosVivos } from "./leitura.ts";
import {
  comInicio,
  juntarTarefas,
  type Ligada,
  montarDetalhe,
  montarProjetoDaTarefa,
  montarProjetos,
  montarVinculosDasTarefas,
  semProjeto,
  type TarefaResumida,
} from "./montagem.ts";

const RESERVADA = { soNoAplicativo: true } as const;

export type ListaDeTarefas = ResumoDaTarefa[] & { indisponiveis?: string[] };

export type FonteDeAulas = (
  contexto: Contexto,
) => Promise<ReadonlyMap<string, readonly TarefaResumida["status"][]>>;

export function criarConsultas(
  lerTarefas: (
    contexto: Contexto,
    ids?: readonly Id[],
  ) => Promise<ListaDeTarefas> = lerResumosDeTarefas,
  lerAulas: FonteDeAulas = async () => new Map(),
) {
  const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

  /** As tarefas visíveis de cada vínculo, numa leitura só. */
  async function ligadas(
    contexto: Contexto,
    projeto?: Id,
  ): Promise<Ligada[] & { indisponiveis: string[] }> {
    const vinculos = await vinculosVivos(contexto, projeto);
    const ids = vinculos.map(({ task_id }) => task_id as Id);
    const lidas = await lerTarefas(contexto, ids);
    return Object.assign(juntarTarefas(vinculos, lidas), {
      indisponiveis: lidas.indisponiveis ?? [],
    });
  }

  const projetos: Consulta<object, Parameters<typeof montarProjetos>[0]> = {
    ...RESERVADA,
    entrada: semEntrada,
    carregar: async (contexto) => {
      const tarefas = await ligadas(contexto);
      return {
        hoje: hojeDe(contexto),
        lidos: await projetosVivos(contexto),
        tarefas,
        indisponiveis: tarefas.indisponiveis,
        aulas: await lerAulas(contexto),
      };
    },
    montar: montarProjetos,
  };

  const detalheDoProjeto: Consulta<{ id: string }, Parameters<typeof montarDetalhe>[0]> = {
    ...RESERVADA,
    entrada: projetoPedido,
    async carregar(contexto, { id }) {
      const vivos = await projetosVivos(contexto);
      const lido = vivos.find((projeto) => projeto.id === id);
      const hoje = hojeDe(contexto);
      if (!lido) return { hoje, projeto: null, tarefas: [], semProjeto: [] };

      const abertas: ListaDeTarefas = lido.archived ? [] : await lerTarefas(contexto);

      const tarefas = await ligadas(contexto, lido.id as Id);
      return {
        hoje,
        projeto: comInicio(lido, contexto.fuso),
        tarefas,
        indisponiveis: [...new Set([...(abertas.indisponiveis ?? []), ...tarefas.indisponiveis])],
        semProjeto: semProjeto(abertas, await linhasDosVinculos(contexto), vivos),

        aulas: (await lerAulas(contexto)).get(id) ?? null,
      };
    },
    montar: montarDetalhe,
  };

  /** O que o campo Projeto do detalhe da tarefa mostra. */
  const projetoDaTarefa: Consulta<{ id: string }, ReturnType<typeof montarProjetoDaTarefa> | null> =
    {
      ...RESERVADA,
      entrada: projetoPedido,
      async carregar(contexto, { id }) {
        const [visivel] = await lerTarefas(contexto, [id as Id]);

        if (!visivel) return null;
        const guardado = await vinculoGuardado(contexto, visivel.id);
        return montarProjetoDaTarefa(guardado, await projetosVivos(contexto));
      },
      montar: (lido) => lido,
    };

  /** Para a coluna Projeto da Lista: todos os vínculos de uma vez. */
  const projetosDasTarefas: Consulta<object, Awaited<ReturnType<typeof vinculosVivos>>> = {
    ...RESERVADA,
    entrada: semEntrada,
    carregar: (contexto) => vinculosVivos(contexto),
    montar: montarVinculosDasTarefas,
  };

  const projetosParaEstudos: Consulta<
    object,
    {
      projetos: Awaited<ReturnType<typeof projetosVivos>>;
      aulas: ReadonlyMap<string, readonly TarefaResumida["status"][]>;
    }
  > = {
    ...RESERVADA,
    entrada: semEntrada,
    async carregar(contexto) {
      return { projetos: await projetosVivos(contexto), aulas: await lerAulas(contexto) };
    },
    montar({ projetos, aulas }) {
      return {
        items: projetos
          .filter((projeto) => !projeto.archived && !aulas.has(projeto.id))
          .map(({ id, name }) => ({ id, nome: name })),
      };
    },
  };
  return { projetos, detalheDoProjeto, projetoDaTarefa, projetosDasTarefas, projetosParaEstudos };
}
