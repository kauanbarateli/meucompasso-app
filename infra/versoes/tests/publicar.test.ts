import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";
import { chavePublica, foraDoRepositorio, montarLista } from "../publicar.ts";

const pasta = mkdtempSync(join(tmpdir(), "publicar-"));
afterAll(() => rmSync(pasta, { recursive: true, force: true }));
// A chave nasce na prova e não é gravada.
const { privateKey } = generateKeyPairSync("ed25519");
const pacote = join(pasta, "novo.dmg");
writeFileSync(pacote, "pacote sintético");
const entrada = {
  pacote,
  versao: "0.2.0",
  compilacao: 2,
  url: "https://versoes.invalid/novo.dmg",
  sistemaMinimo: "13.3",
};

describe("lista de versões publicada", () => {
  test("a lista e o pacote vão assinados, com tamanho e resumo", () => {
    const envelope = JSON.parse(montarLista({ serie: 7, estavel: entrada }, privateKey)) as {
      lista: string;
      assinatura: string;
    };
    const publica = createPublicKey(privateKey);
    const bytes = Buffer.from(envelope.lista, "base64");
    expect(verify(null, bytes, publica, Buffer.from(envelope.assinatura, "base64"))).toBe(true);

    const lista = JSON.parse(bytes.toString()) as {
      formato: number;
      serie: number;
      estavel: { tamanho: number; sha256: string; assinatura: string };
      teste?: unknown;
    };
    expect(lista).toMatchObject({ formato: 1, serie: 7 });
    expect(lista.teste).toBeUndefined();
    const conteudo = Buffer.from("pacote sintético");
    expect(lista.estavel.tamanho).toBe(conteudo.length);
    expect(lista.estavel.sha256).toBe(createHash("sha256").update(conteudo).digest("hex"));
    expect(verify(null, conteudo, publica, Buffer.from(lista.estavel.assinatura, "base64"))).toBe(
      true,
    );
    // Os 32 bytes crus, como o CryptoKit os lê.
    expect(Buffer.from(chavePublica(privateKey), "base64")).toHaveLength(32);
  });

  test("os campos são os do exemplo do contrato", () => {
    const exemplo = JSON.parse(
      readFileSync(
        new URL("../../../contracts/atualizacao/v1/lista.exemplo.json", import.meta.url),
        "utf8",
      ),
    ) as { estavel: object };
    const envelope = JSON.parse(montarLista({ estavel: entrada }, privateKey)) as { lista: string };
    const lista = JSON.parse(Buffer.from(envelope.lista, "base64").toString()) as typeof exemplo;
    expect(Object.keys(lista)).toEqual(Object.keys(exemplo));
    expect(Object.keys(lista.estavel)).toEqual(Object.keys(exemplo.estavel));
  });

  test("recusa pacote fora de HTTPS e chave dentro do repositório", () => {
    const aberto = { ...entrada, url: "http://versoes.invalid/novo.dmg" };
    expect(() => montarLista({ estavel: aberto }, privateKey)).toThrow("HTTPS");
    const aqui = fileURLToPath(new URL("../chave.pem", import.meta.url));
    expect(() => foraDoRepositorio(aqui)).toThrow("repositório");
    expect(foraDoRepositorio(join(pasta, "chave.pem"))).toBe(join(pasta, "chave.pem"));
  });
});
