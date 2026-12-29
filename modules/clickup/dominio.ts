/** Transições puras da carga. A persistência grava cada transição inteira em uma transação. */
export interface TarefaDaOrigem {
  id: string;
  workspace: string;
  space: string;
  list: string;
  title: string;
  originalStatus: string;
  statusType: string;
  dueAt: string | null;
  closedAt: string | null;
}
export interface AcessoATarefa {
  conexao: string;
  tarefa: TarefaDaOrigem;
}
export interface TarefaCompartilhada {
  workspace: string;
  id: string;
  acessos: AcessoATarefa[];
}
export interface Carga {
  conexao: string;
  workspace: string;
  listas: readonly string[];
  proxima: number;
  terminou: boolean;
  recebidas: TarefaDaOrigem[];
}
export interface EstadoDaCarga {
  tarefas: TarefaCompartilhada[];
  cargas: Carga[];
}

const igual = (
  a: Pick<TarefaDaOrigem, "id" | "workspace">,
  b: Pick<TarefaDaOrigem, "id" | "workspace">,
) => a.id === b.id && a.workspace === b.workspace;
const alvo = (carga: Carga, conexao: string, workspace: string) =>
  carga.conexao === conexao && carga.workspace === workspace;

/** Uma carga interrompida é retomada; mudança de seleção exige iniciar outra carga. */
export function iniciarCarga(
  estado: EstadoDaCarga,
  conexao: string,
  workspace: string,
  listas: readonly string[],
): EstadoDaCarga {
  if (!conexao || !workspace || listas.some((id) => !id)) throw new Error("Carga inválida.");
  const atual = estado.cargas.find((carga) => alvo(carga, conexao, workspace));
  const escolhidas = [...new Set(listas)].sort();
  if (atual) {
    if (JSON.stringify(atual.listas) !== JSON.stringify(escolhidas))
      throw new Error("A seleção mudou durante a carga.");
    return estado;
  }
  return {
    ...estado,
    cargas: [
      ...estado.cargas,
      { conexao, workspace, listas: escolhidas, proxima: 0, terminou: false, recebidas: [] },
    ],
  };
}

/** A mesma página pode voltar após perda de resposta; nunca duplica nem avança duas vezes. */
export function receberPagina(
  estado: EstadoDaCarga,
  conexao: string,
  workspace: string,
  pagina: number,
  tarefas: readonly TarefaDaOrigem[],
  ultima: boolean,
): EstadoDaCarga {
  const carga = estado.cargas.find((item) => alvo(item, conexao, workspace));
  if (!carga || !Number.isSafeInteger(pagina) || pagina < 0) throw new Error("Página inválida.");
  if (pagina < carga.proxima) return estado;
  if (carga.terminou || pagina !== carga.proxima) throw new Error("Página fora de ordem.");
  if (
    tarefas.some(
      (tarefa) => !tarefa.id || tarefa.workspace !== workspace || !tarefa.list || !tarefa.space,
    )
  )
    throw new Error("Tarefa inválida.");
  const recebidas = [...carga.recebidas];
  for (const tarefa of tarefas) {
    if (!carga.listas.includes(tarefa.list)) continue;
    const indice = recebidas.findIndex((item) => igual(item, tarefa));
    if (indice < 0) recebidas.push(tarefa);
    else recebidas[indice] = tarefa;
  }
  return {
    ...estado,
    cargas: estado.cargas.map((item) =>
      item === carga ? { ...carga, recebidas, proxima: pagina + 1, terminou: ultima } : item,
    ),
  };
}

/** Só o retrato completo substitui os acessos daquela conexão e daquele espaço de trabalho. */
export function concluirCarga(
  estado: EstadoDaCarga,
  conexao: string,
  workspace: string,
): EstadoDaCarga {
  const carga = estado.cargas.find((item) => alvo(item, conexao, workspace));
  if (!carga?.terminou) throw new Error("A carga ainda não terminou.");
  const tarefas = estado.tarefas.flatMap((item) => {
    if (item.workspace !== workspace) return [item];
    const acessos = item.acessos.filter((acesso) => acesso.conexao !== conexao);
    return acessos.length ? [{ ...item, acessos }] : [];
  });
  for (const tarefa of carga.recebidas) {
    const indice = tarefas.findIndex((item) => igual(item, tarefa));
    const acesso = { conexao, tarefa };
    if (indice < 0) tarefas.push({ workspace, id: tarefa.id, acessos: [acesso] });
    else {
      const existente = tarefas[indice];
      if (!existente) throw new Error("Tarefa indisponível.");
      tarefas[indice] = { ...existente, acessos: [...existente.acessos, acesso] };
    }
  }
  return { tarefas, cargas: estado.cargas.filter((item) => item !== carga) };
}

/** Retirar uma conexão não remove a tarefa que outra ainda autoriza. */
export function retirarConexao(estado: EstadoDaCarga, conexao: string): EstadoDaCarga {
  return {
    cargas: estado.cargas.filter((carga) => carga.conexao !== conexao),
    tarefas: estado.tarefas.flatMap((item) => {
      const acessos = item.acessos.filter((acesso) => acesso.conexao !== conexao);
      return acessos.length ? [{ ...item, acessos }] : [];
    }),
  };
}

/** Tipo desconhecido fica em andamento, sem mudar a situação original da origem. */
export function agruparSituacao(tipo: string): "open" | "in_progress" | "done" {
  if (tipo === "open" || tipo === "not_started") return "open";
  if (tipo === "closed" || tipo === "done") return "done";
  return "in_progress";
}

/** A confirmação distingue a troca de uma tarefa compartilhada de uma saída completa. */
export function trocaDeResponsaveis(
  anteriores: readonly string[],
  posteriores: readonly string[],
  titular: string,
) {
  const antes = new Set(anteriores);
  const depois = new Set(posteriores);
  return {
    saem: [...antes].filter((id) => !depois.has(id)),
    entram: [...depois].filter((id) => !antes.has(id)),
    ficam: [...antes].filter((id) => depois.has(id)),
    titularContinua: depois.has(titular),
  };
}
