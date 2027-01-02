import { createHash } from "node:crypto";
import { identificador } from "@app/base/identificadores";
import { describe, expect, it } from "vitest";
import { idDaOcorrencia, sha256 } from "../lib/id-da-ocorrencia.ts";

const doNode = (texto: string) => createHash("sha256").update(texto, "utf8").digest("hex");
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

describe("o identificador da ocorrência", () => {
  it("usa o mesmo SHA-256 do Node, em qualquer tamanho e com acento", () => {
    // De 0 a 130 caracteres: passa pelas bordas de um e de dois blocos de 64 bytes.
    for (let tamanho = 0; tamanho <= 130; tamanho++) {
      const texto = "a".repeat(tamanho);
      expect(hex(sha256(texto)), `${tamanho}`).toBe(doNode(texto));
    }
    for (const texto of ["ocorrência de março", "ç".repeat(200), "€ 😀"])
      expect(hex(sha256(texto))).toBe(doNode(texto));
  });

  it("sai da regra e do período, na versão 8", () => {
    const serie = identificador("01890a5d-ac96-774b-bcce-b302099a8057");
    const id = idDaOcorrencia(serie, "2026-03");
    expect(id).toBe(idDaOcorrencia(serie, "2026-03"));
    expect(id).not.toBe(idDaOcorrencia(serie, "2026-04"));
    const base = doNode(`ocorrencia:${serie}:2026-03`);
    expect(id.slice(0, 13)).toBe(`${base.slice(0, 8)}-${base.slice(8, 12)}`);
    expect(id[14]).toBe("8");
  });
});
