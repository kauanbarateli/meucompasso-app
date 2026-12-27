/** As leituras de Projetos. A conta do progresso é uma só, de `dominio.ts`. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { lerResumosDeTarefas } from "@app/tarefas/servidor";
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
} from "./montagem.ts";

const RESERVADA = { soNoAplicativo: true } as const;

const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

/** As tarefas visíveis de cada vínculo, numa leitura só. */
async function ligadas(contexto: Contexto, projeto?: Id): Promise<Ligada[]> {
  const vinculos = await vinculosVivos(contexto, projeto);
  const ids = vinculos.map(({ task_id }) => task_id as Id);
  return juntarTarefas(vinculos, await lerResumosDeTarefas(contexto, ids));
}

const projetos: Consulta<object, Parameters<typeof montarProjetos>[0]> = {
  ...RESERVADA,
  entrada: semEntrada,
  carregar: async (contexto) => ({
    hoje: hojeDe(contexto),
    lidos: await projetosVivos(contexto),
    tarefas: await ligadas(contexto),
  }),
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
    const abertas = lido.archived ? [] : await lerResumosDeTarefas(contexto);
    return {
      hoje,
      projeto: comInicio(lido, contexto.fuso),
      tarefas: await ligadas(contexto, lido.id as Id),
      semProjeto: semProjeto(abertas, await linhasDosVinculos(contexto), vivos),
    };
  },
  montar: montarDetalhe,
};

/** O que o campo Projeto do detalhe da tarefa mostra. */
const projetoDaTarefa: Consulta<{ id: string }, ReturnType<typeof montarProjetoDaTarefa> | null> = {
  ...RESERVADA,
  entrada: projetoPedido,
  async carregar(contexto, { id }) {
    const [visivel] = await lerResumosDeTarefas(contexto, [id as Id]);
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

export const consultas = { projetos, detalheDoProjeto, projetoDaTarefa, projetosDasTarefas };
