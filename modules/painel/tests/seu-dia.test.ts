import { diaCivil, fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import { type ItemDoDia, selecionarPrioridadesDoDia } from "../dominio.ts";

const regiao = fuso("America/Sao_Paulo");
const agora = instante("2027-03-16T12:00:00Z");
const item = (id: string, dia: string, hora: string | null = null): ItemDoDia => ({
  id,
  registro: id,
  titulo: id,
  dia: diaCivil(dia),
  hora,
});

describe("prioridades do dia", () => {
  it("ordena atrasados, horas de hoje, hoje sem hora e próximos; limita a três", () => {
    const itens = [
      item("sem hora", "2027-03-16"),
      item("14h", "2027-03-16", "14:00"),
      item("futuro", "2027-03-17"),
      item("11h", "2027-03-16", "11:00"),
      item("atrasada", "2027-03-15"),
    ];
    expect(selecionarPrioridadesDoDia(itens, agora, regiao).map(({ id }) => id)).toEqual([
      "atrasada",
      "11h",
      "14h",
    ]);
  });
  it("desempata por prazo e título e não repete o mesmo registro", () => {
    const itens = [
      item("Z", "2027-03-15"),
      item("B", "2027-03-14"),
      { ...item("A", "2027-03-14"), registro: "B" },
      item("C", "2027-03-14"),
    ];
    expect(selecionarPrioridadesDoDia(itens, agora, regiao).map(({ id }) => id)).toEqual([
      "A",
      "C",
      "Z",
    ]);
  });
  it("permite selecionar seis registros distintos para cada origem", () => {
    const itens = Array.from({ length: 8 }, (_, indice) =>
      item(String(indice), "2027-03-16", `0${indice}:00`),
    );
    itens.push({ ...item("0", "2027-03-16", "00:00"), id: "repetido" });
    expect(selecionarPrioridadesDoDia(itens, agora, regiao, 6).map(({ id }) => id)).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
    ]);
  });
  it("usa o dia civil do fuso da conta na virada", () => {
    const momento = instante("2027-03-16T02:30:00Z");
    const itens = [item("dia 16", "2027-03-16"), item("dia 15", "2027-03-15", "12:00")];
    expect(selecionarPrioridadesDoDia(itens, momento, regiao).map(({ id }) => id)).toEqual([
      "dia 15",
      "dia 16",
    ]);
    expect(
      selecionarPrioridadesDoDia(itens, momento, fuso("Asia/Tokyo")).map(({ id }) => id),
    ).toEqual(["dia 15", "dia 16"]);
  });
});
