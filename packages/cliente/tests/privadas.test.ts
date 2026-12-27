import { instante } from "@app/base/tempo";
import { expect, it, vi } from "vitest";
import { criarOperacoesPrivadasHttp } from "../privadas.ts";

it("envia a operação privada por POST e mantém a entrada no corpo", async () => {
  const buscar = vi.fn(async () => Response.json({ data: { resposta: "sintética" } }));
  const porta = criarOperacoesPrivadasHttp("conta-sintetica", buscar as typeof fetch);
  expect(await porta.executar("abrirSintetico", { prova: "marcador-sintetico" })).toEqual({
    data: { resposta: "sintética" },
  });
  const [url, opcoes] = buscar.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe("/api/v1/privadas/abrirSintetico");
  expect(url).not.toContain("marcador-sintetico");
  expect(opcoes.method).toBe("POST");
  expect(JSON.parse(String(opcoes.body))).toEqual({ prova: "marcador-sintetico" });
  expect(opcoes.headers).toMatchObject({ "x-app-account": "conta-sintetica" });
});

it("entrega o passe da resposta sem colocá-lo na URL", async () => {
  const buscar = vi.fn(async () =>
    Response.json({ data: { aberta: true }, authorization: "passe-sintetico" }),
  );
  const porta = criarOperacoesPrivadasHttp("conta-sintetica", buscar as typeof fetch);
  expect(await porta.executar("abrirSintetico", { proof: "prova-sintetica" })).toEqual({
    data: { aberta: true },
    authorization: "passe-sintetico",
  });
  expect(String((buscar.mock.calls[0] as unknown as [string])[0])).not.toContain("passe-sintetico");
});

it("usa a ponte do Mac sem enviar prova ou passe pela URL nem pela fila local", async () => {
  const { criarOperacoesPrivadas } = await import("../privadas.ts");
  const buscar = vi.fn();
  const passe = "A".repeat(43);
  const mensagens: unknown[] = [];
  const canal = {
    async postMessage(mensagem: unknown) {
      mensagens.push(mensagem);
      const tipo = (mensagem as { type: string }).type;
      return tipo === "privada"
        ? {
            contract: "ponte-mac/v1",
            ok: true,
            data: { data: { aberto: true }, authorization: passe },
          }
        : { contract: "ponte-mac/v1", ok: true, receipt: { result: "applied", version: 1 } };
    },
  };
  const porta = criarOperacoesPrivadas("conta-sintetica", buscar as typeof fetch, canal);
  expect(await porta.executar("abrirSintetico", { proof: "prova-sintetica" })).toEqual({
    data: { aberto: true },
    authorization: passe,
  });
  const operacao = {
    contract: "sync/v1" as const,
    command: "criarSintetico",
    operation_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a11",
    entity_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12",
    observed_version: null,
    after: null,
    changes: { envelope: { next: "cifra-sintetica" } },
    created_at: instante("2026-03-16T14:02:11.000Z"),
    authorization: passe,
  };
  expect(await porta.enviar(operacao)).toMatchObject({ result: "applied" });
  const { authorization: _passe, ...semPasse } = operacao;
  expect(await porta.enviar(semPasse)).toMatchObject({ result: "applied" });
  expect(mensagens).toEqual([
    {
      contract: "ponte-mac/v1",
      type: "privada",
      name: "abrirSintetico",
      input: { proof: "prova-sintetica" },
    },
    { contract: "ponte-mac/v1", type: "enviarPrivado", operation: operacao },
    { contract: "ponte-mac/v1", type: "enviarPrivado", operation: semPasse },
  ]);
  expect(buscar).not.toHaveBeenCalled();
});

it("o bloqueio ao sair mantém o POST em andamento depois de descarregar a página", async () => {
  const buscar = vi.fn(async () => Response.json({ data: { bloqueado: true } }));
  const porta = criarOperacoesPrivadasHttp("conta-sintetica", buscar as typeof fetch);
  await porta.executar("bloquearCofre", { authorization: "passe-sintetico" }, { keepalive: true });
  const [, opcoes] = buscar.mock.calls[0] as unknown as [string, RequestInit];
  expect(opcoes.keepalive).toBe(true);
  expect(opcoes.method).toBe("POST");
});
