import { aceitar } from "@app/conta/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  // O serviço montado pelo aplicativo só atende quem aceitou os textos (LG-03).
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.fechar();
});

describe("rotas /api/v1", () => {
  it("publicam o tratador, com o ambiente do processo", async () => {
    const { POST } = await import("../app/api/v1/comandos/route.ts");
    const { GET } = await import("../app/api/v1/consultas/[nome]/route.ts");
    const envelope = a.envelope("criarTarefa", {
      changes: { title: { next: "Pela rota" }, description: { next: "" }, due_on: { next: null } },
    });

    const escrita = await POST(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(envelope),
      }),
    );
    const leitura = await GET(
      new Request(`${ORIGEM}/api/v1/consultas/listaDeTarefas`, { headers: a.cabecalhos }),
    );

    expect((await escrita.json()).receipt.result).toBe("applied");
    expect((await leitura.json()).data.tarefas).toEqual([
      expect.objectContaining({ title: "Pela rota" }),
    ]);
    // Deixa o processo sem conexão aberta para a base poder ser apagada.
    await ambiente.comoAdmin(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
    );
  });
});
