import { criarBanco } from "@app/servidor/banco";
import { obterChaveDeRede } from "@app/servidor/limites-de-abuso";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA } from "../servidor/montagem.ts";
import { origemDeRede } from "../servidor/origem-de-rede.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [], conta: CONTA });
});
afterAll(() => ambiente?.fechar());

it("duas instâncias compartilham a chave diária e descartam a chave antiga", async () => {
  const outro = criarBanco(ambiente.configuracao("app_service"));
  try {
    const [a, b] = await Promise.all([
      obterChaveDeRede(ambiente.banco.conexoes),
      obterChaveDeRede(outro.conexoes),
    ]);
    expect(a.dia).toBe(b.dia);
    expect(a.chave).toHaveLength(32);
    expect(a.chave.equals(b.chave)).toBe(true);
    const headers = new Headers({ "x-rede": "203.0.113.7" });
    const resumo = origemDeRede(headers, "x-rede", a.chave, a.dia);
    expect(origemDeRede(headers, "x-rede", b.chave, b.dia)).toBe(resumo);
    await ambiente.comoAdmin(
      "UPDATE identity.daily_network_key SET key_day = (now() AT TIME ZONE 'UTC')::date - 2",
    );
    const nova = await obterChaveDeRede(outro.conexoes);
    expect(nova.chave.equals(a.chave)).toBe(false);
    expect(origemDeRede(headers, "x-rede", nova.chave, nova.dia)).not.toBe(resumo);
    expect(
      await ambiente.comoAdmin(
        "SELECT 1 FROM identity.daily_network_key WHERE key_day < (now() AT TIME ZONE 'UTC')::date - 1",
      ),
    ).toEqual([]);
  } finally {
    await outro.fechar();
  }
});

it("a pessoa e o executor não leem a chave", async () => {
  const pessoa = await ambiente.pessoa();
  await obterChaveDeRede(ambiente.banco.conexoes);
  await expect(
    ambiente.banco.comoPessoa(pessoa.titular, (tx) =>
      sql`SELECT secret FROM identity.daily_network_key`.execute(tx),
    ),
  ).rejects.toThrow();
  await expect(
    ambiente.banco.comoExecutor((tx) =>
      sql`SELECT secret FROM identity.daily_network_key`.execute(tx),
    ),
  ).rejects.toThrow();
  await ambiente.comoAdmin(
    "INSERT INTO identity.daily_network_key (key_day, secret) VALUES ((now() AT TIME ZONE 'UTC')::date - 3, decode(repeat('aa', 32), 'hex'))",
  );
  const segredo = Buffer.alloc(32, 0xdd);
  const erro = await ambiente.banco.conexoes
    .query(
      "INSERT INTO identity.daily_network_key (key_day, secret) VALUES (CURRENT_DATE + 1, $1)",
      [segredo],
    )
    .then(
      () => null,
      (falha: Error) => falha,
    );
  expect(erro).toBeInstanceOf(Error);
  expect(String(erro)).not.toContain(segredo.toString("hex"));
  expect((erro as Error & { detail?: string }).detail ?? "").not.toContain(segredo.toString("hex"));
  const limpeza = await ambiente.banco.comoExecutor((tx) =>
    sql<{ total: string }>`SELECT identity.discard_expired_network_keys() AS total`.execute(tx),
  );
  expect(Number(limpeza.rows[0]?.total)).toBe(1);
});

it("uma falha do banco não devolve a chave diária nem o detalhe interno", async () => {
  await ambiente.comoAdmin(`
    CREATE FUNCTION public.falha_chave_sintetica() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'falha sintética' USING DETAIL = 'MARCADOR-' || encode(NEW.secret, 'hex');
    END;
    $$;
    CREATE TRIGGER falha_chave_sintetica BEFORE INSERT ON identity.daily_network_key
      FOR EACH ROW EXECUTE FUNCTION public.falha_chave_sintetica()`);
  try {
    const erro = await obterChaveDeRede(ambiente.banco.conexoes).then(
      () => null,
      (falha: Error & { detail?: string; where?: string }) => falha,
    );
    expect(erro).toBeInstanceOf(Error);
    expect(
      JSON.stringify({ mensagem: erro?.message, detalhe: erro?.detail, contexto: erro?.where }),
    ).not.toContain("MARCADOR-");
  } finally {
    await ambiente.comoAdmin(`
      DROP TRIGGER falha_chave_sintetica ON identity.daily_network_key;
      DROP FUNCTION public.falha_chave_sintetica()`);
  }
});
