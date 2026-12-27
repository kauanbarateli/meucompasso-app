import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

it("reserva operações sem capacidade delegável ao Cofre", () => {
  const modulos: readonly ModuloNoServidor[] = MODULOS;
  const cofre = modulos.find(({ id }) => id === "cofre");
  const operacoes = { ...cofre?.comandos, ...cofre?.consultas };
  expect(Object.keys(operacoes).sort()).toEqual([
    "configurarCofre",
    "confirmarCofre",
    // O item chega cifrado pelo aparelho e só o próprio aplicativo o grava: aplicativo ligado
    // por capacidade não escreve no Cofre nem substitui um item pelo seu.
    "criarItemDoCofre",
    "editarItemDoCofre",
    "situacaoDoCofre",
  ]);
  for (const [nome, operacao] of Object.entries(operacoes)) {
    expect(operacao.soNoAplicativo, nome).toBe(true);
    expect(operacao.capacidade, nome).toBeUndefined();
  }
});
