import { describe, expect, it } from "vitest";
import { depoisDaPergunta, fontesDaResposta } from "../lib/situacao-da-pergunta.ts";

describe("o que a tela faz com a volta da pergunta livre", () => {
  it("mostra a resposta gravada agora ou antes, sem perguntar de novo", () => {
    expect(depoisDaPergunta("gravado")).toEqual({ tipo: "respondida" });
    expect(depoisDaPergunta("respondida")).toEqual({ tipo: "respondida" });
  });

  it("enquanto prepara, conserva o mesmo pedido", () => {
    expect(depoisDaPergunta("preparando")).toEqual({ tipo: "preparando" });
  });

  it("diz por que não respondeu", () => {
    expect(depoisDaPergunta("teto_atingido")).toEqual({
      tipo: "aviso",
      texto: "O limite mensal foi atingido. Você pode continuar usando as outras áreas.",
    });
    expect(depoisDaPergunta("sem_fontes")).toEqual({
      tipo: "aviso",
      texto: "Não há fonte autorizada para responder.",
    });
    expect(depoisDaPergunta("provedor_indisponivel")).toEqual({
      tipo: "aviso",
      texto: "Não consegui responder agora.",
    });
  });

  it("nomeia as fontes pela área e usa o destino quando o serviço o manda", () => {
    const id = "01890000-0000-7000-8000-000000000001";
    expect(
      fontesDaResposta([
        { fonte: "modulo:tarefas", id },
        { fonte: "modulo:tarefas", id: "01890000-0000-7000-8000-000000000002" },
        { fonte: "modulo:notas", id, titulo: "Plano", destino: "/notas/1" },
        { fonte: "conexao:01890000-0000-7000-8000-000000000003", id },
      ]),
    ).toEqual([
      { chave: "Tarefas", nome: "Tarefas", destino: null },
      { chave: "/notas/1", nome: "Plano", destino: "/notas/1" },
      { chave: "Conta conectada", nome: "Conta conectada", destino: null },
    ]);
  });
});
