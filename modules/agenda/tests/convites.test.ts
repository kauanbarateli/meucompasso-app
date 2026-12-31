import { type Fuso, instante } from "@app/base/tempo";
import { describe, expect, it } from "vitest";
import {
  compromissosDosConvites,
  type EventoDeConta,
  juntarConvites,
  type OrigemDeConvite,
} from "../dominio.ts";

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

describe("compromissos a partir dos convites", () => {
  const ponto = (instante: string) => ({ dia: null, instante, fuso: "America/Sao_Paulo" });
  const evento = (mudancas: Partial<EventoDeConta> = {}): EventoDeConta => ({
    conexao: "conta-a",
    calendario: "principal",
    externo: "evento",
    identificadorDaReuniao: "reuniao@sintetico.invalid",
    titulo: "Semanal",
    cancelado: false,
    resposta: "accepted",
    inicio: ponto("2026-03-03T10:00:00-03:00"),
    fim: ponto("2026-03-03T11:00:00-03:00"),
    serie: null,
    original: null,
    regras: ["RRULE:FREQ=WEEKLY"],
    mudadoEm: "2026-03-01T00:00:00.000Z",
    ...mudancas,
  });
  const janela = {
    desde: instante("2026-03-09T00:00:00Z"),
    ate: instante("2026-03-12T00:00:00Z"),
    fusoDaConta: "America/Sao_Paulo" as Fuso,
  };
  const comecos = (eventos: EventoDeConta[]) =>
    compromissosDosConvites(eventos, janela).map(({ inicio }) => inicio);

  it("a ocorrência de uma série em duas contas é um compromisso só", () => {
    const outra = evento({ conexao: "conta-b", calendario: "outro", externo: "copia" });
    expect(comecos([evento(), outra])).toEqual(["2026-03-10T13:00:00.000Z"]);
  });

  it("a instância remarcada vale no lugar da original, e a cancelada tira a ocorrência", () => {
    const instancia = evento({
      externo: "evento_20260310",
      regras: [],
      serie: "evento",
      original: ponto("2026-03-10T10:00:00-03:00"),
      inicio: ponto("2026-03-10T11:00:00-03:00"),
      mudadoEm: "2026-03-05T00:00:00.000Z",
    });
    expect(comecos([evento(), instancia])).toEqual(["2026-03-10T14:00:00.000Z"]);
    expect(comecos([evento(), { ...instancia, cancelado: true }])).toEqual([]);
  });

  it("some a recusada em todas as contas, e fica a aceita em uma delas", () => {
    const recusada = evento({ resposta: "declined" });
    expect(comecos([recusada])).toEqual([]);
    expect(comecos([recusada, evento({ calendario: "outro", externo: "copia" })])).toHaveLength(1);
  });
});

describe("ocorrências para transcrição", () => {
  it("preserva a identidade original da ocorrência movida e separa calendários", async () => {
    const { ocorrenciasParaTranscricao } = await import("../dominio.ts");
    const ponto = (momento: string) => ({ dia: null, instante: momento, fuso: "UTC" });
    const evento: EventoDeConta = {
      conexao: "conexao-a",
      calendario: "calendario-a",
      externo: "evento-movido",
      identificadorDaReuniao: "convite-igual",
      titulo: "Sintético",
      cancelado: false,
      resposta: "accepted",
      inicio: ponto("2026-10-01T13:00:00.000Z"),
      fim: ponto("2026-10-01T14:00:00.000Z"),
      serie: "serie-a",
      original: ponto("2026-10-01T12:00:00.000Z"),
      regras: [],
      mudadoEm: "versao-1",
    };
    const janela = {
      desde: instante("2026-10-01T11:00:00.000Z"),
      ate: instante("2026-10-01T15:00:00.000Z"),
      fusoDaConta: "UTC" as Fuso,
    };
    const resultado = ocorrenciasParaTranscricao(
      [evento, { ...evento, calendario: "calendario-b" }],
      janela,
    );
    expect(resultado).toHaveLength(2);
    expect(resultado[0]).toMatchObject({
      calendario: "calendario-a",
      chave: JSON.stringify(["serie-a", "2026-10-01T12:00:00.000Z"]),
      versao: "versao-1",
    });
    expect(resultado[1]).toMatchObject({ calendario: "calendario-b" });
    expect(ocorrenciasParaTranscricao([{ ...evento, cancelado: true }], janela)).toEqual([]);
    expect(() =>
      ocorrenciasParaTranscricao(
        [{ ...evento, serie: null, original: null, regras: ["RRULE:FREQ=DESCONHECIDA"] }],
        janela,
      ),
    ).toThrow("Não foi possível conferir a série do calendário.");
  });
});
