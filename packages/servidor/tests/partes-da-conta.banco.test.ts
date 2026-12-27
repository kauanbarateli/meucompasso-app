import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import type { Kysely } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Contexto, parteDaContaPorId } from "../modulo.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

interface Tabelas {
  test_notes: { owner_id: Id; id: Id; label: string };
}

const anotacoes = parteDaContaPorId("anotacoes", ({ banco, titular }: Contexto) =>
  (banco as unknown as Kysely<Tabelas>)
    .selectFrom("test_notes")
    .select(["id", "label"])
    .where("owner_id", "=", titular),
);

let ambiente: Awaited<ReturnType<typeof abrirAnotacoes>>;

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

it("conta e pagina um tipo de registro do módulo sem incluir outra conta nem repetir a linha de corte", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();

  for (const [pessoa, titulo] of [
    [a, "Primeira"],
    [b, "Privada de B"],
    [a, "Segunda"],
    [a, "Terceira"],
  ] as const) {
    ambiente.relogio.avancar(1);
    const resposta = await pessoa.comando("criarAnotacao", novaAnotacao(titulo));
    expect(resposta.corpo.receipt.result).toBe("applied");
  }

  await ambiente.banco.lerComoPessoa(a.titular, async (banco) => {
    const contexto = {
      banco,
      titular: a.titular,
      fuso: fuso("America/Fortaleza"),
      agora: ambiente.relogio.agora(),
    };
    expect(await anotacoes.contar(contexto)).toBe(3);
    const primeira = await anotacoes.ler(contexto, null, 2);
    expect(primeira.linhas.map((linha) => linha.label)).toEqual(["Primeira", "Segunda"]);
    expect(primeira.depois).toBe(primeira.linhas[1]?.id);
    const ultima = await anotacoes.ler(contexto, primeira.depois, 2);
    expect(ultima.linhas.map((linha) => linha.label)).toEqual(["Terceira"]);
    expect(ultima.depois).toBeNull();
  });
});
