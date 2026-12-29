/** Todos os dados fictícios das imagens da página pública. Nada aqui é de ninguém. */
import { type DiaCivil, type Instante, instante, somarDias } from "@app/base/tempo";

/** Dia relativo a hoje, título e se já está feita. A ordem é a do bloco. */
const TAREFAS = [
  [-1, "Pagar o condomínio", false],
  [0, "Enviar a proposta para a Ana", false],
  [0, "Confirmar a consulta do dentista", true],
  [0, "Buscar o terno na lavanderia", false],
  [0, "Comprar ração para a Nina", true],
  [0, "Ligar para a escola sobre a reunião", false],
] as const;

/** A que aparece sendo anotada na janela. */
export const tituloAnotado = "Marcar a revisão do carro";

/** As tarefas que os textos alternativos citam. */
export const [[, tituloAtrasado], [, tituloVizinho], [, tituloReaberto]] = TAREFAS;

export const resumo = {
  total: TAREFAS.length,
  feitas: TAREFAS.filter(([, , feita]) => feita).length,
  atrasadas: TAREFAS.filter(([dia]) => dia < 0).length,
};

/** As linhas como a casca em memória as guarda. */
export function linhasDeDemonstracao(hoje: DiaCivil) {
  const concluidaEm: Instante = instante(`${hoje}T11:00:00.000Z`);
  return TAREFAS.map(([dia, title, feita], indice) => ({
    // Em ordem de criação, como os identificadores do produto, para a lista não trocar.
    id: `01900000-0000-7000-8000-${String(indice + 1).padStart(12, "0")}`,
    version: 1,
    title,
    description: "",
    due_on: somarDias(hoje, dia),
    status: feita ? "done" : "open",
    completed_at: feita ? concluidaEm : null,
  }));
}
