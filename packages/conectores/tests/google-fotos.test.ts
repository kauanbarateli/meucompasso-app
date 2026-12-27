import { describe, expect, it } from "vitest";
import {
  criarFotosSimuladas,
  fotoConferida,
  LIMITE_DE_FOTO,
  selecionarFoto,
} from "../google/fotos.ts";

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]);
const alice = {
  nome: "Pessoa sintética",
  enderecos: ["pessoa@exemplo.invalid"],
  padrao: false,
  tipo: "image/png",
  imagem: png,
};

describe("foto sintética da conta de origem", () => {
  it("aceita somente o endereço completo e uma correspondência única", () => {
    expect(selecionarFoto("pessoa@exemplo.invalid", "Pessoa sintética", [alice])?.imagem).toEqual(
      png,
    );
    expect(selecionarFoto("pessoa@outro.invalid", "Pessoa sintética", [alice])).toBeNull();
    expect(selecionarFoto("pessoa@exemplo.invalid", "Pessoa sintética", [alice, alice])).toBeNull();
    expect(
      selecionarFoto("pessoa@exemplo.invalid", "Pessoa sintética", [
        { ...alice, enderecos: ["pessoa@exemplo.invalid", "pessoa@exemplo.invalid"] },
      ]),
    ).toBeNull();
    expect(
      selecionarFoto("pessoa@exemplo.invalid", "Pessoa sintética", [
        alice,
        { ...alice, enderecos: ["outra@exemplo.invalid"] },
      ]),
    ).toBeNull();
    expect(
      selecionarFoto("pessoa@exemplo.invalid", "Pessoa sintética", [
        alice,
        { ...alice, nome: "  PESSOA SINTÉTICA ", enderecos: ["outra@exemplo.invalid"] },
      ]),
    ).toBeNull();
    expect(
      selecionarFoto("pessoa@exemplo.invalid", "Pessoa sintética", [{ ...alice, padrao: true }]),
    ).toBeNull();
  });
  it("recusa tipo, assinatura ou tamanho incompatível", () => {
    expect(fotoConferida("image/svg+xml", png)).toBeNull();
    expect(fotoConferida("image/jpeg", png)).toBeNull();
    expect(fotoConferida("image/png", new Uint8Array(LIMITE_DE_FOTO + 1))).toBeNull();
  });
  it("isola origens e atende ao cancelamento", async () => {
    const simulado = criarFotosSimuladas(
      new Map([
        ["origem-a", [alice]],
        ["origem-b", [{ ...alice, padrao: true }]],
      ]),
    );
    const controle = new AbortController();
    expect(
      await simulado("origem-a", "pessoa@exemplo.invalid", "Pessoa sintética", controle.signal),
    ).not.toBeNull();
    expect(
      await simulado("origem-b", "pessoa@exemplo.invalid", "Pessoa sintética", controle.signal),
    ).toBeNull();
    controle.abort();
    await expect(
      simulado("origem-a", "pessoa@exemplo.invalid", "Pessoa sintética", controle.signal),
    ).rejects.toThrow();
  });
});
