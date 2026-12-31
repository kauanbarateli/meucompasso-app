import { describe, expect, it } from "vitest";
import {
  diaCivil,
  diaCivilDe,
  fuso,
  instante,
  instanteDaParede,
  intervaloDoDia,
  paredeDe,
  somarDias,
} from "../tempo.ts";

const SAO_PAULO = fuso("America/Sao_Paulo");
const LISBOA = fuso("Europe/Lisbon");
const UTC = fuso("UTC");

describe("dia civil da conta", () => {
  const onzeEMeiaEmSaoPaulo = instante("2026-03-17T02:30:00.000Z");

  it("às 23h30 de 16/03 em São Paulo ainda é 16/03", () => {
    expect(diaCivilDe(onzeEMeiaEmSaoPaulo, SAO_PAULO)).toBe("2026-03-16");
  });

  it("no mesmo instante, a conta em Lisboa já está em 17/03", () => {
    expect(diaCivilDe(onzeEMeiaEmSaoPaulo, LISBOA)).toBe("2026-03-17");
  });
});

describe("hora de parede para instante", () => {
  it("lê o dia sem hora como o primeiro instante do dia no fuso pedido", () => {
    expect(instanteDaParede("2026-08-07", SAO_PAULO)).toBe("2026-08-07T03:00:00.000Z");
    expect(instanteDaParede("2026-08-07", UTC)).toBe("2026-08-07T00:00:00.000Z");
    expect(instanteDaParede("2026-08-07", fuso("Asia/Tokyo"))).toBe("2026-08-06T15:00:00.000Z");
  });

  it("lê hora e segundos no fuso pedido", () => {
    expect(instanteDaParede("2026-08-07T14:00", SAO_PAULO)).toBe("2026-08-07T17:00:00.000Z");
    expect(instanteDaParede("2026-08-07T14:00:30", SAO_PAULO)).toBe("2026-08-07T17:00:30.000Z");
  });

  it("respeita o horário de verão antigo", () => {
    expect(instanteDaParede("2018-01-15T12:00", SAO_PAULO)).toBe("2018-01-15T14:00:00.000Z");
    expect(instanteDaParede("2018-07-15T12:00", SAO_PAULO)).toBe("2018-07-15T15:00:00.000Z");
  });

  it("avança a hora que o relógio pula", () => {
    // Lisboa pula de 01h para 02h em 29/03/2026.
    expect(instanteDaParede("2026-03-29T01:30", LISBOA)).toBe("2026-03-29T01:30:00.000Z");
  });

  it("escolhe a primeira ocorrência da hora repetida", () => {
    // Lisboa volta de 02h para 01h em 25/10/2026.
    expect(instanteDaParede("2026-10-25T01:30", LISBOA)).toBe("2026-10-25T00:30:00.000Z");
  });

  it("devolve nulo para o que não existe no calendário", () => {
    for (const texto of [
      "2026-02-29",
      "2026-04-31",
      "2026-13-01",
      "2026-08-07T24:00",
      "2026-08-07T10:60",
      "07/08/2026",
      "",
    ]) {
      expect(instanteDaParede(texto, SAO_PAULO)).toBeNull();
    }
    expect(instanteDaParede("2028-02-29", SAO_PAULO)).not.toBeNull();
  });

  it("volta à mesma hora de parede", () => {
    const meiaNoite = instante("2026-08-07T03:00:00.000Z");
    expect(paredeDe(meiaNoite, SAO_PAULO)).toBe("2026-08-07T00:00");
  });
});

describe("intervalo de um dia", () => {
  it("começa na meia-noite do fuso e exclui a meia-noite seguinte", () => {
    expect(intervaloDoDia(diaCivil("2026-08-02"), SAO_PAULO)).toEqual({
      inicio: "2026-08-02T03:00:00.000Z",
      fim: "2026-08-03T03:00:00.000Z",
    });
  });

  it("tem 23 horas no dia em que o relógio adianta", () => {
    expect(intervaloDoDia(diaCivil("2026-03-29"), LISBOA)).toEqual({
      inicio: "2026-03-29T00:00:00.000Z",
      fim: "2026-03-29T23:00:00.000Z",
    });
  });

  it("soma dias de calendário atravessando mês e ano", () => {
    expect(somarDias(diaCivil("2026-12-31"), 1)).toBe("2027-01-01");
    expect(somarDias(diaCivil("2028-03-01"), -1)).toBe("2028-02-29");
  });
});

