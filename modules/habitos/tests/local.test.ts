/** A leitura dos hábitos sobre a cópia do Mac e o aviso do dia mudado em outro lugar. */

import { identificador } from "@app/base/identificadores";
import { diaCivil, fuso, instante } from "@app/base/tempo";
import type { Visao } from "@app/sync/motor";
import { describe, expect, test } from "vitest";
import { mudadosEmOutroLugar } from "../dominio.ts";
import {
  detalheDoHabito,
  leituraDosHabitosDoMotor,
  marcasNaFila,
  motivoDaMarcaPresa,
  rotinaDeHabitos,
} from "../local.ts";

const ID = "01990000-0000-7000-8000-000000000001";
const agora = instante("2026-03-16T14:00:00.000Z");
const zona = fuso("America/Sao_Paulo");

type Pendencia = Visao["pendencias"][number];

function pendencia(
  operationId: string,
  dia: string,
  marcado: boolean,
  outras: Partial<Pendencia> = {},
): Pendencia {
  const campo = `day_${dia.replaceAll("-", "_")}`;
  return {
    operationId,
    entityId: ID,
    command: marcado ? "marcarDia" : "desmarcarDia",
    estado: "pendente",
    criadaEm: agora,
    changes: { [campo]: { seen: !marcado, next: marcado } },
    recibo: null,
    recusa: null,
    atual: null,
    ...outras,
  };
}

function visao(campos: Record<string, boolean | number>, pendencias: Pendencia[] = []): Visao {
  return {
    registros: [
      {
        type: "habito",
        entity_id: ID,
        version: 2,
        fields: {
          name: "Ler",
          icon: "book",
          started_on: "2026-03-02",
          goal_2026_03_02: 3,
          pause_2026_03_09: "2026-03-10",
          ...campos,
        },
        epoca: null,
        apos: null,
        situacao: "em_dia",
      },
    ],
    pendencias,
  };
}

const recusaDoDia = (current?: string) =>
  ({
    estado: "conflito",
    recibo: {
      result: "conflict",
      version: null,
      message: "Este hábito mudou em outro lugar.",
      conflicts: [{ field: "day_2026_03_17", ...(current !== undefined && { current }) }],
    } as unknown as Pendencia["recibo"],
  }) satisfies Partial<Pendencia>;

describe("hábitos na cópia", () => {
  test("monta a rotina e o detalhe com o dia da conta", async () => {
    const leitura = leituraDosHabitosDoMotor(
      visao({ day_2026_03_16: true, day_2026_03_13: false }),
    );
    expect(await rotinaDeHabitos(leitura, { agora, fuso: zona })).toMatchObject({
      hoje: "2026-03-16",
      habitos: [
        {
          nome: "Ler",
          icone: "book",
          metas: [{ desde: "2026-03-02", vezes: 3 }],
          paradas: [{ motivo: "pausa", de: "2026-03-09", ate: "2026-03-10" }],
          marcas: ["2026-03-16"],
        },
      ],
    });
    expect(
      await detalheDoHabito(leitura, { id: identificador(ID) }, { agora, fuso: zona }),
    ).toMatchObject({ weekly_target: 3, paused: false, archived: false });
  });

  test("os dias escolhidos vêm com a meta da mesma data", async () => {
    const leitura = leituraDosHabitosDoMotor(
      visao({ goal_2026_03_16: 2, weekdays_2026_03_16: 10 }),
    );
    expect(await rotinaDeHabitos(leitura, { agora, fuso: zona })).toMatchObject({
      habitos: [
        {
          metas: [
            { desde: "2026-03-02", vezes: 3 },
            { desde: "2026-03-16", vezes: 2, escolhidos: 10 },
          ],
        },
      ],
    });
    expect(
      await detalheDoHabito(leitura, { id: identificador(ID) }, { agora, fuso: zona }),
    ).toMatchObject({ weekly_target: 2, week_days: 10 });
  });

  test("a marca parada não aparece no dia, e a que espera envio aparece", async () => {
    const presa = pendencia("a", "2026-03-17", true, recusaDoDia());
    const pendente = pendencia("b", "2026-03-16", true);
    const lida = visao({ day_2026_03_17: true, day_2026_03_16: true }, [presa, pendente]);
    const [habito] = await leituraDosHabitosDoMotor(lida).listar();
    expect(habito?.marcas).toEqual(["2026-03-16"]);
    expect(marcasNaFila(lida).map(({ presa }) => presa)).toEqual([true, false]);
  });

  test("diz por que a marca parou", () => {
    const motivo = (current?: string) =>
      motivoDaMarcaPresa(
        visao({}, [pendencia("a", "2026-03-17", true, recusaDoDia(current))]),
        "a",
        diaCivil("2026-03-16"),
      );
    expect(motivo()).toBe("Este dia ainda não chegou na sua conta.");
    expect(motivo("paused")).toBe("Este dia está pausado e não recebe marca.");
  });
});

describe("dia mudado em outro lugar", () => {
  const confirmado = { id: ID, dia: diaCivil("2026-03-16"), marcado: true, versao: 3 };

  test("avisa só quando a leitura passou da versão confirmada e o dia difere", () => {
    const lido = (version: number, marcas: string[]) =>
      mudadosEmOutroLugar(
        [confirmado],
        [{ id: identificador(ID), version, marcas: marcas.map(diaCivil) }],
      );
    expect(lido(2, [])).toEqual([]);
    expect(lido(3, [])).toEqual([]);
    expect(lido(4, ["2026-03-16"])).toEqual([]);
    expect(lido(4, [])).toEqual([confirmado]);
  });
});
