import { contaNoServidor } from "@app/conta/servidor";
import { notasNoServidor } from "@app/notas/servidor";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { aulasPorProjeto, estudosNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  const modulos: ModuloNoServidor[] = [contaNoServidor, notasNoServidor, estudosNoServidor];
  modulos.push(criarProjetosNoServidor({ modulos: () => modulos, lerAulas: aulasPorProjeto }));
  ambiente = await abrirAmbiente({ modulos, conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

it("repetir a mesma sessão não soma duas vezes; desfazer devolve o tempo e não alcança outra conta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const curso = ambiente.novoId();
  const materia = ambiente.novoId();
  const cursoState = JSON.stringify({
    name: "Curso",
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Matéria",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: [],
      },
    ],
  });
  expect(
    (
      await a.comando("aceitarCurso", {
        entity_id: curso,
        changes: { state: { next: cursoState }, notebook_name: { next: null } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const sessao = ambiente.novoId();
  const state = JSON.stringify({
    course_id: curso,
    subject_id: materia,
    lesson_id: null,
    plan_id: null,
    planned_id: null,
    day: "2026-12-22",
    status: "concluida",
    accumulated_ms: 0,
    started_at: null,
    minutes: 30,
    note: "Registro sintético",
  });
  const operacao = a.envelope("registrarSessaoEstudo", {
    entity_id: sessao,
    changes: { state: { next: state } },
  });
  expect((await a.enviar(operacao)).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(operacao)).corpo.receipt.result).toBe("applied");
  expect((await a.consulta("sessoesDeEstudo")).corpo.data.items).toHaveLength(1);
  expect((await b.consulta("sessoesDeEstudo")).corpo.data.items).toHaveLength(0);
  const desfeita = JSON.stringify({ ...JSON.parse(state), status: "desfeita" });
  expect(
    (
      await b.comando("desfazerSessaoEstudo", {
        entity_id: sessao,
        observed_version: 1,
        changes: { state: { seen: state, next: desfeita } },
      })
    ).corpo.receipt.result,
  ).toBe("rejected");
  expect(
    (
      await a.comando("desfazerSessaoEstudo", {
        entity_id: sessao,
        observed_version: 1,
        changes: { state: { seen: state, next: desfeita } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect((await a.consulta("sessoesDeEstudo")).corpo.data.items[0].state).toBe(desfeita);
});
