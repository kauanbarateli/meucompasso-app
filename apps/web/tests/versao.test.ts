/** A mínima que o serviço publica e as rotas fora de `/api/v1`. Sem banco e sem ambiente. */
import { readFileSync } from "node:fs";
import { recusarPorVersao } from "@app/servidor/api";
import { describe, expect, it, vi } from "vitest";
import { criarContaPelaRota } from "../servidor/cadastro.ts";
import { entrar } from "../servidor/entrada.ts";
import { APP_DO_ENVIO_REAL, atenderAgendador, VERSOES_MINIMAS } from "../servidor/montagem.ts";

const ler = (caminho: string) =>
  JSON.parse(readFileSync(new URL(`../../../${caminho}`, import.meta.url), "utf8"));
const antigo = (metodo = "POST") =>
  new Request("http://localhost:3000/api/entrar", {
    method: metodo,
    headers: { "x-app-version": "0.0.1", "x-app-contract": "1" },
  });

describe("versão mínima no serviço", () => {
  it.each([
    ["entrar", entrar],
    ["criar conta", criarContaPelaRota],
    ["agendador", atenderAgendador],
  ])("vale também em %s, antes de montar qualquer coisa", async (_rota, atender) => {
    const resposta = await atender(antigo());
    expect(resposta.status).toBe(426);
    expect((await resposta.json()).error.code).toBe("app_desatualizado");
  });

  it("com o agendador desligado, a visita responde sem montar nada", async () => {
    vi.stubEnv("AGENDADOR", "desligado");
    const resposta = await atenderAgendador(
      new Request("http://localhost:3000/api/trabalhos", { method: "POST" }),
    );
    vi.unstubAllEnvs();
    expect(resposta.status).toBe(204);
  });

  it("aceita o app e o contrato que este repositório compila", () => {
    const { versao } = ler("apps/mac/identidade.json");
    const [, contrato] = ler(
      "contracts/sync/v1/comando.schema.json",
    ).properties.contract.const.split("/v");
    const pedido = new Request("http://localhost:3000/", {
      headers: { "x-app-version": versao, "x-app-contract": contrato },
    });
    expect(recusarPorVersao(pedido, VERSOES_MINIMAS)).toBeNull();
    // O app daqui também confirma envio de verdade.
    expect(recusarPorVersao(pedido, { ...VERSOES_MINIMAS, app: APP_DO_ENVIO_REAL })).toBeNull();
  });
});
