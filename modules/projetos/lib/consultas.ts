/** As leituras de Projetos. A conta do progresso é uma só, de `dominio.ts`. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { lerResumosDeTarefas, type ResumoDaTarefa } from "@app/tarefas/servidor";
import { projetoPedido, semEntrada } from "../contrato.ts";
import { emAberto, porEntrega, progresso, selecionarFolhas } from "../dominio.ts";
import { linhasDosVinculos, projetosVivos, vinculoGuardado, vinculosVivos } from "./leitura.ts";

const ENTREGAS = 4;
const RESERVADA = { soNoAplicativo: true } as const;

const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

type ProjetoLido = Awaited<ReturnType<typeof projetosVivos>>[number];
type Ligada = ResumoDaTarefa & { vinculo: number; projeto: string };

/** As tarefas visíveis de cada vínculo, numa leitura só. */
async function ligadas(contexto: Contexto, projeto?: Id): Promise<Ligada[]> {
  const vinculos = await vinculosVivos(contexto, projeto);
  const tarefas = new Map(
    (
      await lerResumosDeTarefas(
        contexto,
        vinculos.map(({ task_id }) => task_id as Id),
      )
    ).map((tarefa) => [tarefa.id as string, tarefa]),
  );
  return vinculos.flatMap(({ task_id, version, project_id }) => {
    const tarefa = tarefas.get(task_id);
    return tarefa ? [{ ...tarefa, vinculo: version, projeto: project_id }] : [];
  });
}

function resumo(projeto: ProjetoLido, tarefas: readonly Ligada[]) {
  const proxima = tarefas.filter((tarefa) => emAberto(tarefa) && tarefa.due_on).sort(porEntrega)[0];
  return {
    id: projeto.id,
    version: projeto.version,
    nome: projeto.name,
    arquivado: projeto.archived,
    capa_id: projeto.cover_id,
    capa_pendente_id: projeto.pending_cover_id,
    folhas: selecionarFolhas(tarefas).map(({ id, title }) => ({ id, title })),
    progresso: progresso(tarefas.map(({ status }) => status)),
    proxima: proxima?.due_on ?? null,
  };
}

const daLista = ({ projeto, ...tarefa }: Ligada) => tarefa;

const projetos: Consulta<object, { hoje: string; lidos: ProjetoLido[]; tarefas: Ligada[] }> = {
  ...RESERVADA,
  entrada: semEntrada,
  carregar: async (contexto) => ({
    hoje: hojeDe(contexto),
    lidos: await projetosVivos(contexto),
    tarefas: await ligadas(contexto),
  }),
  montar({ hoje, lidos, tarefas }) {
    const porProjeto = new Map<string, Ligada[]>(lidos.map(({ id }) => [id, []]));
    for (const tarefa of tarefas) porProjeto.get(tarefa.projeto)?.push(tarefa);
    const ativos = new Map(
      lidos.filter(({ archived }) => !archived).map(({ id, name }) => [id, name]),
    );
    return {
      hoje,
      projetos: lidos.map((projeto) => resumo(projeto, porProjeto.get(projeto.id) ?? [])),
      entregas: tarefas
        .filter((tarefa) => emAberto(tarefa) && tarefa.due_on && ativos.has(tarefa.projeto))
        .sort(porEntrega)
        .slice(0, ENTREGAS)
        .map((tarefa) => ({ ...tarefa, nomeDoProjeto: ativos.get(tarefa.projeto) })),
    };
  },
};

interface LinhasDoProjeto {
  hoje: string;
  projeto: (ProjetoLido & { inicio: string }) | null;
  tarefas: Ligada[];
  semProjeto: (ResumoDaTarefa & { vinculo: number })[];
}

const detalheDoProjeto: Consulta<{ id: string }, LinhasDoProjeto> = {
  ...RESERVADA,
  entrada: projetoPedido,
  async carregar(contexto, { id }) {
    const vivos = await projetosVivos(contexto);
    const lido = vivos.find((projeto) => projeto.id === id);
    const hoje = hojeDe(contexto);
    if (!lido) return { hoje, projeto: null, tarefas: [], semProjeto: [] };
    const abertas = lido.archived ? [] : await lerResumosDeTarefas(contexto);
    // A linha de um projeto excluído, ou já desligada, não ocupa a tarefa e ainda diz a versão.
    const linhas = new Map(
      (await linhasDosVinculos(contexto)).map((linha) => [linha.task_id, linha]),
    );
    const comProjeto = new Set<string | null>(vivos.map((projeto) => projeto.id));
    const semProjeto = abertas.flatMap((tarefa) => {
      const linha = linhas.get(tarefa.id);
      return linha && comProjeto.has(linha.project_id)
        ? []
        : [{ ...tarefa, vinculo: linha?.version ?? 1 }];
    });
    const inicio = diaCivilDe(instante(new Date(lido.created_at).toISOString()), contexto.fuso);
    return {
      hoje,
      projeto: { ...lido, inicio },
      tarefas: await ligadas(contexto, lido.id as Id),
      semProjeto,
    };
  },
  montar({ hoje, projeto, tarefas, semProjeto }) {
    if (!projeto) return null;
    return {
      hoje,
      projeto: { ...resumo(projeto, tarefas), inicio: projeto.inicio },
      tarefas: [...tarefas].sort(porEntrega).map(daLista),
      semProjeto,
    };
  },
};

/** O que o campo Projeto do detalhe da tarefa mostra. */
const projetoDaTarefa: Consulta<
  { id: string },
  { version: number; projeto: string | null; projetos: ProjetoLido[] } | null
> = {
  ...RESERVADA,
  entrada: projetoPedido,
  async carregar(contexto, { id }) {
    const [visivel] = await lerResumosDeTarefas(contexto, [id as Id]);
    if (!visivel) return null;
    const guardado = await vinculoGuardado(contexto, visivel.id);
    const lidos = await projetosVivos(contexto);
    const atual = lidos.find((projeto) => projeto.id === guardado?.project_id);
    return {
      version: guardado?.version ?? 1,
      projeto: atual?.id ?? null,
      projetos: lidos.filter((projeto) => !projeto.archived || projeto.id === atual?.id),
    };
  },
  montar: (linhas) =>
    linhas && {
      ...linhas,
      projetos: linhas.projetos.map(({ id, name }) => ({ id, nome: name })),
    },
};

/** Para a coluna Projeto da Lista: todos os vínculos de uma vez. */
const projetosDasTarefas: Consulta<object, Awaited<ReturnType<typeof vinculosVivos>>> = {
  ...RESERVADA,
  entrada: semEntrada,
  carregar: (contexto) => vinculosVivos(contexto),
  montar: (vinculos) => ({
    vinculos: vinculos.map(({ task_id, project_id, name }) => ({
      tarefa: task_id,
      projeto: project_id,
      nome: name,
    })),
  }),
};

export const consultas = { projetos, detalheDoProjeto, projetoDaTarefa, projetosDasTarefas };
