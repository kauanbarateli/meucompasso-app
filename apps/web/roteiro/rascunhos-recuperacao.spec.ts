import { esperarBotoesLivres } from "./botoes-livres.ts";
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
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const janela = page.getByRole("dialog");
  await janela.getByLabel("O que você precisa fazer?").fill("Tarefa sintética sem rede");
  await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await context.setOffline(true);
  await page.close({ runBeforeUnload: false });
  await context.setOffline(false);
  const novaAba = await context.newPage();
  await novaAba.goto("/tarefas");
  await novaAba.getByRole("button", { name: "Adicionar tarefa" }).click();
  await novaAba.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(novaAba.getByLabel("O que você precisa fazer?")).toHaveValue(
    "Tarefa sintética sem rede",
  );
  await novaAba.close({ runBeforeUnload: false });
  const abaB = await context.newPage();
  await entrar(abaB, b);
  await abaB.goto("/tarefas");
  await abaB.getByRole("button", { name: "Adicionar tarefa" }).click();
  await expect(abaB.getByLabel("O que você precisa fazer?")).toHaveValue("");
  await expect(abaB.getByText("Tarefa sintética sem rede")).toHaveCount(0);
});

test("trocar senha regrava o rascunho sem expor o texto", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeChecked();
  await expect(escolha).toBeEnabled();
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

for (const tela of ["compromisso", "captura"] as const) {
  test(`retoma ${tela} depois de fechar a aba sem rede`, async ({ page, context }) => {
    const pessoa = await criarConta();
    await entrar(page, pessoa);
    await page.goto("/ajustes/perfil");
    const escolha = page.getByLabel("Este navegador é meu");
    await escolha.check();
    await expect(escolha).toBeEnabled();
    await expect(escolha).toBeChecked();
    await page.goto(tela === "compromisso" ? "/agenda" : "/");
    if (tela === "compromisso") await page.getByRole("button", { name: "Novo evento" }).click();
    else await page.getByRole("button", { name: "Capturar" }).click();
    const janela = page.getByRole("dialog", {
      name: tela === "compromisso" ? "Novo evento" : "Capturar",
    });
    const campo = janela.getByLabel(
      tela === "compromisso" ? "Título" : "O que você quer guardar?",
      { exact: true },
    );
    await campo.fill("Texto sintético da retomada");
    await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
    await context.setOffline(true);
    await page.close({ runBeforeUnload: false });
    await context.setOffline(false);
    const nova = await context.newPage();
    await nova.goto(tela === "compromisso" ? "/agenda" : "/");
    if (tela === "compromisso") await nova.getByRole("button", { name: "Novo evento" }).click();
    else await nova.getByRole("button", { name: "Capturar" }).click();
    const retomada = nova.getByRole("dialog", {
      name: tela === "compromisso" ? "Novo evento" : "Capturar",
    });
    await retomada.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(
      retomada.getByLabel(tela === "compromisso" ? "Título" : "O que você quer guardar?", {
        exact: true,
      }),
    ).toHaveValue("Texto sintético da retomada");
  });
}

test("campos de senha não alteram o depósito de rascunhos", async ({ page, context }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const tarefa = page.getByRole("dialog", { name: "Nova tarefa" });
  await tarefa.getByLabel("O que você precisa fazer?").fill("Texto sintético permitido");
  await expect(tarefa.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const perfil = await context.newPage();
  await perfil.goto("/ajustes/perfil");
  const antes = await perfil.evaluate(() => localStorage.getItem("rascunhos"));
  expect(antes).not.toBeNull();
  await perfil.getByLabel("Senha atual", { exact: true }).fill("credencial sintética proibida");
  await perfil
    .getByLabel("Nova senha", { exact: true })
    .fill("outra credencial sintética proibida");
  await perfil.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)));
  expect(await perfil.evaluate(() => localStorage.getItem("rascunhos"))).toBe(antes);
});

test("uma tela declarada fora do rascunho não altera nem descarta o depósito", async ({
  page,
  context,
}) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/");
  await page.getByRole("button", { name: "Capturar" }).click();
  let janela = page.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Captura sintética para converter");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);
  await page.getByRole("button", { name: "Capturar" }).click();
  janela = page.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Outro rascunho sintético");
  await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const nova = await context.newPage();
  await nova.goto("/capturas");
  const antes = await nova.evaluate(() => localStorage.getItem("rascunhos"));
  expect(antes).not.toBeNull();
  await nova
    .getByRole("listitem")
    .filter({ hasText: "Captura sintética para converter" })
    .getByRole("button", { name: "Converter" })
    .click();
  const converter = nova.getByRole("dialog", { name: "Converter captura" });
  await converter.getByRole("button", { name: "Livro" }).click();
  await converter.getByRole("button", { name: "Converter" }).click();
  await expect(converter).toHaveCount(0);
  expect(await nova.evaluate(() => localStorage.getItem("rascunhos"))).toBe(antes);
});

