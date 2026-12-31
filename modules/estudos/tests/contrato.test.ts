import { describe, expect, it } from "vitest";
import { estadoDoCurso } from "../contrato.ts";

const aula = {
  id: "01990000-0000-7000-8000-000000000021",
  name: "Aula",
  minutes: 30,
  completed: false,
};
const materia = {
  id: "01990000-0000-7000-8000-000000000020",
  name: "Matéria",
  subject: "Assunto",
  status: "a_comecar",
  icon: "book",
  exam_name: null,
  exam_on: null,
  lessons: [aula],
};
const curso = { name: "Curso sintético", project_id: null, notebook_id: null, subjects: [materia] };

describe("contrato do curso", () => {
  it("aceita o curso e as aulas com duração e situação explícitas", () => {
    expect(estadoDoCurso.safeParse(curso).success).toBe(true);
  });
  it("não aceita identificadores repetidos ou dia civil inválido", () => {
    expect(estadoDoCurso.safeParse({ ...curso, subjects: [materia, materia] }).success).toBe(false);
    expect(
      estadoDoCurso.safeParse({ ...curso, subjects: [{ ...materia, exam_on: "2026-02-30" }] })
        .success,
    ).toBe(false);
    expect(
      estadoDoCurso.safeParse({ ...curso, subjects: [{ ...materia, lessons: [aula, aula] }] })
        .success,
    ).toBe(false);
  });
  it("recusa duração inválida e campos desconhecidos", () => {
    expect(
      estadoDoCurso.safeParse({
        ...curso,
        subjects: [{ ...materia, lessons: [{ ...aula, minutes: 0 }] }],
      }).success,
    ).toBe(false);
    expect(estadoDoCurso.safeParse({ ...curso, outros: "texto" }).success).toBe(false);
  });
});
