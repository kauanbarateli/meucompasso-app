import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { lerChaves } from "../segredos.ts";

const chave = () => randomBytes(32).toString("base64");

describe("chaves das conexões", () => {
  it("a primeira é a atual, e as outras só abrem o que já estava cifrado", () => {
    const chaves = lerChaves(`2:${chave()},1:${chave()}`);
    expect(chaves.atual).toBe(2);
    expect([...chaves.porNumero.keys()]).toEqual([2, 1]);
  });

  it("recusa o que não é chave de 32 bytes com número próprio, sem repetir o texto", () => {
    const boa = chave();
    const curta = randomBytes(16).toString("base64");
    for (const texto of ["", boa, `0:${boa}`, `1:${curta}`, `1:${boa},1:${chave()}`, `1:${boa}!`]) {
      let mensagem = "";
      try {
        lerChaves(texto);
      } catch (erro) {
        mensagem = (erro as Error).message;
      }
      expect(mensagem, texto).toBe("Chaves das conexões em formato inválido.");
    }
  });
});
