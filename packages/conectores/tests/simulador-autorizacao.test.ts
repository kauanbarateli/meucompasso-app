/** O simulador tem de ser tão exigente quanto um provedor: é contra ele que as regras provam. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { criarProvedorSimulado } from "../simulador-autorizacao.ts";

const RETORNO = "http://localhost:3000/api/conexoes/exemplo/retorno";
const conta = { id: "conta-1", rotulo: "Conta sintética" };
const sinal = () => AbortSignal.timeout(1000);
const desafioDe = (verificador: string) =>
  createHash("sha256").update(verificador).digest("base64url");

function autorizar(verificador = "v".repeat(43), escopos = ["ler", "escrever"]) {
  const provedor = criarProvedorSimulado({ endereco: "http://provedor.invalid/autorizar" });
  const endereco = provedor.enderecoDeAutorizacao({
    estado: "estado",
    desafio: desafioDe(verificador),
    retorno: RETORNO,
    escopos,
  });
  return { provedor, endereco };
}
const codigoDe = (volta: string) => new URL(volta).searchParams.get("code") as string;

describe("provedor simulado", () => {
  it("só troca o código uma vez, com o verificador e o retorno do pedido", async () => {
    const { provedor, endereco } = autorizar("certo".repeat(9));
    const trocar = (verificador: string, codigo: string, retorno = RETORNO) =>
      provedor.trocar({ codigo, verificador, retorno }, sinal());

    for (const [verificador, retorno] of [
      ["errado".repeat(8), RETORNO],
      ["certo".repeat(9), "http://outro.invalid/retorno"],
    ] as const) {
      const codigo = codigoDe(provedor.decidir(endereco, { conta }));
      expect(await trocar(verificador, codigo, retorno)).toEqual({ situacao: "recusado" });
    }
    const codigo = codigoDe(provedor.decidir(endereco, { conta }));
    expect(await trocar("certo".repeat(9), codigo)).toMatchObject({ situacao: "concedido" });
    expect(await trocar("certo".repeat(9), codigo)).toEqual({ situacao: "recusado" });
  });

  it("concede só o que foi pedido e a pessoa deixou", async () => {
    const { provedor, endereco } = autorizar();
    const volta = provedor.decidir(endereco, { conta, escopos: ["ler", "outro"] });

    const concedido = await provedor.trocar(
      { codigo: codigoDe(volta), verificador: "v".repeat(43), retorno: RETORNO },
      sinal(),
    );
    expect(concedido).toMatchObject({ escopos: ["ler"], identidade: conta });
  });

  it("recusar volta sem código", () => {
    const { provedor, endereco } = autorizar();
    const volta = new URL(provedor.decidir(endereco, "recusar"));
    expect(volta.searchParams.get("error")).toBe("access_denied");
    expect(volta.searchParams.has("code")).toBe(false);
  });
});
