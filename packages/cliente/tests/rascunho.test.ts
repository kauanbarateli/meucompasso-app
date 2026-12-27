import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import { criarDepositoDeRascunhos } from "../rascunho.ts";

function armazenamento() {
  const valores = new Map<string, string>();
  return {
    valores,
    getItem: (chave: string) => valores.get(chave) ?? null,
    setItem: (chave: string, valor: string) => void valores.set(chave, valor),
    removeItem: (chave: string) => void valores.delete(chave),
  };
}

const gerarChave = async () =>
  (await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])) as unknown as CryptoKey;
const agora = () => 1_000_000;
const rascunho = {
  tela: "nova-tarefa" as const,
  registro: null,
  versao: null,
  titulo: "Texto sintético protegido",
  descricao: "Detalhe sintético protegido",
  prazo: null,
  hora: null,
};

describe("depósito de rascunhos", () => {
  it("não guarda nada com a autorização desligada por padrão", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      cifra: webcrypto as unknown as Crypto,
      agora,
    });
    expect(await deposito.gravar(rascunho)).toBe(false);
    expect(memoria.valores.size).toBe(0);
    expect(await deposito.ler("nova-tarefa", null)).toBeNull();
  });

  it("guarda texto cifrado sem identificar a conta e outra conta não vê o rascunho", async () => {
    const memoria = armazenamento();
    const chaveA = await gerarChave();
    const chaveB = await gerarChave();
    const a = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveA,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      agora,
    });
    const b = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveB,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      agora,
    });
    expect(await a.gravar(rascunho)).toBe(true);
    expect([...memoria.valores.keys()]).toEqual(["rascunhos"]);
    const guardado = JSON.stringify([...memoria.valores]);
    expect(guardado).not.toContain(rascunho.titulo);
    expect(guardado).not.toContain(rascunho.descricao);
    expect(await a.ler("nova-tarefa", null)).toEqual(rascunho);
    expect(await b.ler("nova-tarefa", null)).toBeNull();
    expect(await a.ler("nova-tarefa", null)).toEqual(rascunho);
  });

  it("separa rascunhos por tela e registro e conserva a versão vista", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      agora,
    });
    const detalhe = {
      ...rascunho,
      tela: "detalhe-tarefa" as const,
      registro: "tarefa-sintetica",
      versao: 3,
      titulo: "Outro rascunho",
    };
    await deposito.gravar(rascunho);
    await deposito.gravar(detalhe);
    expect(await deposito.ler("nova-tarefa", null)).toEqual(rascunho);
    expect(await deposito.ler("detalhe-tarefa", detalhe.registro)).toEqual(detalhe);
  });

  it("não retoma um rascunho depois de 30 dias", async () => {
    const memoria = armazenamento();
    let instante = 1_000_000;
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      agora: () => instante,
    });
    await deposito.gravar(rascunho);
    instante += 30 * 24 * 60 * 60 * 1000;
    expect(await deposito.ler("nova-tarefa", null)).toBeNull();
    expect(memoria.valores.size).toBe(0);
  });

  it("recusa uma chave exportável", async () => {
    const memoria = armazenamento();
    const chave = (await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
    ])) as unknown as CryptoKey;
    expect(() =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        cifra: webcrypto as unknown as Crypto,
        agora,
      }),
    ).toThrow();
    expect(memoria.valores.size).toBe(0);
  });

  it("só aceita telas e campos explicitamente autorizados e permite apagar", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      agora,
    });
    await expect(deposito.gravar({ ...rascunho, tela: "senha" } as never)).rejects.toThrow();
    await expect(deposito.gravar({ ...rascunho, tela: "cofre" } as never)).rejects.toThrow();
    await expect(
      deposito.gravar({ ...rascunho, senha: "segredo sintético" } as never),
    ).rejects.toThrow();
    expect(memoria.valores.size).toBe(0);
    await deposito.gravar(rascunho);
    await deposito.apagar();
    expect(memoria.valores.size).toBe(0);
  });
});
