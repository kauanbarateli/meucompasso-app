// @vitest-environment node
import { describe, expect, it } from "vitest";
import { descreverErroDeMigracao } from "../erro-de-migracao.ts";

/** O que vai para o arquivo de registro de quem instalou: o erro inteiro, sem o que está nas linhas. */
describe("descrição de uma migração que falhou", () => {
  it("erro de estrutura leva a mensagem do banco, o código e onde", () => {
    const texto = descreverErroDeMigracao("202701010000_exemplo.sql", {
      code: "42704",
      message: 'type "nao_existe" does not exist',
      position: "25",
      routine: "typenameType",
    });

    expect(texto).toContain("202701010000_exemplo.sql");
    expect(texto).toContain('type "nao_existe" does not exist');
    expect(texto).toContain("42704");
    expect(texto).toContain("25");
  });

  it.each([
    ["23505", 'duplicate key value violates unique constraint "um_por_pessoa"'],
    ["22P02", 'invalid input syntax for type integer: "texto da pessoa"'],
    ["P0001", "a tarefa 'texto da pessoa' não serve"],
  ])("erro %s, que pode citar o que está gravado, fica sem a mensagem", (code, message) => {
    const texto = descreverErroDeMigracao("202701010000_exemplo.sql", {
      code,
      message,
      detail: "Key (email)=(texto da pessoa) already exists.",
      where: "linha com texto da pessoa",
      table: "tasks",
      constraint: "um_por_pessoa",
    });

    expect(texto).not.toContain("texto da pessoa");
    expect(texto).toContain(code);
    expect(texto).toContain("tasks");
    expect(texto).toContain("um_por_pessoa");
  });
});
