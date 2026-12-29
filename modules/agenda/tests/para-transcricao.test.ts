import type { Contexto } from "@app/servidor/modulo";
import { describe, expect, it, vi } from "vitest";
import { ocorrenciaAutorizadaParaTranscricao } from "../servidor.ts";

const contexto = { titular: "conta-a" } as Contexto;
const identificador = { calendario: "calendario-a", ocorrencia: "original-a" };

describe("porta da Agenda para transcrição", () => {
  it("confirma a ocorrência autorizada com sua versão e sem devolver seus dados", async () => {
    const versaoDaOcorrencia = vi.fn().mockResolvedValue("versao-1");
    const resultado = await ocorrenciaAutorizadaParaTranscricao(contexto, identificador, {
      calendarioAutorizado: async () => true,
      versaoDaOcorrencia,
    });
    expect(resultado).toEqual({ existe: true, versao: "versao-1" });
    expect(versaoDaOcorrencia).toHaveBeenCalledWith(contexto, identificador);
  });
  it("nega sem consultar o evento quando a regra não autoriza o calendário", async () => {
    const versaoDaOcorrencia = vi.fn().mockResolvedValue("versao-1");
    const resultado = await ocorrenciaAutorizadaParaTranscricao(contexto, identificador, {
      calendarioAutorizado: async () => false,
      versaoDaOcorrencia,
    });
    expect(resultado).toEqual({ existe: false, versao: null });
    expect(versaoDaOcorrencia).not.toHaveBeenCalled();
  });
  it("recusa ocorrência ausente ou removida", async () => {
    expect(
      await ocorrenciaAutorizadaParaTranscricao(contexto, identificador, {
        calendarioAutorizado: async () => true,
        versaoDaOcorrencia: async () => null,
      }),
    ).toEqual({ existe: false, versao: null });
  });
});
