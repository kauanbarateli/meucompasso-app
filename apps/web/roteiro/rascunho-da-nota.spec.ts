/** O texto da nota no rascunho protegido: fechar entre a recusa e o recibo, e o que passa do limite. */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarVariantes } from "./capturas.ts";
import {
  type Acesso,
  cartaoDaNota,
  criarConta,
  entrar,
  expect,
  fecharSemRede,
  notaSalva,
  test,
} from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O rascunho protegido é web.");

const texto = (page: Page) => page.getByRole("textbox", { name: "Texto da nota" });
const protegido = (page: Page) => page.getByText("Rascunho protegido neste navegador.");

async function entrarEAutorizar(page: Page, pessoa: Acesso) {
  await entrar(page, pessoa);
  await page.goto("/ajustes/perfil");
  const escolha = page.getByLabel("Este navegador é meu");
  await escolha.check();
  await expect(escolha).toBeChecked();
  await expect(escolha).toBeEnabled();
  await page.goto(ENDERECOS.notas);
}

test("fechada entre a recusa e o recibo, a página reaberta leva as duas versões à escolha", async ({
  page,
  context,
}) => {
  // Um passo que travar diz o nome, em vez de só esgotar o caso.
  context.setDefaultTimeout(15_000);
  // O relógio, um só para o contexto, passa das pausas de quem escreve sem o caso parar nelas.
  await page.clock.install(
    process.env.CAPTURAS === "1" ? { time: new Date("2026-03-18T15:00:00Z") } : undefined,
  );
  const passarDaPausa = () => page.clock.fastForward(6_000);
  const a = await criarConta();
  const b = await criarConta();
  await entrarEAutorizar(page, a);
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  // Digitado antes de o título ter o foco, o começo se perde.
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await page.keyboard.type("Ata sintética");
  await texto(page).click();
  await page.keyboard.type("Fica marcada na terça");
  await passarDaPausa();
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });

  const outra = await context.newPage();
  await outra.goto(ENDERECOS.notas);
  await cartaoDaNota(outra, "Ata sintética").click();
  await texto(outra).click();
  await outra.keyboard.press("ControlOrMeta+a");
  await outra.keyboard.type("Fica marcada na quinta");
  await passarDaPausa();
  await expect(notaSalva(outra)).toBeVisible({ timeout: 15_000 });
  await outra.close();

  // A recusa chega, e o segundo comando não.
  await page.route("**/api/v1/comandos", (rota) =>
    rota.request().postData()?.includes("guardarVersaoDaNota")
      ? rota.abort("connectionfailed")
      : rota.continue(),
  );
  await texto(page).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Fica marcada na sexta");
  await passarDaPausa();
  await expect(page.locator(".nota-problema").first()).toContainText("não foi guardado", {
    timeout: 15_000,
  });
  await expect(protegido(page)).toBeVisible();
  await capturarVariantes(page, {
    ticket: "MC07-03",
    titulo: "Rascunho protegido",
    tela: "nota",
    estado: "rascunho-protegido",
  });
  await fecharSemRede(page);

  const nova = await context.newPage();
  await nova.goto(ENDERECOS.notas);
  // Nada legível fica no navegador.
  expect(await nova.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("marcada");
  await cartaoDaNota(nova, "Ata sintética").click();
  await expect(texto(nova)).toContainText("Fica marcada na quinta");
  await nova.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(nova.getByRole("heading", { name: "Duas versões" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(nova.getByRole("region", { name: "A outra versão" })).toContainText("sexta");
  await nova.getByRole("button", { name: "Ficar com a da nota" }).click();
  await expect(nova.locator(".notas-aviso")).toContainText("Ficou a versão da nota.");
  // Recebido o texto, o rascunho saiu: reabrir não pergunta nada.
  await nova.reload();
  await cartaoDaNota(nova, "Ata sintética").click();
  await expect(texto(nova)).toContainText("quinta");
  await expect(nova.getByText("Há um rascunho para retomar.")).toHaveCount(0);
  await nova.close();

  const deB = await context.newPage();
  await entrar(deB, b);
  await deB.goto(ENDERECOS.notas);
  await deB.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(deB.getByText("Há um rascunho para retomar.")).toHaveCount(0);
  await expect(texto(deB)).toHaveText("");
});

for (const salvaAntes of [true, false])
  test(`digitada antes de o rascunho guardado ser lido, a nota salva ${salvaAntes ? "antes" : "depois"} da leitura sem o apagar`, async ({
    page,
    context,
  }) => {
    context.setDefaultTimeout(15_000);
    await page.clock.install();
    await entrarEAutorizar(page, await criarConta());
    await page.getByRole("button", { name: "Nova nota", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
    await page.keyboard.type("Ata sintética");
    await texto(page).click();
    await page.keyboard.type("Primeira linha");
    await page.clock.fastForward(6_000);
    await expect(notaSalva(page)).toBeVisible();
    // Sobra um rascunho: o texto seguinte não chega ao serviço.
    await page.route("**/api/v1/comandos", (rota) => rota.abort("connectionfailed"));
    await page.keyboard.type(" que só o rascunho guardou");
    await expect(protegido(page)).toBeVisible();
    await fecharSemRede(page);

    const volta = await context.newPage();
    // O roteiro segura a chave e salta o relógio para a nota salvar. O salto venceria também o
    // prazo de 5 s do pedido da chave, e o rascunho não chegaria a ser lido: esta aba fica sem ele.
    await volta.addInitScript(() => {
      AbortSignal.timeout = () => new AbortController().signal;
    });
    let liberar = () => {};
    const espera = new Promise<void>((pronto) => {
      liberar = pronto;
    });
    await volta.route("**/api/v1/rascunhos/chave", async (rota) => {
      await espera;
      await rota.continue();
    });
    await volta.goto(ENDERECOS.notas);
    await cartaoDaNota(volta, "Ata sintética").click();
    await texto(volta).click();
    await volta.keyboard.type(" e mais");
    if (!salvaAntes) liberar();
    await volta.clock.fastForward(6_000);
    await expect(notaSalva(volta)).toBeVisible();
    liberar();
    await expect(volta.getByText("Há um rascunho para retomar.")).toBeVisible();
    // Ninguém escolheu: o texto guardado continua lá.
    await volta.reload();
    await cartaoDaNota(volta, "Ata sintética").click();
    await expect(volta.getByText("Há um rascunho para retomar.")).toBeVisible();
  });

test("criada a nota, a oferta de nota nova sai da tela e continua guardada", async ({
  page,
  context,
}) => {
  context.setDefaultTimeout(15_000);
  await entrarEAutorizar(page, await criarConta());
  // Só o rascunho fica com este texto.
  await page.route("**/api/v1/comandos", (rota) => rota.abort("connectionfailed"));
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Título" })).toBeFocused();
  await texto(page).click();
  await page.keyboard.type("Texto antigo guardado");
  await expect(protegido(page)).toBeVisible();
  await fecharSemRede(page);

  const volta = await context.newPage();
  await volta.clock.install();
  await volta.goto(ENDERECOS.notas);
  await volta.getByRole("button", { name: "Nova nota", exact: true }).click();
  await expect(volta.getByText("Há um rascunho para retomar.")).toBeVisible();
  await expect(volta.getByRole("textbox", { name: "Título" })).toBeFocused();
  await texto(volta).click();
  await volta.keyboard.type("Nota nova, outro assunto");
  await volta.clock.fastForward(6_000);
  await expect(notaSalva(volta)).toBeVisible();
  await expect(volta.getByText("Há um rascunho para retomar.")).toHaveCount(0);
  await volta.reload();
  await volta.getByRole("button", { name: "Nova nota", exact: true }).click();
  await volta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(texto(volta)).toContainText("Texto antigo guardado");
});

test("a nota grande demais para o rascunho avisa em vez de cortar", async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await entrarEAutorizar(page, await criarConta());
  await page.route("**/api/v1/comandos", (rota) => rota.abort("connectionfailed"));
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  await texto(page).click();
  await page.keyboard.insertText("a".repeat(210_000));

  await expect(page.getByText("grande demais para o rascunho protegido")).toBeVisible();
  await capturarVariantes(page, {
    ticket: "MC07-03",
    titulo: "Rascunho protegido",
    tela: "nota",
    estado: "grande-demais",
  });
  await expect(protegido(page)).toHaveCount(0);
});

test("a mudança de largura conserva a nota, o endereço em edição e o rascunho protegido", async ({
  page,
  context,
}) => {
  await entrarEAutorizar(page, await criarConta());
  await page.route("**/api/v1/comandos", (rota) => rota.abort("connectionfailed"));
  await page.getByRole("button", { name: "Nova nota", exact: true }).click();
  const titulo = page.getByRole("textbox", { name: "Título" });
  await expect(titulo).toBeFocused();
  await titulo.fill("Diário de bordo");
  await texto(page).click();
  await page.keyboard.insertText("Primeira prova em papel.");
  await expect(protegido(page)).toBeVisible();
  const barra = page.getByRole("toolbar", { name: "Formatação" });
  await barra.getByRole("button", { name: "Link", exact: true }).click();
  const endereco = page.getByLabel("Endereço do link");
  await endereco.fill("https://exemplo.invalid/prova");
  for (const largura of [390, 320, 1440]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(endereco).toHaveValue("https://exemplo.invalid/prova");
    await expect(endereco).toBeFocused();
    await expect(titulo).toHaveValue("Diário de bordo");
    await expect(texto(page)).toHaveText("Primeira prova em papel.");
  }
  await endereco.press("Escape");
  await expect(texto(page)).toBeFocused();
  await expect(protegido(page)).toBeVisible();
  await fecharSemRede(page);

  const volta = await context.newPage();
  await volta.goto(ENDERECOS.notas);
  await volta.getByRole("button", { name: "Nova nota", exact: true }).click();
  await volta.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(volta.getByRole("textbox", { name: "Título" })).toHaveValue("Diário de bordo");
  await expect(texto(volta)).toHaveText("Primeira prova em papel.");
  await expect(texto(volta).getByRole("link")).toHaveCount(0);
  await expect(notaSalva(volta)).toBeVisible({ timeout: 15_000 });
});
