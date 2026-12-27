import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O rascunho protegido é web.");

test("A autoriza, perde rede e retoma; B não recebe o texto", async ({ page, context }) => {
  const a = await criarConta();
  const b = await criarConta();
  await entrar(page, a);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await expect(escolha).not.toBeChecked();
  await escolha.check();
  await expect(escolha).toBeChecked();
  await page.goto("/");
  await page
    .getByRole("button", { name: /nova tarefa/i })
    .first()
    .click();
  const janela = page.getByRole("dialog");
  await janela.getByLabel("O que você precisa fazer?").fill("Tarefa sintética sem rede");
  await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await context.setOffline(true);
  await page.close({ runBeforeUnload: false });
  await context.setOffline(false);
  const novaAba = await context.newPage();
  await novaAba.goto("/");
  await novaAba
    .getByRole("button", { name: /nova tarefa/i })
    .first()
    .click();
  await novaAba.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(novaAba.getByLabel("O que você precisa fazer?")).toHaveValue(
    "Tarefa sintética sem rede",
  );
  await novaAba.goto("/entrar");
  await novaAba.getByLabel("E-mail").fill(b.email);
  await novaAba.getByLabel("Senha").fill(b.senha);
  await novaAba.getByRole("button", { name: "Entrar" }).click();
  await expect(novaAba.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await novaAba
    .getByRole("button", { name: /nova tarefa/i })
    .first()
    .click();
  await expect(novaAba.getByLabel("O que você precisa fazer?")).toHaveValue("");
  await expect(novaAba.getByText("Tarefa sintética sem rede")).toHaveCount(0);
});

test("trocar senha regrava o rascunho sem expor o texto", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeChecked();
  const anterior = await page.evaluate(async (conta) => {
    const resposta = await fetch("/api/v1/rascunhos/chave", {
      method: "POST",
      headers: { "x-app-account": conta },
    });
    const { data } = await resposta.json();
    const bytes = Uint8Array.from(atob(data.chave), (letra) => letra.charCodeAt(0));
    const chave = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const conteudo = [
      {
        tela: "nova-tarefa",
        registro: null,
        revisao: "sintetica",
        rascunho: {
          tela: "nova-tarefa",
          registro: null,
          versao: null,
          titulo: "Rascunho sintético",
          descricao: "",
          prazo: null,
          hora: null,
        },
        vence: Date.now() + 86400000,
      },
    ];
    const cifrado = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        chave,
        new TextEncoder().encode(JSON.stringify(conteudo)),
      ),
    );
    const base64 = (dados: Uint8Array) =>
      btoa(Array.from(dados, (n) => String.fromCharCode(n)).join(""));
    localStorage.setItem(
      "rascunhos",
      JSON.stringify({ versao: 2, iv: base64(iv), dados: base64(cifrado) }),
    );
    return data.chave as string;
  }, pessoa.titular);
  await page.getByLabel("Senha atual", { exact: true }).fill(pessoa.senha);
  await page.getByLabel("Nova senha", { exact: true }).fill("nova senha sintética de proteção");
  await page.getByRole("button", { name: "Trocar a senha" }).click();
  await expect(
    page.getByText("Senha trocada. Os outros aparelhos vão pedir a entrada de novo."),
  ).toBeVisible();
  const resultado = await page.evaluate(async (conta) => {
    const resposta = await fetch("/api/v1/rascunhos/chave", {
      method: "POST",
      headers: { "x-app-account": conta },
    });
    const { data } = await resposta.json();
    const bytes = Uint8Array.from(atob(data.chave), (letra) => letra.charCodeAt(0));
    const chave = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["decrypt"]);
    const envelope = JSON.parse(localStorage.getItem("rascunhos") ?? "null");
    const iv = Uint8Array.from(atob(envelope.iv), (letra) => letra.charCodeAt(0));
    const cifrado = Uint8Array.from(atob(envelope.dados), (letra) => letra.charCodeAt(0));
    const texto = new TextDecoder().decode(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv }, chave, cifrado),
    );
    return { chave: data.chave as string, texto, envelope: JSON.stringify(envelope) };
  }, pessoa.titular);
  expect(resultado.chave).not.toBe(anterior);
  expect(resultado.texto).toContain("Rascunho sintético");
  expect(resultado.envelope).not.toContain("Rascunho sintético");
});

test("escolha aparece na hora e recua com motivo quando o serviço recusa", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  let liberar = () => {};
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  await page.route("**/api/v1/rascunhos/chave", async (rota) => {
    await espera;
    await rota.fulfill({ status: 503, json: { error: { code: "indisponivel" } } });
  });
  const escolha = page.getByLabel("Este navegador é meu");
  await expect(escolha).not.toBeChecked();
  await escolha.check();
  await expect(escolha).toBeChecked();
  await expect(escolha).toBeDisabled();
  liberar();
  await expect(escolha).not.toBeChecked();
  await expect(escolha).toBeEnabled();
  await expect(
    page.getByRole("region", { name: "Rascunhos neste navegador" }).getByRole("alert"),
  ).toContainText("O serviço de rascunhos está indisponível");
});
