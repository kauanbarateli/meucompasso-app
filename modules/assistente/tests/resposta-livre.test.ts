import { describe, expect, it } from "vitest";
import { validarRespostaDaPergunta } from "../contrato.ts";

const id = "00000000-0000-4000-8000-000000000001";
const lidos = new Set([`modulo:tarefas:${id}`]);
const resposta = (mudancas: object = {}) =>
  JSON.stringify({
    texto: "Há 4 tarefas em aberto.",
    referencias: [{ fonte: "modulo:tarefas", id }],
    contagem: 4,
    ...mudancas,
  });

describe("validação da resposta livre", () => {
  it("aceita somente referência consultada e a contagem da fonte", () => {
    expect(validarRespostaDaPergunta(resposta(), lidos, 4)).toMatchObject({ contagem: 4 });
    expect(
      validarRespostaDaPergunta(
        resposta({ referencias: [{ fonte: "modulo:notas", id }] }),
        lidos,
        4,
      ),
    ).toBeNull();
    expect(validarRespostaDaPergunta(resposta({ referencias: [] }), lidos, 4)).toMatchObject({
      referencias: [],
    });
    expect(validarRespostaDaPergunta(resposta({ contagem: 5 }), lidos, 4)).toBeNull();
    expect(
      validarRespostaDaPergunta(resposta({ texto: "Você tem 5 tarefas." }), lidos, 4),
    ).toBeNull();
    expect(
      validarRespostaDaPergunta(resposta({ texto: "Você tem cinco tarefas." }), lidos, 4),
    ).toBeNull();
  });
  it("aceita até cinco propostas de dados, sem executar ação", () => {
    const proposta = { acao: "registrar", entrada: { titulo: "sintético" } };
    expect(
      validarRespostaDaPergunta(resposta({ propostas: [proposta] }), lidos, 4)?.propostas,
    ).toEqual([proposta]);
    expect(
      validarRespostaDaPergunta(resposta({ propostas: Array(6).fill(proposta) }), lidos, 4),
    ).toBeNull();
    expect(
      validarRespostaDaPergunta(
        resposta({ propostas: [{ ...proposta, entrada: "comando" }] }),
        lidos,
        4,
      ),
    ).toBeNull();
  });
  it("recusa JSON malformado e campos não esperados", () => {
    expect(validarRespostaDaPergunta("{", lidos, 4)).toBeNull();
    expect(validarRespostaDaPergunta(resposta({ comando: "excluir" }), lidos, 4)).toBeNull();
  });
});
