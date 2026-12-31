import { describe, expect, it } from "vitest";
import { criarCancelamentoDeEmail } from "../email.ts";

const antiga = `1:${"a".repeat(43)}`;
const atual = `2:${"b".repeat(43)},${antiga}`;
const conta = "d5f2b048-24f3-4858-ad7d-496043eb72d0";

describe("código de cancelamento", () => {
  it("guarda a conta e o tipo sem expô-los e aceita a chave anterior", () => {
    const codigo = criarCancelamentoDeEmail(antiga).emitir(conta, "contaapagar");
    expect(codigo).not.toContain(conta);
    expect(criarCancelamentoDeEmail(atual).conferir(codigo)).toEqual({
      conta,
      tipo: "contaapagar",
    });
  });

  it("recusa código alterado, ilegível ou feito com outra chave", () => {
    const codigo = criarCancelamentoDeEmail(atual).emitir(conta, "contaapagar");
    const adulterado = `${codigo[0] === "A" ? "B" : "A"}${codigo.slice(1)}`;
    expect(criarCancelamentoDeEmail(atual).conferir(adulterado)).toBeNull();
    expect(criarCancelamentoDeEmail(atual).conferir("ilegível")).toBeNull();
    expect(criarCancelamentoDeEmail(antiga).conferir(codigo)).toBeNull();
  });
});
