/**
 * O que a busca do app procura, na ordem dos grupos. Fica aqui porque só o app conhece todas as
 * áreas: a Busca não importa nenhuma. O Cofre não está na lista.
 */
import { compromissosParaBusca } from "@app/agenda/local";
import { obrasParaBusca } from "@app/biblioteca/local";
import type { FonteDaBusca } from "@app/busca/local";
import { cursosParaBusca } from "@app/estudos/local";
import { lancamentosParaBusca } from "@app/financas/local";
import { habitosParaBusca } from "@app/habitos/local";
import { leitorDasNotasParaBusca, notasParaBusca, type PortaDeNotas } from "@app/notas/local";
import { projetosParaBusca } from "@app/projetos/local";
import type { AreaDeFora } from "@app/sync/area";
import { tarefasParaBusca } from "@app/tarefas/local";

const fonte = (
  modulo: string,
  tipo: string,
  nome: string,
  tela: string,
  listar: FonteDaBusca["listar"],
  parametro = tipo,
): FonteDaBusca => ({ modulo, tipo, nome, destino: { tela, parametro }, listar });

export const fontesDaBusca = (
  pasta: PortaDeNotas,
  notas: AreaDeFora,
  externas?: FonteDaBusca["listar"],
): FonteDaBusca[] => [
  fonte("tarefas", "tarefa", "Tarefas", "/tarefas", (leitura) => {
    const locais = tarefasParaBusca(leitura);
    if (!externas) return locais;
    const outras = externas(leitura);
    if (!outras.length) return locais;
    const ids = new Set(locais.map((item) => item.id));
    return [...locais, ...outras.filter((item) => !ids.has(item.id))];
  }),
  {
    ...fonte("notas", "nota", "Notas", "/notas", notasParaBusca),
    reunir: leitorDasNotasParaBusca(pasta, notas),
  },
  fonte("projetos", "projeto", "Projetos", "/projetos", projetosParaBusca),
  fonte("biblioteca", "obra", "Biblioteca", "/biblioteca", obrasParaBusca),
  fonte("agenda", "compromisso", "Compromissos", "/agenda", compromissosParaBusca),
  fonte("habitos", "habito", "Hábitos", "/habitos", habitosParaBusca),
  fonte("estudos", "curso", "Cursos", "/estudos", cursosParaBusca),
  fonte("financas", "lancamento", "Lançamentos", "/financas", lancamentosParaBusca),
];
