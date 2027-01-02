/** O prazo que o texto promete tem de caber no pior horário em que a limpeza pode passar. */
import { instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { horaDaLimpeza } from "../lib/agendador.ts";
import { LIMITES, prazoCumprido } from "../lib/limites.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;

/** Os minutos do dia em que a limpeza pode começar, perguntados ao próprio agendador. */
const janela = Array.from({ length: 24 * 60 }, (_, minuto) => minuto).filter((minuto) =>
  horaDaLimpeza(instante(new Date(minuto * MINUTO).toISOString())),
);
const abre = Math.min(...janela) * MINUTO;
const fecha = (Math.max(...janela) + 1) * MINUTO - 1;

describe("prazo cumprido", () => {
  it.each([
    ["recibos, diário e falhas", LIMITES.recibosDias],
    ["trabalhos concluídos", LIMITES.concluidosDias],
    ["o que só vence", 0],
  ])("%s: cabe no pior horário, sem sobrar um dia", (_caso, prazo) => {
    // Um milissegundo novo demais para a passagem mais cedo de um dia; sai na mais tarde do
    // dia seguinte.
    const corte = (prazo + LIMITES.folgaDias) * DIA;
    const nasceu = abre - corte + 1;
    const saiu = DIA + fecha;
    const durou = (saiu - nasceu) / DIA;

    expect(nasceu < abre - corte).toBe(false);
    expect(nasceu < saiu - corte).toBe(true);
    expect(Math.ceil(durou)).toBe(prazoCumprido(prazo));
  });
});
