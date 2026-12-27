import { describe, expect, it } from "vitest";
import { juntarConvites, type OrigemDeConvite } from "../dominio.ts";

const convite = {
  conexao: "conta-a",
  evento: "evento-a",
  identificadorDaReuniao: "reuniao-sintetica",
  ocorrenciaOriginal: "2026-10-01T12:00:00.000Z",
  cancelado: false,
  resposta: "talvez",
} satisfies OrigemDeConvite;

describe("junção de convites da Agenda", () => {
  it("junta a mesma reunião e ocorrência, conservando as duas respostas", () => {
    const b = { ...convite, conexao: "conta-b", evento: "evento-b", resposta: "aceito" } as const;
    expect(juntarConvites([convite, b])).toEqual([{ origens: [convite, b], resposta: "aceito" }]);
  });

  it("mantém reuniões com mesmo título e horário quando os identificadores são diferentes", () => {
    const a = { ...convite, titulo: "Encontro", inicio: "2026-10-01T12:00:00.000Z" };
    const b = { ...a, conexao: "conta-b", identificadorDaReuniao: "outra-reuniao" };
    expect(juntarConvites([a, b])).toEqual([
      { origens: [a], resposta: "talvez" },
      { origens: [b], resposta: "talvez" },
    ]);
  });

  it("mantém separados identificadores ou ocorrências diferentes e identificadores vazios", () => {
    const diferentes = [
      convite,
      { ...convite, evento: "outra-reuniao", identificadorDaReuniao: "outra" },
      { ...convite, evento: "outra-ocorrencia", ocorrenciaOriginal: "2026-10-02T12:00:00.000Z" },
      { ...convite, evento: "sem-id-1", identificadorDaReuniao: "" },
      { ...convite, evento: "sem-id-2", identificadorDaReuniao: "" },
      { ...convite, evento: "sem-ocorrencia", ocorrenciaOriginal: null },
    ];
    expect(juntarConvites(diferentes)).toHaveLength(6);
  });

  it("mantém a ocorrência movida pela identidade original e ignora só a origem cancelada", () => {
    const movida = { ...convite, conexao: "conta-b", evento: "movida" };
    const cancelada = { ...convite, conexao: "conta-c", evento: "cancelada", cancelado: true };
    expect(juntarConvites([convite, movida, cancelada])).toEqual([
      { origens: [convite, movida], resposta: "talvez" },
    ]);
  });

  it("mantém somente os dados das origens entregues à regra", () => {
    const visivel = { ...convite, local: "Local da conta A" };
    const oculta = { ...convite, conexao: "conta-b", local: "Local da conta B" };
    expect(juntarConvites([visivel, oculta])[0]?.origens).toHaveLength(2);
    expect(juntarConvites([visivel])[0]?.origens).toEqual([visivel]);
  });

  it("conserva recusados e usa a resposta mais firme entre as origens visíveis", () => {
    const recusado = { ...convite, resposta: "recusado" } as const;
    const semResposta = { ...convite, conexao: "conta-b", resposta: "sem_resposta" } as const;
    expect(juntarConvites([recusado])[0]?.resposta).toBe("recusado");
    expect(juntarConvites([recusado, semResposta])[0]?.resposta).toBe("sem_resposta");
    expect(juntarConvites([semResposta, convite])[0]?.resposta).toBe("talvez");
  });
});

describe("detalhe do convite", () => {
  it("oferece somente links HTTPS sem credenciais e mostra o domínio", async () => {
    const { linkSeguroDaReuniao } = await import("../dominio.ts");
    expect(linkSeguroDaReuniao("https://reuniao.exemplo.invalid/sala")).toEqual({
      endereco: "https://reuniao.exemplo.invalid/sala",
      dominio: "reuniao.exemplo.invalid",
    });
    for (const endereco of [
      null,
      "",
      "http://exemplo.invalid",
      "javascript:alert(1)",
      "https://pessoa:senha@exemplo.invalid/",
      "não é endereço",
    ]) {
      expect(linkSeguroDaReuniao(endereco)).toBeNull();
    }
  });

  it("classifica por presença de outras pessoas sem adivinhar trabalho ou estudo", async () => {
    const { categoriaInicialDoConvite } = await import("../dominio.ts");
    expect(categoriaInicialDoConvite(true)).toBe("meetings");
    expect(categoriaInicialDoConvite(false)).toBe("personal");
  });
});
