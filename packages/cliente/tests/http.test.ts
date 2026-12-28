import { instante } from "@app/base/tempo";
import { describe, expect, it, vi } from "vitest";
import type { Operacao } from "../dados.ts";
import { criarDadosHttp } from "../http.ts";

const operacao: Operacao = {
  contract: "sync/v1",
  command: "criarTarefa",
  operation_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12",
  entity_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13",
  observed_version: null,
  after: null,
  created_at: instante("2026-12-26T12:00:00Z"),
  changes: { title: { next: "" } },
};
const recibo = () => Response.json({ receipt: {} });

function deTamanho(bytes: number): Operacao {
  const sobra = bytes - new TextEncoder().encode(JSON.stringify(operacao)).byteLength;
  return {
    ...operacao,
    changes: { title: { next: "á".repeat(Math.floor(sobra / 2)) + "x".repeat(sobra % 2) } },
  };
}

describe("envio HTTP", () => {
  it("leva o código do pedido até a tela quando o serviço falha", async () => {
    const pedido = "00000000-0000-7000-8000-000000000001";
    const dados = criarDadosHttp("conta-sintetica", {
      buscar: async () =>
        Response.json(
          {
            request_id: pedido,
            error: { code: "indisponivel", message: "Não foi possível concluir agora." },
          },
          { status: 503 },
        ),
    });
    await expect(dados.consultar("tarefasDeHoje")).rejects.toMatchObject({
      codigo: "indisponivel",
      pedido,
      message: expect.stringContaining(pedido),
    });
  });

  it("área desligada vem sem código, para o mesmo aviso não aparecer duas vezes", async () => {
    const frase = "Tarefas está fora do ar por um tempo.";
    const dados = criarDadosHttp("conta-sintetica", {
      buscar: async () =>
        Response.json(
          {
            request_id: "00000000-0000-7000-8000-000000000002",
            error: { code: "modulo_desligado", message: frase },
          },
          { status: 503 },
        ),
    });
    await expect(dados.consultar("tarefasDeHoje")).rejects.toMatchObject({
      pedido: undefined,
      message: frase,
    });
  });

  it("mantém só o comando no ar e conserva a conta e o prazo", async () => {
    const buscar = vi.fn<typeof fetch>().mockImplementation(async () => recibo());
    const prazo = vi.spyOn(AbortSignal, "timeout");
    try {
      const dados = criarDadosHttp("conta-a", { buscar });
      await dados.consultar("tarefasDeHoje");
      await dados.enviar(operacao);

      expect(buscar.mock.calls[0]?.[1]).not.toHaveProperty("keepalive");
      expect(buscar.mock.calls[1]).toEqual([
        "/api/v1/comandos",
        expect.objectContaining({
          keepalive: true,
          signal: prazo.mock.results[1]?.value,
          headers: {
            "content-type": "application/json",
            "x-app-command": operacao.command,
            "x-app-account": "conta-a",
          },
        }),
      ]);
      expect(prazo.mock.calls).toEqual([[15000], [15000]]);
    } finally {
      prazo.mockRestore();
    }
  });

  it("soma os bytes UTF-8 dos comandos de toda a página e libera a cota após erro", async () => {
    const primeiro = Promise.withResolvers<Response>();
    const segundo = Promise.withResolvers<Response>();
    const buscar = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(primeiro.promise)
      .mockReturnValueOnce(segundo.promise)
      .mockImplementation(async () => recibo());

    const a = criarDadosHttp("conta-a", { buscar });
    const outraTela = criarDadosHttp("conta-a", { buscar });
    const emAndamento = a.enviar(deTamanho(32 * 1024));
    const tambem = outraTela.enviar(deTamanho(32 * 1024));
    await a.enviar(operacao);
    expect(buscar.mock.calls.map(([, opcoes]) => opcoes?.keepalive)).toEqual([
      true,
      true,
      undefined,
    ]);

    primeiro.reject(new Error("conexão interrompida"));
    await expect(emAndamento).rejects.toMatchObject({ codigo: "sem_resposta" });
    await a.enviar(deTamanho(32 * 1024));
    expect(buscar.mock.calls[3]?.[1]?.keepalive).toBe(true);

    segundo.resolve(recibo());
    await tambem;
    await a.enviar(deTamanho(64 * 1024 + 1));
    expect(buscar.mock.calls[4]?.[1]).not.toHaveProperty("keepalive");
    await a.enviar(deTamanho(64 * 1024));
    expect(buscar.mock.calls[5]?.[1]?.keepalive).toBe(true);
  });
});

