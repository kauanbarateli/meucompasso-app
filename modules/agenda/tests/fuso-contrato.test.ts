import { expect, it } from "vitest";
import { novoEvento } from "../contrato.ts";

it("recusa fuso de deslocamento fixo na entrada de evento", () => {
  const entrada = {
    title: "Encontro sintético",
    category: "work",
    quando: {
      schedule: { date: "2027-03-17", time: "10:00", time_zone: "+03:00", duration_minutes: 30 },
      recurrence: null,
    },
  };
  expect(novoEvento.safeParse(entrada).success).toBe(false);
  expect(
    novoEvento.safeParse({
      ...entrada,
      quando: { ...entrada.quando, schedule: { ...entrada.quando.schedule, time_zone: "UTC" } },
    }).success,
  ).toBe(true);
});
