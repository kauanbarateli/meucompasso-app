import { diaCivilDe, fuso } from "@app/base/tempo";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { camposParaCriarEvento } from "./fixtures/agenda.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa({ fuso: "Etc/UTC" });
});
afterAll(() => ambiente?.fechar());
it("consulta Agenda no fuso da conta, limita a seis e isola titulares", async () => {
  const b = await ambiente.pessoa({ fuso: "Etc/UTC" });
  const hoje = diaCivilDe(ambiente.relogio.agora(), fuso("Etc/UTC"));
  for (let i = 0; i < 7; i++) {
    const resposta = await a.comando("criarEvento", {
      entity_id: ambiente.novoId(),
      changes: camposParaCriarEvento({
        title: `Evento ${i}`,
        category: "personal",
        schedule: {
          date: hoje,
          time: `${String(16 + i).padStart(2, "0")}:00`,
          time_zone: "Etc/UTC",
          duration_minutes: 30,
        },
        recurrence: null,
      }),
    });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }
  const resposta = await a.consulta("agendaDoSeuDia");
  expect(resposta.corpo.data.occurrences.map((item: { title: string }) => item.title)).toEqual([
    "Evento 0",
    "Evento 1",
    "Evento 2",
    "Evento 3",
    "Evento 4",
    "Evento 5",
  ]);
  expect((await b.consulta("agendaDoSeuDia")).corpo.data.occurrences).toEqual([]);
});