it("cancela a consulta HTTP quando a foto deixa de estar visível", async () => {
  const buscar = vi.fn<typeof fetch>().mockImplementation(
    (_entrada, opcoes) =>
      new Promise<Response>((_resolver, recusar) =>
        opcoes?.signal?.addEventListener("abort", () => recusar(new Error("cancelada")), {
          once: true,
        }),
      ),
  );
  const dados = criarDadosHttp("conta-sintetica", { buscar });
  const controle = new AbortController();
  const pendente = dados.consultar(
    "fotoDoParticipante",
    { indice: "0" },
    { sinal: controle.signal },
  );
  controle.abort();
  await expect(pendente).rejects.toMatchObject({ codigo: "sem_resposta" });
  expect(buscar.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it("consulta com corpo por POST e conserva a conta fora do endereço", async () => {
  const buscar = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: { linhas: [] } }));
  const dados = criarDadosHttp("conta-a", { buscar });
  expect(await dados.consultarComCorpo?.("extratos/previa", { content: "c2ludGV0aWNv" })).toEqual({
    linhas: [],
  });
  expect(buscar).toHaveBeenCalledWith(
    "/api/v1/extratos/previa",
    expect.objectContaining({
      method: "POST",
      headers: { "content-type": "application/json", "x-app-account": "conta-a" },
      body: JSON.stringify({ content: "c2ludGV0aWNv" }),
    }),
  );
});

it("leva à tela a espera pedida pelo serviço", async () => {
  const dados = criarDadosHttp("conta-sintetica", {
    buscar: async () =>
      Response.json(
        { error: { code: "limite", message: "Aguarde." } },
        {
          status: 429,
          headers: { "retry-after": "3" },
        },
      ),
  });
  await expect(dados.enviar(operacao)).rejects.toMatchObject({ codigo: "limite", esperaMs: 3000 });
});

it("respeita a espera mesmo quando a resposta de limite não traz JSON", async () => {
  const dados = criarDadosHttp("conta-sintetica", {
    buscar: async () => new Response(null, { status: 429, headers: { "retry-after": "5" } }),
  });
  await expect(dados.enviar(operacao)).rejects.toMatchObject({ esperaMs: 5000 });
});

it("preserva o prazo da consulta externa mesmo quando ela pode ser cancelada", async () => {
  const buscar = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [] }));
  const prazo = vi.spyOn(AbortSignal, "timeout");
  try {
    const dados = criarDadosHttp("conta-sintetica", { buscar });
    const controle = new AbortController();
    await dados.consultar("procurarNoClickUp", { termo: "sintetico" }, { sinal: controle.signal });
    expect(prazo).toHaveBeenCalledWith(60_000);
    expect(prazo).not.toHaveBeenCalledWith(15_000);
  } finally {
    prazo.mockRestore();
  }
});

it("consulta os possíveis avisados no corpo e sem dados pessoais no endereço", async () => {
  const buscar = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ data: { responsaveis: [], acompanhantes: null } }));
  const dados = criarDadosHttp("conta-sintetica", { buscar });
  await dados.consultar("pessoasComentarioClickUp", { tarefa: "id-sintetico" });
  expect(buscar).toHaveBeenCalledWith(
    "/api/v1/consultas/pessoasComentarioClickUp",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ tarefa: "id-sintetico" }) }),
  );
});
