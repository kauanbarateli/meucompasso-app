import type { Visao } from "@app/sync/motor";
import { expect, it } from "vitest";
import {
  aulasPorProjetoNaCopia,
  cadernoDeCursoPorSair,
  comCadernosDeCursosPendentes,
  cursosNaCopia,
  preferenciaInicialDeEstudos,
  preferenciaNaCopia,
} from "../local.ts";

it("mostra cursos e matérias da cópia e não mostra curso excluído", () => {
  const state = JSON.stringify({
    name: "Curso",
    project_id: null,
    notebook_id: null,
    subjects: [],
  });
  const registros = [
    { type: "curso", entity_id: "curso-a", version: 2, fields: { state, deleted: false } },
    { type: "curso", entity_id: "curso-b", version: 3, fields: { state, deleted: true } },
    { type: "tarefa", entity_id: "tarefa", version: 1, fields: {} },
  ];
  expect(cursosNaCopia({ registros, pendencias: [] } as unknown as Visao)).toEqual([
    { id: "curso-a", version: 2, state, deleted: false },
  ]);
});

it("sem escolha gravada a preferência é a inicial da conta", () => {
  const visao = (registros: unknown[]) => ({ registros, pendencias: [] }) as unknown as Visao;
  expect(preferenciaNaCopia(visao([]))).toEqual({ version: 1, selected: null });
  expect(preferenciaNaCopia(visao([preferenciaInicialDeEstudos]))).toEqual({
    version: 1,
    selected: null,
  });
  expect(
    preferenciaNaCopia(
      visao([{ ...preferenciaInicialDeEstudos, version: 3, fields: { selected: "curso-a" } }]),
    ),
  ).toEqual({ version: 3, selected: "curso-a" });
});

it("fornece ao projeto a soma das aulas que estão na cópia", () => {
  const state = JSON.stringify({
    name: "Curso",
    project_id: "01990000-0000-7000-8000-000000000011",
    notebook_id: null,
    subjects: [
      {
        id: "01990000-0000-7000-8000-000000000012",
        name: "Matéria",
        subject: "",
        status: "em_andamento",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: [
          {
            id: "01990000-0000-7000-8000-000000000013",
            name: "Aula",
            minutes: 30,
            completed: true,
          },
        ],
      },
    ],
  });
  const visao = {
    registros: [
      { type: "curso", entity_id: "curso-a", version: 1, fields: { state, deleted: false } },
    ],
    pendencias: [],
  } as unknown as Visao;
  expect(aulasPorProjetoNaCopia(visao).get("01990000-0000-7000-8000-000000000011")).toEqual([
    "done",
  ]);
});

it("mostra o caderno criado junto do curso enquanto espera o serviço", () => {
  const state = JSON.stringify({
    name: "Curso",
    project_id: null,
    notebook_id: "01990000-0000-7000-8000-000000000014",
    subjects: [],
  });
  const visao = {
    registros: [],
    pendencias: [
      {
        command: "aceitarCurso",
        estado: "conferir",
        operationId: "op",
        criadaEm: "2026-12-27T00:00:00Z",
        changes: { state: { next: state }, notebook_name: { next: "Caderno" } },
      },
    ],
  } as unknown as Visao;
  expect(comCadernosDeCursosPendentes(visao).registros).toMatchObject([
    {
      type: "caderno",
      entity_id: "01990000-0000-7000-8000-000000000014",
      fields: { name: "Caderno" },
    },
  ]);
  expect(visao.registros).toHaveLength(0);
  expect(cadernoDeCursoPorSair(visao, "01990000-0000-7000-8000-000000000014")).toBe(true);
  const primeira = visao.pendencias[0];
  if (!primeira) throw new Error("A criação deveria estar na fila.");
  primeira.estado = "recebido";
  expect(cadernoDeCursoPorSair(visao, "01990000-0000-7000-8000-000000000014")).toBe(false);
  expect(comCadernosDeCursosPendentes(visao).registros).toHaveLength(1);
});
