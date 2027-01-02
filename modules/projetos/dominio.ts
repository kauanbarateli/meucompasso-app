/** Regras puras de Projetos; recebem todas as informações por parâmetro. */
import type { ComandoDeTeclado } from "@app/base/comandos";
import type { Situacao } from "@app/tarefas/dominio";

export const DIAS_PARA_DESFAZER_EXCLUSAO = 30;

export interface Progresso {
  /** Ausente para a base anterior de tarefas; aulas quando há um curso ligado. */
  base?: "aulas" | undefined;
  concluidas: number;
  /** As tarefas que contam: todas, menos as canceladas. */
  contam: number;
  canceladas: number;
  /** Sem tarefa que conte não há porcentagem. */
  porcentagem: number | null;
}

/**
 * A única conta de progresso, usada no Painel, na lista e na página. Recebe a situação das tarefas
 * ligadas e visíveis; a excluída não chega aqui. Arredonda para baixo: 100% só com tudo concluído.
 */
export function progresso(situacoes: Iterable<Situacao>): Progresso {
  let concluidas = 0;
  let contam = 0;
  let canceladas = 0;
  for (const situacao of situacoes) {
    if (situacao === "cancelled") {
      canceladas++;
      continue;
    }
    contam++;
    if (situacao === "done") concluidas++;
  }
  const porcentagem = contam ? Math.floor((concluidas * 100) / contam) : null;
  return { concluidas, contam, canceladas, porcentagem };
}

/** Quando há curso, até uma lista vazia de aulas substitui a base de tarefas. */
export function progressoDoProjeto(
  tarefas: Iterable<Situacao>,
  aulas: Iterable<Situacao> | null,
): Progresso {
  return aulas === null ? progresso(tarefas) : { ...progresso(aulas), base: "aulas" };
}

export const fraseDoProgresso = ({ concluidas, contam, base }: Progresso) => {
  if (base === "aulas")
    return contam ? `${concluidas} de ${contam} ${contam === 1 ? "aula" : "aulas"}` : "Sem aulas";
  return contam
    ? `${concluidas} de ${contam} ${contam === 1 ? "tarefa" : "tarefas"}`
    : "Sem etapas";
};

export const fraseDasCanceladas = ({ canceladas }: Progresso) =>
  canceladas === 0
    ? null
    : canceladas === 1
      ? "1 tarefa cancelada fica fora da conta."
      : `${canceladas} tarefas canceladas ficam fora da conta.`;

export interface TarefaAberta {
  status: Situacao;
  due_on: string | null;
  due_time: string | null;
}

export const emAberto = ({ status }: { status: Situacao }) =>
  status !== "done" && status !== "cancelled";

/** Ordem das entregas: dia, hora (sem hora vem por último no dia) e título. */
export function porEntrega(
  a: TarefaAberta & { title: string },
  b: TarefaAberta & { title: string },
): number {
  return (
    (a.due_on ?? "9999-12-31").localeCompare(b.due_on ?? "9999-12-31") ||
    (a.due_time ?? "99:99").localeCompare(b.due_time ?? "99:99") ||
    a.title.localeCompare(b.title, "pt-BR")
  );
}

/** As cores saem do identificador, para o mesmo projeto ter sempre o mesmo par. */
export const PARES_DE_COR = 4;
export function corDoProjeto(id: string): number {
  let soma = 0;
  for (const letra of id.replaceAll("-", "")) soma = (soma * 31 + letra.charCodeAt(0)) % 9973;
  return soma % PARES_DE_COR;
}

export const LIMITE_DE_FOLHAS = 3;

/** A prévia usa as próximas tarefas abertas sem mudar a lista nem o cálculo do progresso. */
export function selecionarFolhas<T extends TarefaAberta & { title: string }>(
  tarefas: readonly T[],
) {
  return tarefas.filter(emAberto).sort(porEntrega).slice(0, LIMITE_DE_FOLHAS);
}

/** Os comandos pelo teclado desta área. */
export const COMANDOS_DOS_PROJETOS: readonly ComandoDeTeclado[] = [
  {
    id: "projetos.novo",
    modulo: "projetos",
    nome: "Novo projeto",
    icone: "pastas",
    atalho: "Alt+Shift+KeyP",
    tela: "/projetos",
  },
];

/*
 * As regras que o serviço e o app sem conta cumprem igual.
 */

/** O projeto que ainda recebe tarefa ou registro: existe, não foi excluído e não está arquivado. */
export const aceitaVinculo = (
  projeto: { archived: boolean; deleted_at: Date | string | null } | undefined,
) => Boolean(projeto && !projeto.deleted_at && !projeto.archived);

export const RECUSAS_DE_VINCULO = {
  projeto: { code: "projeto_indisponivel", message: "Este projeto não está disponível." },
  // De outra conta, inexistente ou excluído: a mesma resposta.
  registro: { code: "registro_indisponivel", message: "Este registro não está disponível." },
  repetido: { code: "ja_vinculado", message: "Este registro já está no projeto." },
} as const;

/** Por que um tipo não entra no registro dos vinculáveis, ou nulo se entra. */
export function recusaDoTipoVinculavel(
  modulo: string,
  tipo: string,
  repetido: boolean,
): string | null {
  if (modulo === "cofre") return "O Cofre nunca é vinculável.";
  if (!/^[a-z][a-z_]{0,39}$/.test(tipo) || tipo.startsWith("cofre"))
    return `Tipo vinculável recusado: ${tipo}.`;
  return repetido ? `Tipo vinculável repetido: ${tipo}.` : null;
}

/** O projeto recém-criado, antes de a pessoa mexer nele. */
export const projetoNovo = ({
  name,
  description,
  cover_scene,
}: {
  name: string;
  description?: string | undefined;
  cover_scene?: string | null | undefined;
}) => ({
  name,
  description: description ?? "",
  archived: false,
  cover_id: null,
  cover_scene: cover_scene ?? null,
  pending_cover_id: null,
});
