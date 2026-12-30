import type { Campos } from "@app/sync/protocolo";
import { expect, test } from "vitest";
import { cenario, criarTarefa, tela } from "./apoio.ts";

test.each([
  ["número não finito", { alvo: Number.NaN }],
  ["campo indefinido", { alvo: undefined }],
  ["data", new Date("2026-03-01T00:00:00.000Z")],
  ["vetor incompleto", Array(1)],
])("recusa valor aninhado que o JSON alteraria: %s", async (_nome, invalido) => {
  const mac = cenario().aparelho("conta-a");
  const entityId = await criarTarefa(mac, "Sintética");
  await mac.motor.sincronizar();
  const visto = await tela(mac.motor, entityId);
  await expect(
    mac.motor.registrar({
      command: "editarTarefa",
      entityId,
      visto,
      changes: { title: invalido } as unknown as Campos,
    }),
  ).rejects.toThrow("Valor inválido");
  expect((await mac.motor.visao()).pendencias).toEqual([]);
});
