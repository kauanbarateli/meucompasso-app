import { randomBytes } from "node:crypto";
import { prepararBancoDoRoteiro } from "@app/testes/banco-local";
import type { Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao, capturarVariantes } from "./capturas.ts";
import { comEnvio, criarConta, emitirRecuperacao, entrar, expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

test.skip(({ casca }) => casca !== "next", "Entrada e saída usam a casca web.");
// A recuperação por e-mail só existe onde há envio.
test.use(comEnvio);

async function reterScriptsDaPagina(page: Page) {
  const liberar = Promise.withResolvers<void>();
  let retidos = 0;
  await page.route("**/_next/static/chunks/**", async (rota) => {
    if (rota.request().resourceType() === "script") {
      retidos++;
      await liberar.promise;
    }
    await rota.continue();
  });
  return {
    aguardar: () => expect.poll(() => retidos).toBeGreaterThan(0),
    liberar: () => liberar.resolve(),
  };
}

test("entrada conserva e envia o texto anterior à hidratação", async ({ page }) => {
  const scripts = await reterScriptsDaPagina(page);
  const email = "entrada@exemplo.invalid";
  const senha = "senha sintética de entrada";
  let envios = 0;
  await page.route("**/api/entrar", async (rota) => {
    envios++;
    await rota.fulfill({ status: 401, json: { error: { message: "Recusa sintética" } } });
  });
  try {
    await page.goto("/entrar", { waitUntil: "commit" });
    await scripts.aguardar();
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await page.getByLabel("Senha", { exact: true }).fill(senha);
    await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeDisabled();
    await page.getByLabel("Senha", { exact: true }).press("Enter");
    expect(envios).toBe(0);
  } finally {
    scripts.liberar();
  }
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeEnabled();
  await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(email);
  await expect(page.getByLabel("Senha", { exact: true })).toHaveValue(senha);
  const pedido = page.waitForRequest(
    (r) => r.url().endsWith("/api/entrar") && r.method() === "POST",
  );
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  expect((await pedido).postDataJSON()).toMatchObject({ email, senha });
});

test("recuperação conserva e envia o e-mail anterior à hidratação", async ({ page }) => {
  const scripts = await reterScriptsDaPagina(page);
  const email = "recuperacao@exemplo.invalid";
  let envios = 0;
  await page.route("**/api/recuperar-senha", async (rota) => {
    envios++;
    await rota.fulfill({ status: 200, json: {} });
  });
  try {
    await page.goto("/recuperar-senha", { waitUntil: "commit" });
    await scripts.aguardar();
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await expect(page.getByRole("button", { name: "Enviar link" })).toBeDisabled();
    await page.getByLabel("E-mail", { exact: true }).press("Enter");
    expect(envios).toBe(0);
  } finally {
    scripts.liberar();
  }
  await expect(page.getByRole("button", { name: "Enviar link" })).toBeEnabled();
  await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue(email);
  const pedido = page.waitForRequest(
    (r) => r.url().endsWith("/api/recuperar-senha") && r.method() === "POST",
  );
  await page.getByRole("button", { name: "Enviar link" }).click();
  expect((await pedido).postDataJSON()).toMatchObject({ email });
});

test("nova senha só aparece depois de pronta e envia o texto digitado", async ({ page }) => {
  const scripts = await reterScriptsDaPagina(page);
  const token = "token-sintetico";
  const senha = "nova senha sintética para o teste";
  let envios = 0;
  await page.route("**/api/conferir-recuperacao", (rota) =>
    rota.fulfill({ status: 200, json: {} }),
  );
  await page.route("**/api/nova-senha", async (rota) => {
    envios++;
    await rota.fulfill({ status: 200, json: {} });
  });
  try {
    await page.goto(`/nova-senha#${token}`, { waitUntil: "commit" });
    await scripts.aguardar();
    await expect(page.getByLabel("Nova senha", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Salvar nova senha" })).toHaveCount(0);
    expect(envios).toBe(0);
  } finally {
    scripts.liberar();
  }
  const campo = page.getByLabel("Nova senha", { exact: true });
  await expect(campo).toBeVisible();
  await campo.fill(senha);
  await expect(campo).toHaveValue(senha);
  await page.getByLabel("Confirme a nova senha", { exact: true }).fill(senha);
  const pedido = page.waitForRequest(
    (r) => r.url().endsWith("/api/nova-senha") && r.method() === "POST",
  );
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  expect((await pedido).postDataJSON()).toMatchObject({ token, senha });
});

test("troca no perfil, sai e voltar não mostra dado da conta", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
  const privado = page.getByRole("link", { name: "Clara Sintética — Minha conta" });
  await expect(privado).toBeVisible();
  const perfil = page.getByRole("main").locator(".conta-perfil");
  const emailDoPerfil = perfil.getByText(pessoa.email, { exact: true });
  await expect(emailDoPerfil).toBeVisible();
  const atual = page.getByLabel("Senha atual", { exact: true });
  const nova = page.getByLabel("Nova senha", { exact: true });
  await atual.fill(pessoa.senha);
  await nova.fill("trilha sintética com uma senha nova");
  await expect(
    perfil.getByText("Seus outros aparelhos vão pedir para entrar de novo."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(perfil.getByRole("status")).toHaveText(
    "Senha trocada. Os outros aparelhos vão pedir a entrada de novo.",
  );
  await capturarVariantes(page, {
    ticket: "MC03-02",
    titulo: "Senha no perfil",
    tela: "perfil",
    estado: "senha-trocada",
  });
  await expect(atual).toHaveValue("");
  await expect(nova).toHaveValue("");
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeHidden();

  await page.goBack();
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeHidden();
  await expect(privado).toBeHidden();
  await expect(emailDoPerfil).toBeHidden();
  expect(
    await page.evaluate(() =>
      JSON.stringify({
        estado: history.state,
        sessao: { ...sessionStorage },
        local: { ...localStorage },
        endereco: location.href,
      }),
    ),
  ).not.toContain(pessoa.titular);
});

test("avisa quando a resposta da troca de senha se perde", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill("trilha sintética com uma senha nova");
  await page.route("**/api/trocar-senha", async (rota) => {
    await rota.fetch();
    await rota.abort();
  });
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  const formulario = page.locator("form").filter({
    has: page.getByLabel("Senha atual", { exact: true }),
  });
  await expect(formulario.getByRole("alert")).toHaveText(
    "A senha pode já ter sido trocada. Se precisar entrar, use a nova.",
  );
  await expect(page.getByRole("alert", { name: "Erros de avisos" })).toBeEmpty();
});

for (const tema of ["light", "dark"] as const) {
  test(`os estados da recuperação e o foco da entrada em ${tema}`, async ({
    page,
    browserName,
  }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    const capturar = async (estado: string) => {
      if (process.env.CAPTURAS !== "1") return;
      await page.evaluate(() => document.fonts.ready);
      const anterior = page.viewportSize();
      for (const largura of [1440, 320]) {
        await page.setViewportSize({ width: largura, height: 900 });
        await capturarParaAprovacao(
          page,
          {
            ticket: "MC03-02",
            titulo: "Entrada e recuperação",
            tela: "acesso",
            estado,
            tema: tema === "dark" ? "grafite" : "claro",
            largura,
          },
          { fullPage: true },
        );
      }
      if (anterior) await page.setViewportSize(anterior);
    };
    const email = "sem-conta@exemplo.invalid";
    await page.goto("/entrar");
    const campoEmail = page.getByLabel("E-mail", { exact: true });
    const campoSenha = page.getByLabel("Senha", { exact: true });
    await campoEmail.fill(email);
    await campoSenha.fill("senha-sintetica-incorreta");
    await page.getByRole("button", { name: "Mostrar caracteres" }).click();
    await expect(campoSenha).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Ocultar caracteres" }).click();
    await expect(campoSenha).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText(
      "E-mail ou senha incorretos.",
    );
    await expect(campoEmail).toHaveValue(email);
    await expect(campoSenha).toBeFocused();
    await page.mouse.move(0, 0);
    await capturar("entrar-erro");
    const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
    await page.keyboard.press(tab);
    expect(await auditarPagina(page, "main")).toEqual([]);

    const tamanho = page.viewportSize();
    if (tamanho) {
      await page.setViewportSize({ ...tamanho, width: 320 });
      await campoSenha.focus();
      await page.keyboard.press(tab);
      const revelar = page.getByRole("button", { name: "Mostrar caracteres" });
      await expect(revelar).toBeFocused();
      const reserva = await campoSenha.evaluate((campo) =>
        Number.parseFloat(getComputedStyle(campo).paddingInlineEnd),
      );
      const larguraDoBotao = await revelar.evaluate((botao) => botao.getBoundingClientRect().width);
      expect(reserva).toBeGreaterThan(larguraDoBotao);
      expect(await auditarPagina(page, "main")).toEqual([]);
      await capturar("foco-revelar-senha");
      await page.setViewportSize(tamanho);
    }

    await page.getByRole("link", { name: "Esqueci minha senha" }).click();
    await expect(page.getByRole("heading", { name: "Recupere seu acesso" })).toBeVisible();
    await expect(
      page.getByText("Esta senha é só da conta. O Cofre tem a própria chave de recuperação."),
    ).toBeVisible();
    await capturar("recuperar-senha");
    await campoEmail.fill(email);
    await page.getByRole("button", { name: "Enviar link" }).click();
    await expect(page.getByRole("main").getByRole("status")).toHaveText(
      "Se houver uma conta com este e-mail, o link chega em alguns minutos.",
    );
    await capturar("recuperacao-recebida");

    // A caixa de e-mail é provada no processo da API. O navegador recebe um link da conta
    // sintética, com o mesmo formato e prazo, na base descartável do roteiro.
    const pessoa = await criarConta();
    await prepararBancoDoRoteiro(
      process.env.BANCO_SERVICO_URL ?? "",
      'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1',
      [pessoa.titular],
    );
    const token = await emitirRecuperacao(pessoa.email);
    const link = `/nova-senha#${token}`;
    const vencido = randomBytes(32).toString("base64url");
    await page.goto(`/nova-senha#${vencido}`);
    await expect(page.getByRole("heading", { name: "Link inválido" })).toBeVisible();
    await expect(page).toHaveURL(/\/nova-senha$/);
    // Colar outro fragmento na mesma aba não recarrega a tela.
    await page.evaluate((codigo) => {
      location.hash = codigo;
    }, token);
    const nova = page.getByLabel("Nova senha", { exact: true });
    await expect(nova).toBeVisible();
    await expect(page).toHaveURL(/\/nova-senha$/);
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(token);
    await capturar("nova-senha");

    const senhaNova = "senha sintética nova para o roteiro";
    await nova.fill(senhaNova);
    await page.getByLabel("Confirme a nova senha", { exact: true }).fill(senhaNova);
    await page.getByRole("button", { name: "Salvar nova senha" }).click();
    await expect(page.getByText("Senha trocada. Entre com a nova senha.")).toBeVisible();
    await capturar("senha-recuperada");
    await page.getByRole("link", { name: "Entrar", exact: true }).click();
    await page.goto(link);
    await expect(page.getByRole("heading", { name: "Link inválido" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Pedir outro link" })).toHaveAttribute(
      "href",
      "/recuperar-senha",
    );
    await capturar("link-invalido");

    await entrar(page, { ...pessoa, senha: senhaNova });
    await page.goto("/ajustes/perfil");
    await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
    await capturar("meu-perfil");
  });
}

test("recuperação apresenta desafio sem perder o e-mail e envia a resposta", async ({ page }) => {
  let pedidos = 0;
  let enviado: unknown;
  await page.route("**/api/recuperar-senha", async (rota) => {
    pedidos++;
    enviado = rota.request().postDataJSON();
    await rota.fulfill(
      pedidos === 1
        ? {
            status: 429,
            json: {
              error: {
                code: "desafio_necessario",
                message: "Resolva o desafio para continuar.",
                desafio: { token: "prova-sintetica", pergunta: "Quanto é cinco mais três?" },
              },
            },
          }
        : { status: 200, json: { data: {} } },
    );
  });
  await page.goto("/recuperar-senha");
  await page.getByLabel("E-mail", { exact: true }).fill("pessoa@exemplo.invalid");
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Resolva o desafio");
  await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue("pessoa@exemplo.invalid");
  await page.getByLabel("Quanto é cinco mais três?").fill("8");
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect.poll(() => pedidos).toBe(2);
  expect(enviado).toMatchObject({
    email: "pessoa@exemplo.invalid",
    desafio: { token: "prova-sintetica", resposta: "8" },
  });
});

test("entrada solicita desafio sem perder os campos e envia a resposta", async ({ page }) => {
  let pedidos = 0;
  let enviado: unknown;
  await page.route("**/api/entrar", async (rota) => {
    pedidos++;
    enviado = rota.request().postDataJSON();
    await rota.fulfill(
      pedidos === 1
        ? {
            status: 429,
            json: {
              error: {
                code: "desafio_necessario",
                message: "Resolva o desafio para continuar.",
                desafio: { token: "prova-sintetica", pergunta: "Quanto é cinco mais três?" },
              },
            },
          }
        : { status: 401, json: { error: { message: "Ensaio recebido." } } },
    );
  });
  await page.goto("/entrar");
  await page.getByLabel("E-mail", { exact: true }).fill("pessoa@exemplo.invalid");
  await page.getByLabel("Senha", { exact: true }).fill("senha sintética");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText("Resolva o desafio");
  await expect(page.getByLabel("E-mail", { exact: true })).toHaveValue("pessoa@exemplo.invalid");
  await expect(page.getByLabel("Senha", { exact: true })).toHaveValue("senha sintética");
  await page.getByLabel("Quanto é cinco mais três?").fill("8");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect.poll(() => pedidos).toBe(2);
  expect(enviado).toMatchObject({
    email: "pessoa@exemplo.invalid",
    senha: "senha sintética",
    desafio: { token: "prova-sintetica", resposta: "8" },
  });
});
