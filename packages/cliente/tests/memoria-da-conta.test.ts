/** O que fica guardado fora da tela é de uma conta: outra conta não o vê. */
import { expect, it } from "vitest";
import { criarMemoriaDaConta } from "../lib/memoria-da-conta.ts";

const vazia = () => new Set<string>();
const temAlgo = (valor: Set<string>) => valor.size > 0;

it("a mesma conta reencontra o que guardou, e há pendência enquanto ela existir", () => {
  const memoria = criarMemoriaDaConta();
  memoria.abrir("conta-a", "habitos", vazia, temAlgo).add("marca");

  expect([...memoria.abrir("conta-a", "habitos", vazia, temAlgo)]).toEqual(["marca"]);
  expect(memoria.haPendencia()).toBe(true);
});

it("outra conta começa do zero, e a pendência da anterior não a segura", () => {
  const memoria = criarMemoriaDaConta();
  memoria.abrir("conta-a", "habitos", vazia, temAlgo).add("marca");

  expect([...memoria.abrir("conta-b", "habitos", vazia, temAlgo)]).toEqual([]);
  expect(memoria.haPendencia()).toBe(false);
  // Nem voltando: o que era de A se perdeu na troca.
  expect([...memoria.abrir("conta-a", "habitos", vazia, temAlgo)]).toEqual([]);
});
