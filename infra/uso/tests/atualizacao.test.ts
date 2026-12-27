import { describe, expect, it } from "vitest";
import { type Troca, trocar } from "../atualizacao.ts";

/** Um ambiente de mentira: o que foi ligado, e o que o banco diz que já aplicou. */
function ambiente({
  copia = () => {},
  migracao = "confirma" as "confirma" | "desfaz" | "sem novas" | "confirma e cai",
  falhasDaNova = 0,
  bancoMudo = false,
} = {}) {
  const passos: string[] = [];
  let banco = "001";
  let falhas = falhasDaNova;
  const troca: Troca = {
    async copiar() {
      copia();
      return "/pasta/copias/agora.dump";
    },
    async aplicadas() {
      if (bancoMudo && passos.includes("migrar")) throw new Error("banco fora");
      return banco;
    },
    async migrar() {
      passos.push("migrar");
      if (migracao === "desfaz") throw new Error("division by zero");
      if (migracao !== "sem novas") banco = "001,002";
      if (migracao === "confirma e cai") throw new Error("conexão caiu depois de confirmar");
    },
    async ligarNova() {
      passos.push("nova");
      if (falhas-- > 0) throw new Error("O serviço não respondeu.");
    },
    async voltarAntiga() {
      passos.push("antiga");
    },
    marcar: (versao) => void passos.push(`marca ${versao}`),
    comoVoltar: (caminho) => `voltar de ${caminho}`,
  };
  return { troca, passos };
}

const erroDe = (troca: Troca) =>
  trocar(troca).then(
    () => "",
    (erro: Error) => erro.message,
  );

describe("atualizar o ambiente de uso", () => {
  it("copia, marca a nova, migra e liga a nova", async () => {
    const { troca, passos } = ambiente();
    await expect(trocar(troca)).resolves.toBe("/pasta/copias/agora.dump");
    expect(passos).toEqual(["marca nova", "migrar", "nova"]);
  });

  it("devolve a antiga quando a cópia falha", async () => {
    const { troca, passos } = ambiente({
      copia: () => {
        throw new Error("disco cheio");
      },
    });
    expect(await erroDe(troca)).toContain("o banco não mudou; a anterior está no ar");
    expect(passos).toEqual(["marca antiga", "antiga"]);
  });

  it("devolve a antiga quando a migração se desfaz", async () => {
    const { troca, passos } = ambiente({ migracao: "desfaz" });
    const erro = await erroDe(troca);
    expect(erro).toContain("o banco não mudou; a anterior está no ar");
    expect(erro).toContain("division by zero");
    expect(passos).toEqual(["marca nova", "migrar", "marca antiga", "antiga"]);
  });

  it("depois de confirmada, tenta a nova outra vez e fica nela", async () => {
    const { troca, passos } = ambiente({ falhasDaNova: 1 });
    expect(await erroDe(troca)).toBe("");
    expect(passos).toEqual(["marca nova", "migrar", "nova", "nova"]);
  });

  it("depois de confirmada, nunca liga a antiga: deixa parado e diz como voltar", async () => {
    const { troca, passos } = ambiente({ falhasDaNova: 2 });
    const erro = await erroDe(troca);
    expect(erro).toContain("O banco já está na versão nova");
    expect(erro).toContain("/pasta/copias/agora.dump");
    expect(erro).toContain("voltar de /pasta/copias/agora.dump");
    expect(erro).not.toContain("a anterior está no ar");
    expect(passos).toEqual(["marca nova", "migrar", "nova", "nova"]);
  });

  it("acredita no banco, e não no lugar onde o erro apareceu", async () => {
    const { troca, passos } = ambiente({ migracao: "confirma e cai" });
    expect(await erroDe(troca)).toBe("");
    expect(passos).toEqual(["marca nova", "migrar", "nova"]);
  });

  it("sem migração nova, a antiga volta: o banco é o mesmo", async () => {
    const { troca, passos } = ambiente({ migracao: "sem novas", falhasDaNova: 1 });
    expect(await erroDe(troca)).toContain("o banco não mudou");
    expect(passos).toEqual(["marca nova", "migrar", "nova", "marca antiga", "antiga"]);
  });

  it("sem resposta do banco, não liga versão nenhuma", async () => {
    const { troca, passos } = ambiente({ migracao: "desfaz", bancoMudo: true });
    const erro = await erroDe(troca);
    expect(erro).toContain("Não deu para saber se a migração entrou");
    expect(erro).toContain("voltar de");
    expect(passos).toEqual(["marca nova", "migrar"]);
  });
});
