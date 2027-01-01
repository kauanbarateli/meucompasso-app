/** O plano lido da cópia do Mac sem rede. Só dados sintéticos. */
import { fuso, instante } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { sessoesParaTarefasNaCopia } from "@app/estudos/local";
import type { Visao } from "@app/sync/motor";
import { describe, expect, it } from "vitest";
import { ligarPlanosAoMotor } from "../pacote/planos-do-motor.ts";

const PLANO = "01990000-0000-7000-8000-000000000001";
const SESSAO = "01990000-0000-7000-8000-000000000002";
const AULA = "01990000-0000-7000-8000-000000000003";
const state = JSON.stringify({
  course_id: "01990000-0000-7000-8000-000000000004",
  subject_id: "01990000-0000-7000-8000-000000000005",
  exam_on: "2026-03-30",
  minutes_per_day: 60,
  weekdays: [1, 2, 3, 4, 5],
  from: 480,
  to: 1320,
  removed: [],
  sessions: [
    {
      id: SESSAO,
      date: "2026-03-17",
      start: 480,
      minutes: 30,
      kind: "aula",
      lesson_id: AULA,
      part: 1,
      parts: 1,
      fixed: true,
    },
  ],
});
const registro = (type: string, entity_id: string, fields: Record<string, unknown>) => ({
  type,
  entity_id,
  version: 3,
  fields,
});
const visao = {
  pendencias: [],
  registros: [
    registro("plano_de_estudos", PLANO, { state, deleted: false }),
    // A pessoa moveu a sessão na agenda para as 15h.
    registro("evento", SESSAO, {
      title: "Aula sintética",
      category: "study",
      quando: JSON.stringify({
        schedule: {
          date: "2026-03-18",
          time: "15:00",
          time_zone: "America/Sao_Paulo",
          duration_minutes: 30,
        },
        recurrence: null,
      }),
    }),
  ],
} as unknown as Visao;

const porta = ligarPlanosAoMotor(
  {
    conta: "a",
    consultar: async () => {
      throw new Error("Sem rede.");
    },
  } as unknown as PortaDeDados,
  {
    visao: async () => visao,
    temLeituraConferida: async () => true,
    fuso: () => fuso("America/Sao_Paulo"),
  },
  () => true,
  () => true,
);

describe("sem internet", () => {
  it("lista os planos da cópia", async () => {
    expect(await porta.consultar("planos")).toMatchObject({ items: [{ id: PLANO, version: 3 }] });
  });

  it("mostra a sessão no horário em que está na agenda", async () => {
    expect(await porta.consultar("planoDeEstudos", { id: PLANO })).toMatchObject({
      version: 3,
      sessions: [{ id: SESSAO, date: "2026-03-18", start: 900, minutes: 30, fixed: true }],
    });
  });

  it("o que não é leitura do plano segue para o serviço", async () => {
    await expect(porta.consultar("previaDoPlano", { pedido: "{}" })).rejects.toThrow("Sem rede.");
    await expect(porta.consultar("planos", undefined, { somenteServico: true })).rejects.toThrow();
  });
});

it("lê as sessões registradas pela cópia quando está sem internet", async () => {
  const estadoDaSessao = JSON.stringify({
    course_id: "01990000-0000-7000-8000-000000000004",
    subject_id: "01990000-0000-7000-8000-000000000005",
    lesson_id: AULA,
    plan_id: PLANO,
    planned_id: SESSAO,
    day: "2026-03-17",
    status: "concluida",
    accumulated_ms: 0,
    started_at: null,
    minutes: 30,
    note: "Sintética",
  });
  const copia = {
    ...visao,
    registros: [
      ...visao.registros,
      registro("sessao_de_estudo", "01990000-0000-7000-8000-000000000006", {
        state: estadoDaSessao,
      }),
    ],
  } as unknown as Visao;
  const dados = ligarPlanosAoMotor(
    {
      conta: "a",
      consultar: async () => {
        throw new Error("sem rede");
      },
      enviar: async () => {
        throw new Error("sem rede");
      },
    } as unknown as PortaDeDados,
    {
      visao: async () => copia,
      temLeituraConferida: async () => true,
      fuso: () => fuso("America/Sao_Paulo"),
    },
    () => true,
    () => true,
  );
  expect(await dados.consultar("sessoesDeEstudo")).toEqual({
    items: [{ id: "01990000-0000-7000-8000-000000000006", version: 3, state: estadoDaSessao }],
  });
});

it("projeta a sessão de hoje na cópia com a mesma origem e sem incluir as futuras", () => {
  const agora = instante("2026-03-18T13:00:00Z");
  const curso = "01990000-0000-7000-8000-000000000004";
  const materia = "01990000-0000-7000-8000-000000000005";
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
        lessons: [{ id: AULA, name: "Aula sintética", minutes: 30, completed: false }],
      },
    ],
  });
  const copia = {
    ...visao,
    registros: [
      ...visao.registros,
      registro("curso", curso, { state: cursoState, deleted: false }),
    ],
  } as unknown as Visao;
  const tarefas = sessoesParaTarefasNaCopia(copia, agora, fuso("America/Sao_Paulo"));
  expect(tarefas).toMatchObject([
    {
      id: SESSAO,
      title: "Aula sintética",
      status: "open",
      due_on: "2026-03-18",
      due_time: "15:00",
      source: { id: "estudos", name: "Estudos" },
    },
  ]);
  expect(
    sessoesParaTarefasNaCopia(copia, instante("2026-03-17T13:00:00Z"), fuso("America/Sao_Paulo")),
  ).toEqual([]);
  expect(
    sessoesParaTarefasNaCopia(copia, instante("2026-03-19T13:00:00Z"), fuso("America/Sao_Paulo")),
  ).toMatchObject([{ id: SESSAO, due_on: "2026-03-18", status: "open" }]);
});
