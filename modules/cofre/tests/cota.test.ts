import { FalhaDeDados } from "@app/cliente/dados";
import { describe, expect, it } from "vitest";
import { mensagemDaCota } from "../lib/cota.ts";

const agora = "2026-12-27T23:00:00.000Z";
const falha = (mensagem: string) => new FalhaDeDados("limite_gravacoes_conta_nova", mensagem);

describe("mensagem da cota", () => {
  it("monta a frase no aparelho em minutos ou horas arredondadas para cima", () => {
    expect(mensagemDaCota(falha("texto sintético em até 1 minuto."), agora)).toContain(
      "em até 1 minuto.",
    );
    expect(mensagemDaCota(falha("texto sintético em até 60 minutos."), agora)).toContain(
      "em até 60 minutos.",
    );
    expect(mensagemDaCota(falha("texto sintético em até 61 minutos."), agora)).toContain(
      "em até 2 horas.",
    );
    expect(mensagemDaCota(falha("texto sintético em até 120 minutos."), agora)).toContain(
      "em até 2 horas.",
    );
  });
  it("estima pelo relógio quando a ponte substitui o texto e não repete a mensagem recebida", () => {
    const mensagem = mensagemDaCota(falha("texto interno sintético"), agora);
    expect(mensagem).toContain("em cerca de 60 minutos.");
    expect(mensagem).not.toContain("texto interno sintético");
    expect(mensagemDaCota(falha("em até 9999 minutos."), agora)).toContain(
      "em cerca de 60 minutos.",
    );
    expect(mensagemDaCota(new FalhaDeDados("sem_resposta", ""), agora)).toBeNull();
  });
});
