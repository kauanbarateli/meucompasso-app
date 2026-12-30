/** Os textos de data e de prazo da tela. O dia civil é lido em UTC para não mudar de dia. */
const formato = (opcoes: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", ...opcoes });
const CURTO = formato({ day: "2-digit", month: "2-digit" });
const EXTENSO = formato({ day: "numeric", month: "long" });
const comoData = (dia: string) => new Date(`${dia}T00:00:00Z`);

export const diaPorExtenso = (dia: string) => EXTENSO.format(comoData(dia));

export function prazoDaTarefa(
  tarefa: { due_on: string | null; due_time: string | null; status: string },
  hoje: string,
): { texto: string; atrasada: boolean } {
  if (!tarefa.due_on) return { texto: "Sem prazo", atrasada: false };
  const atrasada =
    tarefa.due_on < hoje && tarefa.status !== "done" && tarefa.status !== "cancelled";
  const dia = tarefa.due_on === hoje ? "Hoje" : CURTO.format(comoData(tarefa.due_on));
  const hora = tarefa.due_time ? ` · ${tarefa.due_time}` : "";
  return { texto: `${atrasada ? "Atrasada · " : ""}${dia}${hora}`, atrasada };
}

export const contagemDeProjetos = (total: number) =>
  total === 1 ? "1 projeto" : `${total} projetos`;

export const tarefasSemProjeto = (total: number) =>
  total === 0
    ? "Nenhuma tarefa está ligada a este projeto."
    : total === 1
      ? "1 tarefa fica sem projeto e continua em Tarefas."
      : `${total} tarefas ficam sem projeto e continuam em Tarefas.`;
