import type { Request } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A sessão é da casca web.");

for (const tela of ["Ajustes", "aceite"] as const) {
  test(`sair em ${tela} com sessão já encerrada limpa e vai à entrada`, async ({
    page,
    baseURL,
  }) => {
    const pessoa = await criarConta(undefined, { semAceite: tela === "aceite" });
    if (tela === "Ajustes") {
      await entrar(page, pessoa);
      await page.goto(ENDERECOS.ajustes);
      await expect(page.locator("html[data-vigia]")).toBeAttached();
      await expect(page.getByText(pessoa.email)).toBeVisible();
      await page.waitForLoadState("networkidle");
    } else {
      await page.goto("/entrar");
      await page.getByLabel("E-mail").fill(pessoa.email);
      await page.getByLabel("Senha").fill(pessoa.senha);
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page).toHaveURL(/\/aceite$/);
    }
    const encerrada = await page.request.post("/api/sair", {
      headers: { origin: baseURL as string },
      form: { conta: pessoa.titular },
    });
    expect(encerrada.ok()).toBe(true);
    await page.evaluate(() => {
      sessionStorage.setItem("tarefas.envio", '{"tarefa":"sintetica"}');
      sessionStorage.setItem("primeiro-acesso.envio.nota", '{"entidade":"sintetica"}');
      localStorage.setItem("rascunhos", "resto sintético");
      localStorage.setItem("rascunhos-geracao", "geracao-sintetica");
      localStorage.setItem("rascunhos-autorizados", "sim");
    });
    const resposta = page.waitForResponse((r) => r.url().endsWith("/api/sair"));
    await page.getByRole("button", { name: "Sair", exact: true }).click();
    expect((await resposta).status()).toBe(401);
    await expect(page).toHaveURL(/\/entrar$/);
    expect(await page.evaluate(() => sessionStorage.getItem("tarefas.envio"))).toBeNull();
    expect(
      await page.evaluate(() => sessionStorage.getItem("primeiro-acesso.envio.nota")),
    ).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("rascunhos"))).toBeNull();
    await expect(page.getByText(pessoa.email)).toHaveCount(0);
  });
}

test("consulta de Ajustes sem sessão pausa a tela e permite sair", async ({ page, baseURL }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  const iniciada = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  const consulta = "**/api/v1/consultas/regrasDeTranscricao*";
  const pendentes = new Set<Request>();
  const aoIniciar = (pedido: Request) => {
    if (
      pedido.url().includes("/api/v1/consultas/") &&
      !pedido.url().includes("regrasDeTranscricao")
    )
      pendentes.add(pedido);
  };
  const aoTerminar = (pedido: Request) => pendentes.delete(pedido);
  page.on("request", aoIniciar);
  page.on("requestfinished", aoTerminar);
  page.on("requestfailed", aoTerminar);
  await page.route(
    consulta,
    async (rota) => {
      iniciada.resolve();
      await liberar.promise;
      await rota.continue();
    },
    { times: 1 },
  );
  try {
    await page.goto(ENDERECOS.ajustes);
    await iniciada.promise;
    await expect(page.locator("html[data-vigia]")).toBeAttached();
    await expect(page.getByText(pessoa.email)).toBeVisible();
    await expect.poll(() => pendentes.size).toBe(0);
    const aviso = page
      .getByRole("dialog")
      .filter({ hasText: "A sessão acabou. Entre de novo para continuar." });

    const encerrada = await page.request.post("/api/sair", {
      headers: { origin: baseURL as string },
      form: { conta: pessoa.titular },
    });
    expect(encerrada.ok()).toBe(true);
    await expect(aviso).toHaveCount(0);
    const resposta = page.waitForResponse(consulta);
    liberar.resolve();
    expect((await resposta).status()).toBe(401);

    await expect(aviso).toBeVisible();
    await expect(page.getByText(pessoa.email)).toBeHidden();
    await aviso.getByRole("button", { name: "Sair desta página" }).click();
    await expect(page).toHaveURL(/\/entrar$/);
  } finally {
    liberar.resolve();
    await page.unroute(consulta);
    page.off("request", aoIniciar);
    page.off("requestfinished", aoTerminar);
    page.off("requestfailed", aoTerminar);
  }
});
