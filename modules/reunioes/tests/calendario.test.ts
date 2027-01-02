import { describe, expect, it } from "vitest";
import { permiteTranscricaoPorCalendario } from "../dominio.ts";

const dia = 24 * 60 * 60 * 1000;
const pedido = {
  titular: "conta-a",
  instalacao: "instalacao-a",
  regra: "regra-a",
  versaoDaRegra: 1,
  ocorrencia: "ocorrencia-a",
  versaoDaOcorrencia: "versao-1",
  agoraMs: 10 * dia,
};
const regra = {
  titular: "conta-a",
  id: "regra-a",
  versao: 1,
  calendario: "calendario-a",
  ativa: true,
};
const referencia = {
  titular: "conta-a",
  instalacao: "instalacao-a",
  regra: "regra-a",
  versaoDaRegra: 1,
  calendario: "calendario-a",
  ocorrencia: "ocorrencia-a",
  versaoDaOcorrencia: "versao-1",
  fimMs: 9 * dia,
  expiraMs: 39 * dia,
};

describe("regra de transcrição por calendário", () => {
  it("autoriza apenas a ocorrência, a instalação e o calendário da regra ativa", () => {
    expect(permiteTranscricaoPorCalendario(pedido, regra, referencia)).toBe(true);
  });
  it.each([
    { ...pedido, titular: "conta-b" },
    { ...pedido, instalacao: "instalacao-b" },
    { ...pedido, regra: "regra-b" },
    { ...pedido, versaoDaRegra: 2 },
    { ...pedido, ocorrencia: "ocorrencia-b" },
    { ...pedido, versaoDaOcorrencia: "versao-2" },
    { ...pedido, agoraMs: 39 * dia },
  ])("recusa pedido de outra conta, instalação, regra, versão, ocorrência ou vencido", (outro) => {
    expect(permiteTranscricaoPorCalendario(outro, regra, referencia)).toBe(false);
  });
  it("recusa regra desligada ou ausente, inclusive depois de autorizar", () => {
    expect(permiteTranscricaoPorCalendario(pedido, { ...regra, ativa: false }, referencia)).toBe(
      false,
    );
    expect(permiteTranscricaoPorCalendario(pedido, null, referencia)).toBe(false);
  });
  it("não aproveita a regra de outro calendário nem uma referência longa demais", () => {
    expect(
      permiteTranscricaoPorCalendario(pedido, regra, { ...referencia, calendario: "calendario-b" }),
    ).toBe(false);
    expect(
      permiteTranscricaoPorCalendario(pedido, regra, { ...referencia, expiraMs: 40 * dia }),
    ).toBe(false);
    expect(permiteTranscricaoPorCalendario(pedido, regra, null)).toBe(false);
  });
});
