import { describe, expect, it } from "vitest";
import { camposAlteradosNoEventoExterno, motivoDeBloqueioDoEventoExterno } from "../dominio.ts";

const antes = {
  title: "Reunião sintética",
  start: "2026-12-30T10:00:00-03:00",
  end: "2026-12-30T11:00:00-03:00",
  all_day: false,
  location: "Sala sintética",
  description: "Descrição sintética",
};

describe("alteração de evento externo", () => {
  it("leva somente o horário alterado, nunca convidados ou outros dados da origem", () => {
    const depois = {
      ...antes,
      start: "2026-12-30T11:00:00-03:00",
      end: "2026-12-30T12:00:00-03:00",
      attendees: ["pessoa sintética"],
      recurrence: ["semanal"],
    };
    expect(camposAlteradosNoEventoExterno(antes, depois)).toEqual([
      { field: "start", before: antes.start, after: depois.start },
      { field: "end", before: antes.end, after: depois.end },
    ]);
  });
  it("recusa agenda alheia antes de considerar a organização", () => {
    expect(
      motivoDeBloqueioDoEventoExterno({
        agendaPropria: false,
        organiza: true,
        convidadosPodemMudar: true,
      }),
    ).toBe("Esta agenda é de outra pessoa");
  });
  it("exige organização ou autorização do organizador", () => {
    expect(
      motivoDeBloqueioDoEventoExterno({
        agendaPropria: true,
        organiza: false,
        convidadosPodemMudar: false,
      }),
    ).toBe("Só quem organiza pode mudar");
    expect(
      motivoDeBloqueioDoEventoExterno({
        agendaPropria: true,
        organiza: false,
        convidadosPodemMudar: true,
      }),
    ).toBeNull();
    expect(
      motivoDeBloqueioDoEventoExterno({
        agendaPropria: true,
        organiza: true,
        convidadosPodemMudar: false,
      }),
    ).toBeNull();
  });
});

describe("escolhas antes da alteração", () => {
  it("seleciona automaticamente a única conta organizadora habilitada", async () => {
    const { contaOrganizadoraUnica } = await import("../dominio.ts");
    expect(
      contaOrganizadoraUnica([
        { id: "a", organiza: true, podeAlterar: true },
        { id: "b", organiza: false, podeAlterar: true },
      ]),
    ).toBe("a");
    expect(
      contaOrganizadoraUnica([
        { id: "a", organiza: true, podeAlterar: true },
        { id: "b", organiza: true, podeAlterar: true },
      ]),
    ).toBeNull();
    expect(contaOrganizadoraUnica([{ id: "b", organiza: false, podeAlterar: true }])).toBeNull();
  });
  it("exige escolha explícita sobre aviso e alcance da série", async () => {
    const { podeConferirAlteracaoExterna } = await import("../dominio.ts");
    const base = {
      conta: "conta-sintetica",
      calendario: "calendario-sintetico",
      mudou: true,
      serie: true,
    };
    expect(podeConferirAlteracaoExterna({ ...base, avisar: null, alcance: "este" })).toBe(false);
    expect(podeConferirAlteracaoExterna({ ...base, avisar: false, alcance: null })).toBe(false);
    expect(podeConferirAlteracaoExterna({ ...base, avisar: false, alcance: "este" })).toBe(true);
    expect(podeConferirAlteracaoExterna({ ...base, avisar: true, alcance: "todos" })).toBe(true);
    expect(
      podeConferirAlteracaoExterna({ ...base, mudou: false, avisar: true, alcance: "todos" }),
    ).toBe(false);
  });
});
