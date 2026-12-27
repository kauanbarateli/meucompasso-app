/** O plano lido da cópia do Mac sem rede. Só dados sintéticos. */
import { fuso } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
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
