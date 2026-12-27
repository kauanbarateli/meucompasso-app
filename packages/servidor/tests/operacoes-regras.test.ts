/** Regras puras da operação externa: o relógio entra por parâmetro. */
import { fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  ausenciaProva,
  esperaDaConferencia,
  fimDoEfeito,
  horaParaDizer,
  impedimentoDoEnvio,
  noPrazoDeInicio,
  propostaVenceu,
} from "../operacoes.ts";

const PROPOSTA = instante("2026-03-16T14:00:00Z");

describe("validade de 10 minutos", () => {
  it.each([
    ["2026-03-16T14:00:00Z", false],
    ["2026-03-16T14:09:59.999Z", false],
    ["2026-03-16T14:10:00Z", false],
    ["2026-03-16T14:10:00.001Z", true],
    ["2026-03-17T14:00:00Z", true],
  ])("às %s, venceu: %s", (agora, venceu) => {
    expect(propostaVenceu(PROPOSTA, instante(agora))).toBe(venceu);
  });
});

const MINUTO = 60_000;

describe("prazo de início", () => {
  it.each([
    ["2026-03-16T14:00:00Z", true],
    ["2026-03-16T14:00:10Z", true],
    ["2026-03-16T14:00:10.001Z", false],
  ])("às %s, ainda envia: %s", (agora, envia) => {
    expect(noPrazoDeInicio(PROPOSTA, instante(agora))).toBe(envia);
  });
});

describe("o que prova que nada mudou", () => {
  it("o fim soma o início, a chamada inteira e o que o conector declara", () => {
    expect(fimDoEfeito(PROPOSTA, MINUTO, MINUTO / 2)).toBe("2026-03-16T14:01:40.000Z");
    expect(fimDoEfeito(PROPOSTA, 0, MINUTO / 2)).toBe("2026-03-16T14:00:40.000Z");
    expect(fimDoEfeito(PROPOSTA, null, MINUTO / 2)).toBe("infinity");
  });

  const FIM = Date.parse("2026-03-16T14:01:00Z");
  it.each([
    ["sem limite declarado, nunca", Number.POSITIVE_INFINITY, "2027-01-01T00:00:00Z", false],
    ["sem registro do fim, nunca", null, "2027-01-01T00:00:00Z", false],
    ["no fim, ainda não", FIM, "2026-03-16T14:01:00Z", false],
    ["passado o fim, sim", FIM, "2026-03-16T14:01:00.001Z", true],
  ])("%s", (_nome, ate, conferidaEm, prova) => {
    expect(ausenciaProva(ate, instante(conferidaEm))).toBe(prova);
  });
});

describe("espera entre conferências", () => {
  it("cresce e acaba na quinta", () => {
    expect([1, 2, 3, 4, 5].map((feitas) => esperaDaConferencia(feitas, 0))).toEqual([
      MINUTO,
      5 * MINUTO,
      15 * MINUTO,
      60 * MINUTO,
      null,
    ]);
  });

  it("só a última espera o que falta do prazo de gravação", () => {
    expect(esperaDaConferencia(1, 180 * MINUTO)).toBe(MINUTO);
    expect(esperaDaConferencia(4, 180 * MINUTO)).toBe(180 * MINUTO);
  });
});

describe("quem pode enviar, e quando", () => {
  const mais = (ms: number) => instante(new Date(Date.parse(PROPOSTA) + ms).toISOString());
  const antesDeGravar = {
    linha: {
      status: "confirmed",
      revision: 2,
      proposed_at: new Date(PROPOSTA),
      called_at: null,
    },
    revisao: 2,
    gravadaEm: null,
    posseVenceEm: mais(5 * MINUTO),
    agora: PROPOSTA,
    chamadaMs: MINUTO / 2,
  };
  const antesDeChamar = {
    ...antesDeGravar,
    linha: { ...antesDeGravar.linha, status: "executing", called_at: new Date(PROPOSTA) },
    gravadaEm: PROPOSTA,
  };

  it.each([
    ["confirmada, com posse e dentro da validade", antesDeGravar, null],
    ["em andamento, gravada por quem pergunta", antesDeChamar, null],
    ["outra revisão", { ...antesDeGravar, revisao: 1 }, "operacao"],
    ["outro estado", { ...antesDeChamar, gravadaEm: null }, "operacao"],
    ["gravada em outro instante", { ...antesDeChamar, gravadaEm: mais(1) }, "operacao"],
    ["posse de outro", { ...antesDeChamar, posseVenceEm: null }, "posse"],
    [
      "posse que cobre o início e a chamada",
      { ...antesDeGravar, posseVenceEm: mais(40_000) },
      null,
    ],
    ["posse curta por 1 ms", { ...antesDeGravar, posseVenceEm: mais(39_999) }, "posse"],
    ["confirmação vencida", { ...antesDeGravar, agora: mais(10 * MINUTO + 1) }, "posse"],
    [
      "confirmação vencida, com posse",
      { ...antesDeGravar, agora: mais(10 * MINUTO + 1), posseVenceEm: mais(20 * MINUTO) },
      "prazo",
    ],
    ["fora do prazo de início", { ...antesDeChamar, agora: mais(10_001) }, "prazo"],
  ])("%s", (_nome, envio, impede) => {
    expect(impedimentoDoEnvio(envio)).toBe(impede);
  });
});

describe("a partir de quando, como se diz à pessoa", () => {
  const SAO_PAULO = fuso("America/Sao_Paulo");
  /** 23:50 de 16 de março na parede de quem lê, e já dia 17 em UTC. */
  const ANTES_DA_MEIA_NOITE = "2026-03-17T02:50:00Z";
  const MEIA_NOITE = "2026-03-17T03:00:00Z";

  it.each([
    ["no mesmo dia", ANTES_DA_MEIA_NOITE, "2026-03-17T02:59:00Z", "das 23:59"],
    [
      "um milissegundo depois já é a meia-noite de amanhã",
      ANTES_DA_MEIA_NOITE,
      "2026-03-17T02:59:00.001Z",
      "de amanhã, às 00:00",
    ],
    ["amanhã", ANTES_DA_MEIA_NOITE, "2026-03-17T03:30:00Z", "de amanhã, às 00:30"],
    [
      "depois de amanhã leva a data",
      ANTES_DA_MEIA_NOITE,
      "2026-03-18T03:30:00Z",
      "de 18/03, às 00:30",
    ],
    ["passada a meia-noite, é hoje", MEIA_NOITE, "2026-03-17T03:30:00Z", "das 00:30"],
  ])("%s", (_nome, agora, desde, dito) => {
    expect(horaParaDizer(instante(desde), instante(agora), SAO_PAULO)).toBe(dito);
  });
});
