/** O app do Mac lê a tarefa como o contrato da web a manda: situações e campos. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { filtroDeTarefas, respostaTarefasDeHoje } from "@app/tarefas/contrato";
import { describe, expect, it } from "vitest";

const ler = (caminho: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${caminho}`, import.meta.url)), "utf8");
const respostas = ler("apps/mac/Packages/DadosLocais/Sources/RespostaDoContrato.swift");
const recebimento = ler("apps/mac/Packages/DadosLocais/Sources/RecebimentoDaCopia.swift");
const ponte = ler("apps/mac/Packages/ShellKit/Sources/Ponte.swift");
const exemplos = JSON.parse(ler("contracts/ponte-mac/v1/respostas-do-servico.json")) as {
  consulta?: string;
  pagina: { dados?: unknown };
}[];

const daWeb = respostaTarefasDeHoje.shape.tarefas.element;
const SITUACOES = [...daWeb.shape.status.options].sort();
/** Da primeira declaração da tarefa até a primeira dos compromissos. */
const tarefaNoSwift = respostas.slice(
  respostas.indexOf("static let camposDaTarefa"),
  respostas.indexOf("static let baseDoHorario"),
);
const listados = (texto: string) => [...texto.matchAll(/"([a-z_]+)"/g)].map(([, nome]) => nome);

/** A lista e o detalhe não dizem se está atrasada, e o detalhe omite a conclusão que não houve. */
const daLista = daWeb.omit({ atrasada: true }).partial({ completed_at: true }).strict();
const lidas = (consulta: string) =>
  exemplos.flatMap((caso) => (caso.consulta === consulta && caso.pagina.dados) || []);
/** Só a lista leva a posição, que é a ordem pessoal no Quadro: o restante é a tarefa de sempre. */
const semPosicao = ({ position, ...tarefa }: Record<string, unknown>) => {
  if (position !== undefined && position !== null) expect(position).toMatch(/^[0-9a-f]{32}$/);
  return tarefa;
};

describe("tarefa no app do Mac", () => {
  it("o Swift aceita exatamente as situações do contrato da web", () => {
    // O formato da ponte aponta para a mesma lista que a cópia usa: não há uma segunda.
    expect(tarefaNoSwift).toContain('"status": .um(TarefaEmCopia.situacoesConhecidas)');
    const aceitas = /static let situacoesConhecidas = \[([^\]]*)\]/.exec(recebimento)?.[1] ?? "";

    expect(listados(aceitas).sort()).toEqual(SITUACOES);
  });

  it("o Swift conhece todo campo da tarefa do contrato", () => {
    const faltam = Object.keys(daWeb.shape).filter(
      (campo) => !tarefaNoSwift.includes(`"${campo}":`),
    );

    expect(faltam).toEqual([]);
  });

  it("o filtro que sai do Mac é o do contrato", () => {
    const doMac = /"listaDeTarefas": \["status": "([a-z_|]+)"\]/.exec(ponte)?.[1]?.split("|");

    expect(doMac).toEqual(filtroDeTarefas.shape.status.unwrap().options);
  });

  it("os exemplos da ponte são tarefas do contrato e cobrem as situações e a hora", () => {
    const naLista = (lidas("listaDeTarefas") as { tarefas: Record<string, unknown>[] }[]).flatMap(
      ({ tarefas }) => tarefas,
    );
    expect(naLista.some(({ position }) => position)).toBe(true);
    const soltas = [...naLista.map(semPosicao), ...lidas("detalheDaTarefa")].map((tarefa) =>
      daLista.parse(tarefa),
    );
    const doDia = lidas("tarefasDeHoje").flatMap(
      (dados) => respostaTarefasDeHoje.parse(dados).tarefas,
    );
    const todas = [...soltas, ...doDia];

    expect([...new Set(todas.map(({ status }) => status))].sort()).toEqual(SITUACOES);
    expect(todas.some(({ due_time }) => due_time)).toBe(true);
    for (const dados of lidas("tarefasDeHoje")) {
      expect(respostaTarefasDeHoje.parse(dados)).toEqual(dados);
    }
  });
});
