/**
 * Como as leituras de Projetos se montam, a partir de linhas já lidas. O serviço entrega as linhas
 * do banco, e o Mac sem rede entrega as da cópia: a conta, a ordem e o formato saem daqui.
 */
import { diaCivilDe, type Fuso, instante } from "@app/base/tempo";
import { VINCULOS } from "../contrato.ts";
import {
  emAberto,
  porEntrega,
  progressoDoProjeto,
  selecionarFolhas,
  type TarefaAberta,
} from "../dominio.ts";

const ENTREGAS = 4;

export interface ProjetoGuardado {
  id: string;
  version: number;
  name: string;
  description?: string;
  archived: boolean;
  cover_id: string | null;
  cover_scene?: string | null;
  pending_cover_id: string | null;
  created_at: Date | string;
}

/** O que Projetos lê de uma tarefa visível do titular. */
export interface TarefaResumida {
  id: string;
  version: number;
  title: string;
  status: TarefaAberta["status"];
  due_on: string | null;
  due_time: string | null;
  externa?: boolean;
}

/** A tarefa com o projeto em que está e a versão desse vínculo. */
export type Ligada = TarefaResumida & { vinculo: number; projeto: string };

/** A linha de uma tarefa que já foi ligada. Sem projeto, ela ainda diz a versão. */
export interface LinhaDaTarefa {
  task_id: string;
  version: number;
  project_id: string | null;
}

/** As tarefas visíveis de cada vínculo com um projeto que existe. */
export function juntarTarefas(
  vinculos: readonly { task_id: string; version: number; project_id: string }[],
  tarefas: readonly TarefaResumida[],
): Ligada[] {
  const porId = new Map(tarefas.map((tarefa) => [tarefa.id, tarefa]));
  return vinculos.flatMap(({ task_id, version, project_id }) => {
    const tarefa = porId.get(task_id);
    return tarefa ? [{ ...tarefa, vinculo: version, projeto: project_id }] : [];
  });
}

function resumo(
  projeto: ProjetoGuardado,
  tarefas: readonly Ligada[],
  aulas: readonly TarefaAberta["status"][] | null = null,
) {
  const proxima = tarefas.filter((tarefa) => emAberto(tarefa) && tarefa.due_on).sort(porEntrega)[0];
  return {
    id: projeto.id,
    version: projeto.version,
    nome: projeto.name,
    descricao: projeto.description ?? "",
    arquivado: projeto.archived,
    capa_id: projeto.cover_id,
    ...(projeto.cover_scene && { cena: projeto.cover_scene }),
    capa_pendente_id: projeto.pending_cover_id,
    folhas: selecionarFolhas(tarefas).map(({ id, title }) => ({ id, title })),
    progresso: progressoDoProjeto(
      tarefas.map(({ status }) => status),
      aulas,
    ),
    proxima: proxima?.due_on ?? null,
  };
}

export function montarProjetos({
  hoje,
  lidos,
  tarefas,
  aulas,
  indisponiveis,
}: {
  hoje: string;
  indisponiveis?: readonly string[];
  lidos: readonly ProjetoGuardado[];
  tarefas: readonly Ligada[];
  aulas?: ReadonlyMap<string, readonly TarefaAberta["status"][]>;
}) {
  const porProjeto = new Map<string, Ligada[]>(lidos.map(({ id }) => [id, []]));
  for (const tarefa of tarefas) porProjeto.get(tarefa.projeto)?.push(tarefa);
  const ativos = new Map(
    lidos.filter(({ archived }) => !archived).map(({ id, name }) => [id, name]),
  );
  return {
    hoje,
    ...(indisponiveis?.length && { indisponiveis }),
    projetos: lidos.map((projeto) =>
      resumo(projeto, porProjeto.get(projeto.id) ?? [], aulas?.get(projeto.id) ?? null),
    ),
    entregas: tarefas
      .filter((tarefa) => emAberto(tarefa) && tarefa.due_on && ativos.has(tarefa.projeto))
      .sort(porEntrega)
      .slice(0, ENTREGAS)
      .map((tarefa) => ({ ...tarefa, nomeDoProjeto: ativos.get(tarefa.projeto) })),
  };
}

/** O projeto com o dia em que começou, no fuso da conta. */
export const comInicio = <Lido extends ProjetoGuardado>(projeto: Lido, fuso: Fuso) => ({
  ...projeto,
  inicio: diaCivilDe(instante(new Date(projeto.created_at).toISOString()), fuso),
});

/** Das tarefas em aberto, as que a página pode ligar, com a versão do vínculo de cada uma. */
export function semProjeto(
  abertas: readonly TarefaResumida[],
  linhas: readonly LinhaDaTarefa[],
  vivos: readonly ProjetoGuardado[],
) {
  // A linha de um projeto excluído, ou já desligada, não ocupa a tarefa e ainda diz a versão.
  const porTarefa = new Map(linhas.map((linha) => [linha.task_id, linha]));
  const comProjeto = new Set<string | null>(vivos.map((projeto) => projeto.id));
  return abertas.flatMap((tarefa) => {
    const linha = porTarefa.get(tarefa.id);
    return linha && comProjeto.has(linha.project_id)
      ? []
      : [{ ...tarefa, vinculo: linha?.version ?? 1 }];
  });
}

