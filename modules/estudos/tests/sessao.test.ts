import { diaCivil, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  encerrarCronometro,
  iniciarCronometro,
  pausarCronometro,
  resumoDaSemana,
  retomarCronometro,
} from "../dominio.ts";

describe("cronômetro de estudo", () => {
  it("desconta a pausa e pode ser retomado depois de fechar a tela", () => {
    const iniciada = iniciarCronometro(instante("2026-12-22T10:00:00Z"));
    const pausada = pausarCronometro(iniciada, instante("2026-12-22T10:20:00Z"));
    const reaberta = retomarCronometro(pausada, instante("2026-12-22T11:00:00Z"));
    expect(encerrarCronometro(reaberta, instante("2026-12-22T11:10:00Z"))).toBe(30);
  });
  it("aceita duração menor que um minuto e rejeita um instante anterior", () => {
    const iniciada = iniciarCronometro(instante("2026-12-22T10:00:00Z"));
    expect(encerrarCronometro(iniciada, instante("2026-12-22T10:00:01Z"))).toBe(1);
    expect(() => pausarCronometro(iniciada, instante("2026-12-22T09:59:59Z"))).toThrow();
    expect(() => encerrarCronometro(iniciada, instante("2026-12-22T09:59:59Z"))).toThrow();
    const comTempoAcumulado = retomarCronometro(
      pausarCronometro(iniciada, instante("2026-12-22T10:20:00Z")),
      instante("2026-12-22T11:00:00Z"),
    );
    expect(() => encerrarCronometro(comTempoAcumulado, instante("2026-12-22T10:59:59Z"))).toThrow();
  });
});

describe("meta semanal", () => {
  it("soma sessões de um dia uma vez na meta e desfazer retira os minutos", () => {
    const dia = diaCivil("2026-12-22");
    const sessoes = [
      { id: "a", dia, minutos: 30, desfeita: false },
      { id: "b", dia, minutos: 30, desfeita: false },
      { id: "b", dia, minutos: 30, desfeita: false },
      { id: "c", dia, minutos: 30, desfeita: true },
    ];
    expect(resumoDaSemana(sessoes, diaCivil("2026-12-21"))).toEqual({ minutos: 60, dias: 1 });
    expect(
      resumoDaSemana(
        sessoes.map((s) => (s.id === "a" ? { ...s, desfeita: true } : s)),
        diaCivil("2026-12-21"),
      ),
    ).toEqual({ minutos: 30, dias: 1 });
  });
  it("separa as semanas na virada de ano", () => {
    const sessoes = [
      { id: "a", dia: diaCivil("2026-12-27"), minutos: 10, desfeita: false },
      { id: "b", dia: diaCivil("2026-12-28"), minutos: 20, desfeita: false },
      { id: "c", dia: diaCivil("2027-01-03"), minutos: 40, desfeita: false },
      { id: "d", dia: diaCivil("2027-01-04"), minutos: 80, desfeita: false },
    ];
    expect(resumoDaSemana(sessoes, diaCivil("2026-12-28"))).toEqual({ minutos: 60, dias: 2 });
  });
});
