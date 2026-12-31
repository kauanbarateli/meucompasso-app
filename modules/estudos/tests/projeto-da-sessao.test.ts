import { describe, expect, it } from "vitest";
import { projetoDaSessaoPlanejada } from "../dominio.ts";

describe("projeto da tarefa de estudo", () => {
  const planos = [
    { course_id: "curso-a", sessions: [{ id: "sessao-a" }] },
    { course_id: "curso-b", sessions: [{ id: "sessao-b" }] },
  ];
  const cursos = [
    { id: "curso-a", project_id: "projeto-a" },
    { id: "curso-b", project_id: null },
  ];
  it("usa o projeto do curso da sessão e não inventa um para curso ou sessão sem vínculo", () => {
    expect(projetoDaSessaoPlanejada("sessao-a", planos, cursos)).toBe("projeto-a");
    expect(projetoDaSessaoPlanejada("sessao-b", planos, cursos)).toBeNull();
    expect(projetoDaSessaoPlanejada("outra", planos, cursos)).toBeNull();
  });
});
