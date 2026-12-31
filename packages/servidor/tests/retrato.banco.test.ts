import { afterAll, beforeAll, expect, it } from "vitest";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Awaited<ReturnType<typeof abrirAnotacoes>>;

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

it("o retrato de A conserva as linhas e segue as políticas por titular durante uma mudança", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  for (const [pessoa, titulo] of [
    [a, "Original de A"],
    [b, "De B"],
  ] as const) {
    const resposta = await pessoa.comando("criarAnotacao", novaAnotacao(titulo));
    expect(resposta.corpo.receipt.result).toBe("applied");
  }

  await ambiente.banco.comoPessoa(
    a.titular,
    async (banco) => {
      expect(await banco.selectFrom("test_notes").select("label").execute()).toEqual([
        { label: "Original de A" },
      ]);

      const resposta = await a.comando("criarAnotacao", novaAnotacao("Nova de A"));
      expect(resposta.corpo.receipt.result).toBe("applied");
      expect(await banco.selectFrom("test_notes").select("label").execute()).toEqual([
        { label: "Original de A" },
      ]);
    },
    { retrato: true },
  );

  await ambiente.banco.comoPessoa(
    b.titular,
    async (banco) => {
      expect(await banco.selectFrom("test_notes").select("label").execute()).toEqual([
        { label: "De B" },
      ]);
    },
    { retrato: true },
  );
  const depois = await a.consulta("listaDeAnotacoes");
  expect(depois.corpo.data.anotacoes).toEqual(
    expect.arrayContaining(["Original de A", "Nova de A"]),
  );
});

it("o banco recusa gravação dentro do retrato", async () => {
  const a = await ambiente.pessoa();
  await expect(
    ambiente.banco.comoPessoa(a.titular, (banco) => banco.deleteFrom("test_notes").execute(), {
      retrato: true,
    }),
  ).rejects.toMatchObject({ code: "25006" });
});
