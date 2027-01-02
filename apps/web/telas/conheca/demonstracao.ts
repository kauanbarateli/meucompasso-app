/** Tarefas e hábitos fictícios da página pública. */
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

export const tituloAtrasado = TAREFAS[0][1];

// Mesmo dia do cenário "panorama=completo" da casca em memória, que já oferece
// as pastas, os valores e a leitura fictícios. As marcas começam numa segunda.
export const agora = "2026-03-18T15:00:00Z";
const habitos = [
  ["Caminhar", "steps", 3, [2, 4, 6, 9, 11, 13, 16, 18]],
  ["Ler por 20 min", "book", 5, [2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18]],
  ["Estudar", "graduation", 3, [3, 10, 11, 12, 17]],
  ["Cuidar das plantas", "sprout", 2, [4, 6, 13, 16]],
] as const;

export function rotinaDeDemonstracao() {
  const inicio = "2026-03-02";
  return habitos.map(([nome, icone, vezes, dias], indice) => ({
    id: `01900000-0000-7000-8000-00000000010${indice}`,
    version: 1,
    nome,
    icone,
    inicio,
    metas: [{ desde: inicio, vezes }],
    paradas: [],
    marcas: dias.map((dia) => `2026-03-${String(dia).padStart(2, "0")}`),
  }));
}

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
    due_time: null,
    status: feita ? "done" : "open",
    completed_at: feita ? concluidaEm : null,
  }));
}
