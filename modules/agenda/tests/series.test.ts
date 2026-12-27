import { type Fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { chaveDaOcorrenciaOriginal, expandirSerie, type SerieExterna } from "../dominio.ts";

const SAO_PAULO = "America/Sao_Paulo" as Fuso;

const comHora = (inicio: string, fim: string, zona: string, ...regras: string[]): SerieExterna => ({
  inicio: { dia: null, instante: inicio, fuso: zona },
  fim: { dia: null, instante: fim, fuso: zona },
  regras,
});
const diaInteiro = (inicio: string, fim: string, ...regras: string[]): SerieExterna => ({
  inicio: { dia: inicio, instante: null, fuso: null },
  fim: { dia: fim, instante: null, fuso: null },
  regras,
});
/** Terça, 3 de março de 2026, das 9h às 10h em São Paulo. */
const terca = (...regras: string[]) =>
  comHora("2026-03-03T09:00:00-03:00", "2026-03-03T10:00:00-03:00", "America/Sao_Paulo", ...regras);

const janela = (desde: string, ate: string) => ({
  desde: instante(`${desde}T00:00:00Z`),
  ate: instante(`${ate}T00:00:00Z`),
  fusoDaConta: SAO_PAULO,
});
const marco = janela("2026-03-01", "2026-04-01");
const comecos = (...argumentos: Parameters<typeof expandirSerie>) =>
  expandirSerie(...argumentos).ocorrencias.map(({ inicio }) => inicio);
const originais = (...argumentos: Parameters<typeof expandirSerie>) =>
  expandirSerie(...argumentos).ocorrencias.map(({ original }) => original.slice(0, 10));

describe("expansão de série externa", () => {
  it("mantém a hora de parede do fuso da série na virada do horário de verão", () => {
    const serie = comHora(
      "2026-03-02T10:00:00-05:00",
      "2026-03-02T11:00:00-05:00",
      "America/New_York",
      "RRULE:FREQ=WEEKLY;BYDAY=MO",
    );
    expect(comecos(serie, janela("2026-03-01", "2026-03-20"))).toEqual([
      "2026-03-02T15:00:00.000Z",
      "2026-03-09T14:00:00.000Z",
      "2026-03-16T14:00:00.000Z",
    ]);
  });

  it("avança a hora que o relógio pula, sem perder a ocorrência", () => {
    const serie = comHora(
      "2026-03-07T02:30:00-05:00",
      "2026-03-07T03:00:00-05:00",
      "America/New_York",
      "RRULE:FREQ=DAILY;COUNT=3",
    );
    expect(comecos(serie, marco)).toEqual([
      "2026-03-07T07:30:00.000Z",
      "2026-03-08T07:30:00.000Z",
      "2026-03-09T06:30:00.000Z",
    ]);
  });

  it("aplica intervalo, dias da semana, contagem e datas excluídas, que também contam", () => {
    const serie = terca(
      "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH;COUNT=4",
      "EXDATE;TZID=America/Sao_Paulo:20260305T090000",
    );
    expect(originais(serie, marco)).toEqual(["2026-03-03", "2026-03-17", "2026-03-19"]);
  });

  it("deixa de fora a ocorrência original que tem instância própria", () => {
    const excecoes = [{ dia: null, instante: "2026-03-10T09:00:00-03:00", fuso: null }];
    const serie = terca("RRULE:FREQ=WEEKLY;COUNT=3");
    expect(originais(serie, marco, { excecoes })).toEqual(["2026-03-03", "2026-03-17"]);
  });

  it("dá à instância a mesma chave da ocorrência expandida", () => {
    const [primeira] = expandirSerie(terca("RRULE:FREQ=DAILY;COUNT=1"), marco).ocorrencias;
    const ponto = { dia: null, instante: "2026-03-03T09:00:00-03:00", fuso: "America/Sao_Paulo" };
    expect(chaveDaOcorrenciaOriginal(ponto, SAO_PAULO)).toBe(primeira?.original);
  });

  it("inclui o término escrito em UTC", () => {
    const serie = terca("RRULE:FREQ=DAILY;UNTIL=20260305T120000Z");
    expect(originais(serie, marco)).toEqual(["2026-03-03", "2026-03-04", "2026-03-05"]);
  });

  it.each([
    ["última sexta", "2026-01-30", "BYDAY=-1FR", ["2026-01-30", "2026-02-27", "2026-03-27"]],
    ["último dia", "2026-01-31", "BYMONTHDAY=-1", ["2026-01-31", "2026-02-28", "2026-03-31"]],
    [
      "último dia útil",
      "2026-01-30",
      "BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
      ["2026-01-30", "2026-02-27", "2026-03-31"],
    ],
    ["dia que o mês não tem", "2026-01-31", "INTERVAL=1", ["2026-01-31", "2026-03-31"]],
  ])("repete por mês: %s", (_, inicio, parte, esperado) => {
    const serie = comHora(
      `${inicio}T09:00:00-03:00`,
      `${inicio}T10:00:00-03:00`,
      "America/Sao_Paulo",
      `RRULE:FREQ=MONTHLY;${parte}`,
    );
    expect(originais(serie, janela("2026-01-01", "2026-04-01"))).toEqual(esperado);
  });

  it("repete por ano só nos anos que têm 29 de fevereiro", () => {
    const serie = diaInteiro("2024-02-29", "2024-03-01", "RRULE:FREQ=YEARLY");
    expect(originais(serie, janela("2025-01-01", "2029-01-01"))).toEqual(["2028-02-29"]);
  });

  it("traz o dia inteiro de vários dias que ainda está no meio da janela", () => {
    const serie = diaInteiro("2026-03-02", "2026-03-04", "RRULE:FREQ=WEEKLY");
    const meio = { ...marco, desde: instante("2026-03-10T12:00:00Z") };
    const [primeira] = expandirSerie(serie, meio).ocorrencias;
    expect(primeira).toEqual({
      original: "2026-03-09",
      diaInteiro: true,
      inicio: "2026-03-09T03:00:00.000Z",
      fim: "2026-03-11T03:00:00.000Z",
    });
  });

  it("alcança uma janela distante de série sem fim", () => {
    const serie = comHora(
      "1990-01-01T09:00:00-03:00",
      "1990-01-01T10:00:00-03:00",
      "America/Sao_Paulo",
      "RRULE:FREQ=DAILY",
    );
    expect(comecos(serie, janela("2026-03-02", "2026-03-09"))).toHaveLength(7);
  });

  it("corta no teto pedido e avisa", () => {
    const lida = expandirSerie(terca("RRULE:FREQ=DAILY"), marco, { limite: 3 });
    expect(lida.ocorrencias).toHaveLength(3);
    expect(lida.limitada).toBe(true);
  });

  it.each([
    ["frequência não coberta", "RRULE:FREQ=HOURLY"],
    ["parte não coberta", "RRULE:FREQ=YEARLY;BYWEEKNO=10"],
    ["texto quebrado", "RRULE:FREQ=WEEKLY;BYDAY=XX"],
    ["linha desconhecida", "EXRULE:FREQ=DAILY"],
  ])("vira uma vez só, com aviso, e nunca erro: %s", (_, regra) => {
    const lida = expandirSerie(terca(regra), marco);
    expect(lida.ocorrencias.map(({ inicio }) => inicio)).toEqual(["2026-03-03T12:00:00.000Z"]);
    expect(lida.regraDesconhecida).toBe(true);
  });

  it("não lança com fuso desconhecido nem com começo ilegível", () => {
    const marte = comHora(
      "2026-03-03T09:00:00-03:00",
      "2026-03-03T10:00:00-03:00",
      "Marte/Olympus",
      "RRULE:FREQ=DAILY",
    );
    expect(expandirSerie(marte, marco)).toMatchObject({ regraDesconhecida: true });
    expect(comecos(marte, marco)).toHaveLength(1);
    const ilegivel = comHora("ontem", "amanhã", "America/Sao_Paulo", "RRULE:FREQ=DAILY");
    expect(expandirSerie(ilegivel, marco)).toMatchObject({
      ocorrencias: [],
      regraDesconhecida: true,
    });
  });
});