export function montarDetalhe({
  hoje,
  projeto,
  tarefas,
  semProjeto,
  aulas,
  indisponiveis,
}: {
  hoje: string;
  indisponiveis?: readonly string[];
  projeto: (ProjetoGuardado & { inicio: string }) | null;
  tarefas: readonly Ligada[];
  semProjeto: (TarefaResumida & { vinculo: number })[];
  aulas?: readonly TarefaAberta["status"][] | null;
}) {
  if (!projeto) return null;
  return {
    hoje,
    ...(indisponiveis?.length && { indisponiveis }),
    projeto: { ...resumo(projeto, tarefas, aulas ?? null), inicio: projeto.inicio },
    tarefas: [...tarefas].sort(porEntrega).map(({ projeto, ...tarefa }) => tarefa),
    semProjeto,
  };
}

/** O que o campo Projeto de uma tarefa visível mostra: os projetos abertos e o atual. */
export function montarProjetoDaTarefa(
  linha: { version: number; project_id: string | null } | undefined,
  lidos: readonly ProjetoGuardado[],
) {
  const atual = lidos.find((projeto) => projeto.id === linha?.project_id);
  return {
    version: linha?.version ?? 1,
    projeto: atual?.id ?? null,
    projetos: lidos
      .filter((projeto) => !projeto.archived || projeto.id === atual?.id)
      .map(({ id, name }) => ({ id, nome: name })),
  };
}

export const montarVinculosDasTarefas = (
  vinculos: readonly { task_id: string; project_id: string; name: string }[],
) => ({
  vinculos: vinculos.map(({ task_id, project_id, name }) => ({
    tarefa: task_id,
    projeto: project_id,
    nome: name,
  })),
});

/** `sem_internet` só o Mac responde: a cópia não traz aquele tipo de registro. */
export type ItemLido =
  | { titulo: string; situacao: string | null; destino: string }
  | { indisponivel: "excluido" | "sem_acesso" | "sem_internet"; orientacao?: string };

export interface LigacaoGuardada {
  id: string;
  version: number;
  kind: string;
  target_id: string;
}

/** Sem acesso, excluído ou sem leitura, nada do original sai daqui: nem o título que ele tinha. */
const aparencia = (lido: ItemLido) =>
  "indisponivel" in lido
    ? {
        titulo: null,
        situacao: lido.orientacao ?? null,
        destino: null,
        indisponivel: lido.indisponivel,
      }
    : { ...lido, indisponivel: null };

/** Os que um curso novo pode usar: em andamento e sem outro curso. */
export function montarProjetosParaEstudos(
  projetos: readonly { id: string; name: string; archived: boolean }[],
  aulas: { has(projeto: string): boolean },
) {
  return {
    items: projetos
      .filter((projeto) => !projeto.archived && !aulas.has(projeto.id))
      .map(({ id, name }) => ({ id, nome: name })),
  };
}

/**
 * Os itens de um projeto, agrupados por tipo. `ligacoes` vêm na ordem em que foram feitas, e
 * `registro` na ordem em que os tipos aparecem; o tipo sem registro vem por último.
 */
export async function montarGrupos(
  ligacoes: readonly LigacaoGuardada[],
  registro: ReadonlyMap<string, { titulo: string; icone: string }>,
  inteiro: string | undefined,
  lerDoTipo: (tipo: string, alvos: string[]) => Promise<(alvo: string) => ItemLido>,
) {
  const porTipo = Map.groupBy(ligacoes, ({ kind }) => kind);
  const ordem = [...registro.keys()].filter((tipo) => porTipo.has(tipo));
  ordem.push(...[...porTipo.keys()].filter((tipo) => !registro.has(tipo)));
  return Promise.all(
    ordem.map(async (nome) => {
      const todos = porTipo.get(nome) ?? [];
      const pagina = todos.slice(0, nome === inteiro ? VINCULOS.inteiro : VINCULOS.pagina);
      const ler = await lerDoTipo(
        nome,
        pagina.map((linha) => linha.target_id),
      );
      const tipo = registro.get(nome);
      return {
        tipo: nome,
        titulo: tipo?.titulo ?? "Outros itens",
        icone: tipo?.icone ?? "vinculo",
        total: todos.length,
        itens: pagina.map((linha) => ({
          id: linha.id,
          version: linha.version,
          alvo: linha.target_id,
          ...aparencia(ler(linha.target_id)),
        })),
      };
    }),
  );
}

export function montarEscolha(
  alcancados: readonly { tipo: string; titulo: string }[],
  escolhido: string | null,
  registros: readonly { id: string; titulo: string; situacao: string | null }[],
  ligados: ReadonlySet<string>,
) {
  return {
    tipos: alcancados.map(({ tipo, titulo }) => ({ tipo, titulo })),
    tipo: escolhido,
    registros: registros.map((lido) => ({ ...lido, ligado: ligados.has(lido.id) })),
  };
}

export const montarProjetosDoRegistro = (
  vivos: readonly ProjetoGuardado[],
  ligacoes: ReadonlyMap<string, { id: string; version: number }>,
) => ({
  projetos: vivos
    .map(({ id, name, archived }) => ({
      id,
      nome: name,
      arquivado: archived,
      ligacao: ligacoes.get(id) ?? null,
    }))
    .filter((projeto) => !projeto.arquivado || projeto.ligacao),
});