describe("tipos de tempo", () => {
  it("recusa dia, instante e fuso inválidos", () => {
    expect(() => diaCivil("2026-02-31")).toThrow(RangeError);
    expect(() => diaCivil("2026-02-01T00:00")).toThrow(RangeError);
    expect(() => instante("2026-02-01T00:00:00")).toThrow(RangeError);
    expect(() => instante("2026-02-31T00:00:00Z")).toThrow(RangeError);
    expect(() => fuso("Marte/Olimpo")).toThrow(RangeError);
    expect(() => fuso("")).toThrow(RangeError);
  });

  it("normaliza o instante para UTC", () => {
    expect(instante("2026-03-16T23:30:00-03:00")).toBe("2026-03-17T02:30:00.000Z");
  });
});

describe("faixa de anos: 0001 a 9999, a que o banco aceita", () => {
  const TOQUIO = fuso("Asia/Tokyo");

  it("dia civil recusa o ano zero e aceita as duas pontas", () => {
    expect(() => diaCivil("0000-08-19")).toThrow(RangeError);
    expect(diaCivil("0001-01-01")).toBe("0001-01-01");
    expect(diaCivil("9999-12-31")).toBe("9999-12-31");
  });

  it("instante recusa o que está fora, inclusive o que a conversão para UTC leva para fora", () => {
    expect(() => instante("0000-08-19T12:00:00Z")).toThrow(RangeError);
    expect(() => instante("0001-01-01T00:00:00+14:00")).toThrow(RangeError);
    expect(() => instante("9999-12-31T23:00:00-03:00")).toThrow(RangeError);
    expect(instante("0001-01-01T00:00:00Z")).toBe("0001-01-01T00:00:00.000Z");
    expect(instante("9999-12-31T23:59:59.999Z")).toBe("9999-12-31T23:59:59.999Z");
  });

  it("somar dias além das pontas é erro, não um texto inválido", () => {
    expect(() => somarDias(diaCivil("0001-01-01"), -1)).toThrow(RangeError);
    expect(() => somarDias(diaCivil("9999-12-31"), 1)).toThrow(RangeError);
    expect(() => somarDias(diaCivil("2026-01-01"), 1e9)).toThrow(RangeError);
    expect(somarDias(diaCivil("0001-01-02"), -1)).toBe("0001-01-01");
    expect(somarDias(diaCivil("9999-12-30"), 1)).toBe("9999-12-31");
  });

  it("o dia e a hora de um instante que o fuso empurra para fora são erro", () => {
    const primeiro = instante("0001-01-01T00:00:00Z");
    const ultimo = instante("9999-12-31T23:00:00Z");

    expect(() => diaCivilDe(primeiro, SAO_PAULO)).toThrow(RangeError);
    expect(() => diaCivilDe(ultimo, TOQUIO)).toThrow(RangeError);
    expect(() => paredeDe(primeiro, SAO_PAULO)).toThrow(RangeError);
    expect(() => paredeDe(ultimo, TOQUIO)).toThrow(RangeError);
    expect(diaCivilDe(primeiro, UTC)).toBe("0001-01-01");
    expect(diaCivilDe(ultimo, UTC)).toBe("9999-12-31");
  });

  it("hora de parede: ano zero não existe, e a que vira instante fora da faixa é erro", () => {
    expect(instanteDaParede("0000-08-19", UTC)).toBeNull();
    expect(() => instanteDaParede("9999-12-31T23:00", SAO_PAULO)).toThrow(RangeError);
    expect(() => instanteDaParede("0001-01-01", TOQUIO)).toThrow(RangeError);
    expect(instanteDaParede("0001-01-01", UTC)).toBe("0001-01-01T00:00:00.000Z");
  });
});
