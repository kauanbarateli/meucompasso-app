/** A conferência de versão acontece antes da sessão: nada aqui chega a um banco. */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { instante } from "@app/base/tempo";
import { describe, expect, it, vi } from "vitest";
import { criarApi, type FontesDaApi, recusarPorVersao } from "../api.ts";
import { criarApiDeArquivos } from "../arquivos.ts";

const MINIMAS = { app: "0.9.0", contrato: 2 };
const ORIGEM = "http://localhost:3000";

const intocavel = new Proxy({} as FontesDaApi["banco"], {
  get: () => {
    throw new Error("A recusa por versão tem de vir antes do banco.");
  },
});

function api(sessaoDe = vi.fn(async () => null)) {
  const relogio = { agora: () => instante("2026-03-16T12:00:00Z") };
  const fontes: FontesDaApi = {
    banco: intocavel,
    sessoes: { sessaoDe },
    conta: { ler: async () => null },
    modulos: [],
    relogio,
    ids: criarGeradorDeIds({ relogio, preencherComAleatorios: () => {} }),
    origem: ORIGEM,
    chave: "c".repeat(32),
    registrar: () => {},
    versoesMinimas: MINIMAS,
  };
  return {
    sessaoDe,
    tratar: criarApi(fontes).tratar,
    tratarArquivo: criarApiDeArquivos(fontes).tratar,
  };
}

it("a versão do app é conferida também na API nativa de arquivos", async () => {
  const { tratarArquivo, sessaoDe } = api();
  for (const caminho of ["pedir", "finalizar"]) {
    const resposta = await tratarArquivo(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: versoes("0.8.0", "2"),
      }),
    );
    expect(resposta.status).toBe(426);
    expect(await resposta.json()).toMatchObject({ error: { code: "app_desatualizado" } });
  }
  expect(sessaoDe).not.toHaveBeenCalled();
});

const pedido = (cabecalhos: Record<string, string>, caminho = "/api/v1/consultas/qualquer") =>
  new Request(`${ORIGEM}${caminho}`, { headers: cabecalhos });
const versoes = (app: string, contrato: string) => ({
  "x-app-version": app,
  "x-app-contract": contrato,
});

async function responder(cabecalhos: Record<string, string>, caminho?: string) {
  const { tratar, sessaoDe } = api();
  const resposta = await tratar(pedido(cabecalhos, caminho));
  const corpo = (await resposta.json()) as { error?: { code: string; message: string } };
  return { status: resposta.status, codigo: corpo.error?.code, corpo, sessaoDe };
}

describe("versão mínima", () => {
  it.each([
    ["igual", "0.9.0", "2"],
    ["acima", "0.9.1", "3"],
    ["0.10.0 é maior que 0.9.0", "0.10.0", "2"],
    ["maior na primeira parte", "1.0.0", "2"],
  ])("deixa seguir: %s", async (_caso, app, contrato) => {
    const { status, codigo, sessaoDe } = await responder(versoes(app, contrato));
    expect([status, codigo]).toEqual([401, "sem_sessao"]);
    expect(sessaoDe).toHaveBeenCalled();
  });

  it.each([
    ["app abaixo", "0.8.9", "2"],
    ["contrato abaixo", "0.9.0", "1"],
  ])("responde app_desatualizado, sem recibo: %s", async (_caso, app, contrato) => {
    for (const caminho of ["/api/v1/consultas/qualquer", "/api/v1/comandos", "/api/v1/outra"]) {
      const { status, corpo, sessaoDe } = await responder(versoes(app, contrato), caminho);
      expect(status).toBe(426);
      expect(corpo.error).toEqual({
        code: "app_desatualizado",
        message: "Atualize o app para continuar.",
      });
      expect(corpo).not.toHaveProperty("receipt");
      expect(sessaoDe).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["só a versão do app", { "x-app-version": "0.9.0" }],
    ["só a do contrato", { "x-app-contract": "2" }],
    ["versão sem três partes", versoes("0.9", "2")],
    ["versão com texto", versoes("0.9.0-beta", "2")],
    ["contrato com prefixo", versoes("0.9.0", "v2")],
    ["contrato fracionado", versoes("0.9.0", "2.0")],
    ["contrato zero", versoes("0.9.0", "0")],
    ["vazios", versoes("", "")],
  ])("recusa como inválido, para não mandar atualizar sem motivo: %s", async (_c, cabecalhos) => {
    const { status, codigo, sessaoDe } = await responder(cabecalhos as Record<string, string>);
    expect([status, codigo]).toEqual([400, "invalido"]);
    expect(sessaoDe).not.toHaveBeenCalled();
  });

  it("sem os dois cabeçalhos, como no navegador, segue igual", async () => {
    const { status, codigo } = await responder({});
    expect([status, codigo]).toEqual([401, "sem_sessao"]);
  });

  it("serve às rotas fora de /api/v1", async () => {
    expect(recusarPorVersao(pedido({}), MINIMAS)).toBeNull();
    expect(recusarPorVersao(pedido(versoes("0.9.0", "2")), MINIMAS)).toBeNull();
    const recusa = recusarPorVersao(pedido(versoes("0.1.0", "2")), MINIMAS);
    expect(recusa?.status).toBe(426);
    expect(recusa?.headers.get("cache-control")).toBe("no-store");
    const corpo = (await recusa?.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("app_desatualizado");
  });
});
