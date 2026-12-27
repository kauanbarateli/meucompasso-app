/** A caixa de e-mail do ambiente de uso: o que mostra, e para quem não responde. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { paginaDaCaixa } from "../servidor/caixa-de-uso.ts";
import { guardarEmail } from "../servidor/uso-local.ts";

const ORIGEM = "http://localhost:3227";

function ambiente() {
  return {
    USO_LOCAL: "1",
    USO_PASTA: mkdtempSync(join(tmpdir(), "uso-pagina-")),
    APP_ORIGEM: ORIGEM,
    BANCO_SERVICO_URL: "postgresql://app_service@127.0.0.1:3228/app",
  };
}

const pedir = (cabecalhos: Record<string, string> = {}) =>
  new Request(`${ORIGEM}/uso/caixa`, { headers: { host: "localhost:3227", ...cabecalhos } });

const confirmacao = (assunto: string, codigo: string) => ({
  tipo: "confirmacao" as const,
  para: "pessoa@exemplo.invalid",
  assunto,
  texto: "Texto sintético com <b>marcação</b>.",
  link: `${ORIGEM}/confirmar-email#${codigo}`,
  codigo,
});

describe("caixa de e-mail do ambiente de uso", () => {
  it("mostra a mais nova em cima, com código e link, sem virar marcação", async () => {
    const com = ambiente();
    guardarEmail(confirmacao("Mais antiga", "111111"), com);
    guardarEmail(confirmacao("Mais nova", "222222"), com);

    const resposta = paginaDaCaixa(pedir({ "x-forwarded-for": "::1" }), com);
    const html = await resposta.text();

    expect(resposta.status).toBe(200);
    expect(resposta.headers.get("cache-control")).toBe("no-store");
    expect(html.indexOf("Mais nova")).toBeLessThan(html.indexOf("Mais antiga"));
    expect(html).toContain('<strong class="codigo">222222</strong>');
    expect(html).toContain(`href="${ORIGEM}/confirmar-email#222222"`);
    expect(html).not.toContain("<b>");
  });

  it.each([
    ["outro nome apontado para esta máquina", { host: "exemplo.invalid:3227" }],
    ["encaminhado por outro nome", { "x-forwarded-host": "exemplo.invalid" }],
    ["vindo de outra máquina", { "x-forwarded-for": "203.0.113.9, 127.0.0.1" }],
  ])("não responde a pedido com %s", (_, cabecalhos) => {
    const com = ambiente();
    guardarEmail(confirmacao("Segredo", "333333"), com);

    expect(paginaDaCaixa(pedir(cabecalhos), com).status).toBe(404);
  });

  it("fora do modo de uso, não existe", () => {
    const com = ambiente();
    expect(paginaDaCaixa(pedir(), { ...com, USO_LOCAL: "0" }).status).toBe(404);
    expect(
      paginaDaCaixa(pedir(), { ...com, APP_ORIGEM: "https://app.exemplo.invalid" }).status,
    ).toBe(404);
  });
});
