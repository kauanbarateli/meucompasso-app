import { expect, it } from "vitest";
import { type Banco, comPrazoDaCopia } from "../banco.ts";

it("autoriza 53:59 e recusa 54:00 antes de qualquer gravação, com relógio falso", async () => {
  let idade = 53 * 60_000 + 59_000;
  let agora = 0;
  let escritas = 0;
  let consultas = 0;
  const banco = {
    conexoes: {
      async query() {
        consultas++;
        return { rows: [{ bloqueada: idade >= 54 * 60_000 }] };
      },
    },
  } as unknown as Banco;
  await comPrazoDaCopia(
    banco,
    async () => {
      idade = 54 * 60_000;
      agora = 29_999;
      escritas++;
    },
    () => agora,
  );
  expect(escritas).toBe(1);
  expect(consultas).toBe(1);
  await expect(
    comPrazoDaCopia(
      banco,
      async () => {
        escritas++;
      },
      () => agora,
    ),
  ).rejects.toThrow(/pausadas/);
  expect(escritas).toBe(1);
  expect(consultas).toBe(2);
});
