import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  ambiente.diagnosticos.length = 0;
});
afterAll(() => ambiente?.fechar());

/** Tudo o que o caminho guarda além do próprio registro. */
const guardado = async () =>
  JSON.stringify(
    await ambiente.comoAdmin(
      `SELECT to_jsonb(r)::text AS linha FROM operation_receipts r
       UNION ALL SELECT to_jsonb(c)::text FROM change_log c
       UNION ALL SELECT to_jsonb(j)::text FROM jobs j
       UNION ALL SELECT to_jsonb(n)::text FROM change_counters n`,
    ),
  );

describe("campo declarado sigiloso", () => {
  it("não entra em recibo, diário, trabalho, conflito nem diagnóstico", async () => {
    const respostas: unknown[] = [];
    const criacao = await a.comando("criarAnotacao", novaAnotacao("cofre", "MARCA-SEGREDO-1"));
    const entity_id = criacao.corpo.receipt.entity_id;
    const editar = async (seen: string, next: string) => {
      const resposta = await a.comando("editarAnotacao", {
        entity_id,
        observed_version: 1,
        changes: { secret: { seen, next } },
      });
      respostas.push(resposta.corpo);
      return resposta.corpo.receipt;
    };
    respostas.push(criacao.corpo);

    await editar("MARCA-SEGREDO-1", "MARCA-SEGREDO-2");
    const conflito = await editar("MARCA-SEGREDO-1", "MARCA-SEGREDO-3");
    const recusa = await editar("MARCA-SEGREDO-2", "MARCA-SEGREDO-".repeat(10));

    expect(conflito).toMatchObject({ result: "conflict", conflicts: [{ field: "secret" }] });
    expect(conflito.conflicts[0]).not.toHaveProperty("current");
    expect(recusa).toMatchObject({ result: "rejected", code: "invalido" });
    expect(await guardado()).not.toContain("MARCA-SEGREDO");
    expect(JSON.stringify(respostas)).not.toContain("MARCA-SEGREDO");
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("MARCA-SEGREDO");
  });

  it("o campo comum traz o valor atual no mesmo conflito", async () => {
    const criacao = await a.comando("criarAnotacao", novaAnotacao("antes", "x"));

    const resposta = await a.comando("editarAnotacao", {
      entity_id: criacao.corpo.receipt.entity_id,
      observed_version: 1,
      changes: { label: { seen: "outro", next: "novo" }, secret: { seen: "outro", next: "y" } },
    });

    expect(resposta.corpo.receipt.conflicts).toEqual([
      { field: "label", current: "antes" },
      { field: "secret" },
    ]);
  });
});

describe("diagnóstico", () => {
  it("traz código, canal e duração, sem título nem identificador da pessoa", async () => {
    await a.comando("criarAnotacao", novaAnotacao("MARCA-TITULO"));
    await a.consulta("listaDeAnotacoes");
    await a.consulta("consultaInventada", { q: "MARCA-TITULO" });
    await a.comando("MARCATITULO", { changes: { label: { next: "MARCA-TITULO" } } });
    // Erro do banco cuja mensagem repete o valor, como uma violação de restrição faz.
    await ambiente.comoAdmin(`
      CREATE FUNCTION leak() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'valor %', NEW.label USING ERRCODE = '23514'; END $$;
      CREATE TRIGGER leak BEFORE INSERT ON test_notes FOR EACH ROW EXECUTE FUNCTION leak();
    `);
    try {
      expect((await a.comando("criarAnotacao", novaAnotacao("MARCA-TITULO"))).status).toBe(503);
    } finally {
      await ambiente.comoAdmin("DROP TRIGGER leak ON test_notes; DROP FUNCTION leak");
    }

    const texto = JSON.stringify(ambiente.diagnosticos);
    expect(texto).not.toMatch(/MARCA-?TITULO/);
    expect(texto).not.toContain(a.titular);
    expect(texto).not.toContain("exemplo.invalid");
    expect(texto).not.toContain(a.cookie.split("=")[1]);
    expect(ambiente.diagnosticos).toEqual([
      expect.objectContaining({
        evento: "comando",
        nome: "criarAnotacao",
        canal: "web",
        codigo: "applied",
      }),
      expect.objectContaining({ evento: "consulta", nome: "listaDeAnotacoes", codigo: "ok" }),
      expect.objectContaining({ nome: null, codigo: "nao_encontrado" }),
      expect.objectContaining({ nome: null, codigo: "invalido" }),
      expect.objectContaining({
        codigo: "indisponivel",
        falha: { tipo: "DatabaseError", sqlstate: "23514" },
      }),
    ]);
    for (const registro of ambiente.diagnosticos) {
      expect(registro.duracao_ms).toBeGreaterThanOrEqual(0);
      expect(registro.request_id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});
