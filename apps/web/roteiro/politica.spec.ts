/**
 * A segunda camada da lista de fornecedores nas páginas: o cabeçalho que o serviço manda de
 * verdade, inclusive o que for montado em execução.
 */
import type { Response } from "@playwright/test";
import { FORNECEDORES, foraDaLista } from "../servidor/fornecedores.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

const CABECALHOS = ["content-security-policy", "content-security-policy-report-only"];

function conferir(resposta: Response | null, caminho: string) {
  expect(resposta?.status(), caminho).toBe(200);
  for (const nome of CABECALHOS) {
    const politica = resposta?.headers()[nome];
    if (politica) expect(foraDaLista(politica, FORNECEDORES), caminho).toEqual([]);
  }
}

test("nenhuma página libera endereço de quem não é fornecedor", async ({ page, casca }) => {
  test.skip(casca !== "next", "Só o serviço manda cabeçalho.");
  // Sem sessão: a página pública, a entrada, o cadastro e os textos.
  for (const caminho of [ENDERECOS.painel, "/entrar", "/criar-conta", "/privacidade", "/termos"]) {
    conferir(await page.goto(caminho), caminho);
  }

  await entrar(page, await criarConta());
  conferir(await page.reload(), "o Painel");
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});
