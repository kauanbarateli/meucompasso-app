/** O dia do hábito é a união da marca à mão com a do estudo, uma vez (D20). */
import type { Id } from "@app/base/identificadores";
import { diaCivil, fuso } from "@app/base/tempo";
import { expect, it } from "vitest";
import { montarRotina } from "../dominio.ts";
import { leituraDosHabitosDoMotor } from "../local.ts";

const rotina = (marcas: string[], estudo: string[], regiao = fuso("America/Sao_Paulo")) =>
  montarRotina({
    hoje: diaCivil("2026-03-19"),
    fuso: regiao,
    habitos: [
      {
        id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31" as Id,
        version: 1,
        nome: "Estudar",
        icone: "book",
        inicio: diaCivil("2026-03-09"),
        metas: [{ desde: diaCivil("2026-03-09"), vezes: 3 }],
        paradas: [],
        marcas: marcas.map(diaCivil),
        estudo: estudo.map(diaCivil),
      },
    ],
  });
const dia = (lida: ReturnType<typeof rotina>, data: string) =>
  lida.habitos[0]?.dias.find((item) => item.dia === diaCivil(data));

it.each([
  ["só à mão", ["2026-03-17"], [], "manual"],
  ["só pelo estudo", [], ["2026-03-17"], "estudo"],
  ["pelos dois, contado uma vez", ["2026-03-17"], ["2026-03-17", "2026-03-17"], "ambos"],
] as const)("dia marcado %s", (_nome, marcas, estudo, origem) => {
  const lida = rotina([...marcas], [...estudo]);
  expect(dia(lida, "2026-03-17")).toMatchObject({ situacao: "marcado", origem });
  expect(lida.habitos[0]?.feitas).toBe(1);
  expect(lida.mes.registros).toBe(1);
});

it("trocar o fuso da conta não muda o dia em que o estudo contou", () => {
  const lida = rotina([], ["2026-03-18"], fuso("Europe/Lisbon"));
  expect(dia(lida, "2026-03-18")).toMatchObject({ situacao: "marcado", origem: "estudo" });
  expect(dia(lida, "2026-03-17")).toMatchObject({ situacao: "livre" });
});

it("a cópia do Mac separa o dia à mão do dia do estudo", async () => {
  const leitura = leituraDosHabitosDoMotor({
    registros: [
      {
        type: "habito",
        entity_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31",
        version: 3,
        fields: {
          name: "Estudar",
          icon: "book",
          started_on: "2026-03-09",
          day_2026_03_16: true,
          study_2026_03_17: true,
        },
      },
    ],
    pendencias: [],
  } as unknown as Parameters<typeof leituraDosHabitosDoMotor>[0]);
  expect((await leitura.listar())[0]).toMatchObject({
    marcas: ["2026-03-16"],
    estudo: ["2026-03-17"],
  });
});
