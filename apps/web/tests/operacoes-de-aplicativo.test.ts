import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

it("reserva operações sem capacidade delegável ao Cofre", () => {
  const modulos: readonly ModuloNoServidor[] = MODULOS;
  const operacoes = modulos.flatMap(({ id, comandos, consultas }) =>
    [...Object.entries(comandos), ...Object.entries(consultas)]
      .filter(([, operacao]) => operacao.soNoAplicativo)
      .map(([nome]) => ({ id, nome })),
  );
  expect(operacoes.filter(({ id }) => id !== "cofre")).toEqual([]);
  expect(operacoes.map(({ nome }) => nome).sort()).toEqual([
    "configurarCofre",
    "confirmarCofre",
    "situacaoDoCofre",
  ]);
});