test("retomar edição de tarefa mudada exige escolher entre os dois valores", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const nova = page.getByRole("dialog", { name: "Nova tarefa" });
  await nova.getByLabel("O que você precisa fazer?").fill("Tarefa sintética original");
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  // Salva, a janela passa a se chamar "Tarefa salva".
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  await page.getByRole("button", { name: "Tarefa sintética original", exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await detalhe.getByLabel("Título", { exact: true }).fill("Minha alteração sintética");
  await expect(detalhe.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const outroContexto = await browser.newContext({ ...(baseURL && { baseURL }) });
  const outraAba = await outroContexto.newPage();
  await entrar(outraAba, pessoa);
  await outraAba.goto("/tarefas");
  await outraAba.getByRole("button", { name: "Tarefa sintética original", exact: true }).click();
  const outroDetalhe = outraAba.getByRole("dialog", { name: "Detalhes da tarefa" });
  await outroDetalhe.getByLabel("Título", { exact: true }).fill("Alteração externa sintética");
  await outroDetalhe.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(outroDetalhe).toBeHidden();
  await outroContexto.close();
  const retomada = await context.newPage();
  await retomada.goto("/tarefas");
  await retomada.getByRole("button", { name: "Alteração externa sintética", exact: true }).click();
  const comparacao = retomada.getByRole("dialog", { name: "Detalhes da tarefa" });
  await comparacao.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(
    comparacao.getByRole("heading", { name: "A tarefa mudou em outro lugar" }),
  ).toBeVisible();
  await expect(comparacao.getByLabel("Título", { exact: true })).toHaveValue(
    "Minha alteração sintética",
  );
  await expect(comparacao.getByRole("button", { name: "Confirmar e salvar" })).toBeDisabled();
  await expect(comparacao.getByText("Alteração externa sintética")).toBeVisible();
  await esperarBotoesLivres(comparacao);
});

test("falha ao salvar mantém o texto protegido para reabrir", async ({ page, context }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Texto sintético ainda não salvo");
  await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await page.route("**/api/v1/comandos", (rota) => rota.abort());
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const nova = await context.newPage();
  await nova.goto("/tarefas");
  await nova.getByRole("button", { name: "Adicionar tarefa" }).click();
  await nova
    .getByRole("dialog", { name: "Nova tarefa" })
    .getByRole("button", { name: "Continuar", exact: true })
    .click();
  await expect(nova.getByLabel("O que você precisa fazer?")).toHaveValue(
    "Texto sintético ainda não salvo",
  );
});

test("salvar uma tarefa remove a oferta do rascunho", async ({ page }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Tarefa sintética salva");
  await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  await page.getByRole("button", { name: "Nova tarefa", exact: true }).click();
  const outra = page.getByRole("dialog", { name: "Nova tarefa" });
  await expect(outra.getByRole("button", { name: "Continuar", exact: true })).toHaveCount(0);
  await expect(outra.getByLabel("O que você precisa fazer?")).toHaveValue("");
});

test("diagnóstico de rascunho envia somente códigos fixos e tela", async ({ page, context }) => {
  const avisos: unknown[] = [];
  await context.route("**/api/operacao/diagnostico", async (rota) => {
    avisos.push(rota.request().postDataJSON());
    await rota.fulfill({
      status: 202,
      json: { request_id: "00000000-0000-7000-8000-000000000001" },
    });
  });
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/");
  await page.getByRole("button", { name: "Capturar" }).click();
  const captura = page.getByRole("dialog", { name: "Capturar" });
  await captura
    .getByLabel("O que você quer guardar?")
    .fill("Texto sintético nunca enviado ao diagnóstico");
  await expect(captura.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  const retomada = await context.newPage();
  await retomada.goto("/");
  await retomada.getByRole("button", { name: "Capturar" }).click();
  const dialogo = retomada.getByRole("dialog", { name: "Capturar" });
  await dialogo.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(dialogo.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await retomada.close({ runBeforeUnload: false });
  const descarte = await context.newPage();
  await descarte.goto("/");
  await descarte.getByRole("button", { name: "Capturar" }).click();
  await descarte
    .getByRole("dialog", { name: "Capturar" })
    .getByRole("button", { name: "Descartar", exact: true })
    .click();
  await expect
    .poll(() => avisos.filter((aviso) => JSON.stringify(aviso).includes("rascunho_")).length)
    .toBeGreaterThanOrEqual(3);
  const eventos = avisos.filter((aviso) => JSON.stringify(aviso).includes("rascunho_"));
  expect(eventos).toEqual(
    expect.arrayContaining([
      { code: "rascunho_criado", screen: "painel" },
      { code: "rascunho_retomado", screen: "painel" },
      { code: "rascunho_descartado", screen: "painel" },
    ]),
  );
  expect(JSON.stringify(eventos)).not.toContain("Texto sintético nunca enviado ao diagnóstico");
  expect(JSON.stringify(eventos)).not.toContain(pessoa.titular);
});

test("retomada atrasada não substitui texto já digitado sem escolha", async ({ page, context }) => {
  const pessoa = await criarConta();
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeEnabled();
  await expect(escolha).toBeChecked();
  await page.goto("/");
  await page.getByRole("button", { name: "Capturar" }).click();
  let janela = page.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Texto sintético guardado");
  await expect(janela.getByText("Rascunho protegido neste navegador.")).toBeVisible();
  await page.close({ runBeforeUnload: false });
  let liberar = () => {};
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  await context.route("**/api/v1/rascunhos/chave", async (rota) => {
    await espera;
    await rota.continue();
  });
  const nova = await context.newPage();
  await nova.goto("/");
  await nova.getByRole("button", { name: "Capturar" }).click();
  janela = nova.getByRole("dialog", { name: "Capturar" });
  await janela.getByLabel("O que você quer guardar?").fill("Texto sintético digitado agora");
  liberar();
  await janela.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(
    janela.getByText("Você já escreveu nesta aba. Qual texto quer manter?"),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Manter o texto atual" }).click();
  await expect(janela.getByLabel("O que você quer guardar?")).toHaveValue(
    "Texto sintético digitado agora",
  );
});
