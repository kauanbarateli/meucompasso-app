/** O dia do hábito é o do fuso da conta, e trocar de fuso não mexe no que já foi marcado. */
import type { Id } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { montarRotina } from "../dominio.ts";

const SAO_PAULO = fuso("America/Sao_Paulo");
const LISBOA = fuso("Europe/Lisbon");
/** Quarta, 23h30 em São Paulo; quinta, 2h30 em Lisboa. */
const AGORA = instante("2026-03-19T02:30:00Z");

const rotinaEm = (regiao: typeof SAO_PAULO, marcas: string[], agora = AGORA) =>
  montarRotina({
    hoje: diaCivilDe(agora, regiao),
    fuso: regiao,
    habitos: [
      {
        id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31" as Id,
        version: 1,
        nome: "Caminhar",
        icone: "steps",
        inicio: diaCivil("2026-03-09"),
        metas: [{ desde: diaCivil("2026-03-09"), vezes: 3 }],
        paradas: [],
        marcas: marcas.map(diaCivil),
      },
    ],
  });

const situacoes = (rotina: ReturnType<typeof rotinaEm>) =>
  Object.fromEntries(rotina.habitos[0]?.dias.map(({ dia, situacao }) => [dia, situacao]) ?? []);

describe("trocar de fuso às 23h30", () => {
  it("para o leste, o hoje de antes vira ontem marcado, e o dia novo começa livre", () => {
    const rotina = rotinaEm(LISBOA, ["2026-03-18"]);

    expect(situacoes(rotina)).toMatchObject({ "2026-03-18": "marcado", "2026-03-19": "livre" });
    expect(rotina.marcadosHoje).toBe(0);
    expect(rotina.mes.registros).toBe(1);
  });

  it("e de volta, o hoje continua marcado uma vez", () => {
    const rotina = rotinaEm(SAO_PAULO, ["2026-03-18"]);

    expect(rotina.marcadosHoje).toBe(1);
    expect(rotina.habitos[0]?.feitas).toBe(1);
    expect(rotina.mes.registros).toBe(1);
  });

  it("para o oeste, a marca do dia que ainda não chegou fica na data em que foi feita", () => {
    const rotina = rotinaEm(SAO_PAULO, ["2026-03-19"]);

    expect(situacoes(rotina)).toMatchObject({ "2026-03-18": "livre", "2026-03-19": "marcado" });
    expect(rotina.marcadosHoje).toBe(0);
    expect(rotina.mes.registros).toBe(1);
    // Quando a quinta chega em São Paulo, ela já está feita.
    expect(rotinaEm(SAO_PAULO, ["2026-03-19"], instante("2026-03-19T12:00:00Z")).marcadosHoje).toBe(
      1,
    );
  });
});

describe("dia de 23 e de 25 horas", () => {
  /** Quantas horas cheias caem em cada dia civil, num trecho de UTC. */
  const horasPorDia = (regiao: typeof SAO_PAULO, de: string, horas: number) => {
    const dias = new Map<string, number>();
    for (let hora = 0; hora < horas; hora++) {
      const momento = new Date(Date.parse(de) + hora * 3_600_000).toISOString();
      const dia = diaCivilDe(instante(momento), regiao);
      dias.set(dia, (dias.get(dia) ?? 0) + 1);
    }
    return Object.fromEntries(dias);
  };

  it.each([
    ["Lisboa adianta", LISBOA, "2026-03-28T00:00:00Z", "2026-03-29", 23],
    ["Lisboa atrasa", LISBOA, "2026-10-23T23:00:00Z", "2026-10-25", 25],
    ["São Paulo adiantava à meia-noite", SAO_PAULO, "2018-11-03T03:00:00Z", "2018-11-04", 23],
    ["São Paulo atrasava", SAO_PAULO, "2019-02-16T02:00:00Z", "2019-02-16", 25],
    ["São Paulo hoje não muda", SAO_PAULO, "2026-03-28T03:00:00Z", "2026-03-29", 24],
  ])("%s: o dia é um só", (_, regiao, de, dia, horas) => {
    const dias = horasPorDia(regiao, de, 72);

    expect(dias[dia]).toBe(horas);
    expect(Object.keys(dias).length).toBeLessThanOrEqual(4);
  });
});
