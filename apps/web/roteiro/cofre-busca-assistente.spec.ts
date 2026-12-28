/**
 * Com o Cofre aberto e um item de nome único, a busca (⌘K) e o assistente não o trazem. Uma
 * nota com o mesmo nome aparece nos dois, para provar que estavam funcionando. Servidores de
 * verdade sobre o banco desta execução, com o Cofre liberado só para a conta deste caso:
 * o compilado serve o Cofre e a busca; a pergunta livre vai a um de desenvolvimento, o único
 * que tem o fornecedor de IA simulado. Só dados sintéticos.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { documentoDoTexto } from "@app/notas/dominio";
import type { Page } from "@playwright/test";
import { criarConta, entrar, expect, test } from "./casca.ts";

const SITE = fileURLToPath(new URL("..", import.meta.url));
/** A primeira visita ao servidor de desenvolvimento compila a página. */
const COMPILANDO = { timeout: 120_000 };
const DEPOIS_DA_FILA = { timeout: 15_000 };

async function portaLivre() {
  const reserva = createServer().listen(0, "127.0.0.1");
  await once(reserva, "listening");
  const endereco = reserva.address();
  if (!endereco || typeof endereco === "string") throw new Error("Porta local indisponível.");
  await new Promise<void>((pronto) => reserva.close(() => pronto()));
  return endereco.port;
}

async function subir(modo: "start" | "dev", titular: string) {
  const porta = await portaLivre();
  const origem = `http://localhost:${porta}`;
  const ambiente = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: "1",
    APP_ORIGEM: origem,
    COFRE_CONTAS_DE_TESTE: titular,
    // O que o Next escolheria para este modo, e não o que o executor deixou no ambiente.
    NODE_ENV: modo === "dev" ? ("development" as const) : ("production" as const),
  };
  const processo: ChildProcess = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", modo, "-H", "localhost", "-p", String(porta)],
    { cwd: SITE, env: ambiente, stdio: "ignore" },
  );
  const saiu = once(processo, "exit");
  const parar = async () => {
    processo.kill();
    await saiu;
  };
  try {
    await expect
      .poll(async () => (await fetch(`${origem}/entrar`).catch(() => null))?.ok ?? false, {
        timeout: 120_000,
      })
      .toBe(true);
  } catch (falha) {
    await parar();
    throw falha;
  }
  return { origem, parar };
}

async function comandar(
  page: Page,
  origem: string,
  titular: string,
  command: string,
  campos: Record<string, unknown>,
) {
  const resposta = await page.request.post(`${origem}/api/v1/comandos`, {
    headers: { "x-app-account": titular, origin: origem },
    data: {
      contract: "sync/v1",
      command,
      operation_id: crypto.randomUUID(),
      entity_id: crypto.randomUUID(),
      observed_version: null,
      after: null,
      changes: Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { next }])),
      created_at: new Date().toISOString(),
    },
  });
  expect((await resposta.json()).receipt.result, command).toBe("applied");
}

/** Configura o Cofre pela tela, com senha e chave de verdade, e o deixa aberto. */
async function abrirCofreNovo(page: Page) {
  const botao = (name: string) => page.getByRole("button", { name, exact: true });
  const senha = `Frase sintética do roteiro ☆ ${randomBytes(4).toString("hex")}`;
  await page.goto("/cofre?origem=onboarding");
  await botao("Voltar à configuração").click();
  await expect(page).toHaveURL(/\/primeiro-acesso$/);
  await page.goto("/cofre?origem=onboarding");
  await botao("Configurar Cofre").first().click();
  await page.getByLabel("Senha do Cofre", { exact: true }).fill(senha);
  await page.getByRole("checkbox", { name: /ninguém recupera/ }).check();
  await botao("Gerar chave").click();
  const chave = page.getByLabel("Chave de recuperação", { exact: true });
  await expect(chave).toBeVisible({ timeout: 30_000 });
  const partes = ((await chave.textContent()) ?? "").split("-");
  await page.getByRole("checkbox", { name: /Anotei a chave/ }).check();
  await botao("Continuar").click();
  for (const campo of await page.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await page
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(partes[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
  await botao("Confirmar chave").click();
  await expect(page.getByText("Chave confirmada")).toBeVisible();
  await expect(botao("Continuar a configuração")).toBeVisible();
  const retorno = await page.context().newPage();
  await retorno.goto("/cofre?origem=onboarding");
  await retorno.getByRole("button", { name: "Continuar a configuração" }).click();
  await expect(retorno).toHaveURL(/\/primeiro-acesso$/);
  await retorno.close();
  await botao("Desbloquear").first().click();
  await page.getByLabel("Senha do Cofre", { exact: true }).fill(senha);
  await botao("Desbloquear").click();
  await expect(page.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 30_000,
  });
}

test("o item do Cofre aberto não aparece na busca nem no assistente", async ({
  browser,
  casca,
}) => {
  test.skip(casca !== "next", "O Cofre, a busca e o assistente são do serviço.");
  test.setTimeout(420_000);
  const marca = randomBytes(5).toString("hex");
  const nome = `Quartzito${marca}`;
  const usuario = `usuario-${marca}`;
  const segredo = `segredo-${marca}`;
  const acesso = await criarConta();
  const compilado = await subir("start", acesso.titular);
  let desenvolvimento: Awaited<ReturnType<typeof subir>> | undefined;
  // O cookie de `localhost` vale nas duas portas: é a mesma sessão nas duas abas.
  const contexto = await browser.newContext({
    baseURL: compilado.origem,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    viewport: { width: 1440, height: 900 },
  });
  try {
    desenvolvimento = await subir("dev", acesso.titular);
    const cofre = await contexto.newPage();
    await entrar(cofre, acesso);
    await comandar(cofre, compilado.origem, acesso.titular, "criarNota", {
      title: nome,
      content: documentoDoTexto("Nota sintética com o mesmo nome do item."),
      notebook_id: null,
    });

    // A aba do assistente é preparada antes, para a compilação não correr com o Cofre aberto.
    const assistente = await contexto.newPage();
    await assistente.goto(`${desenvolvimento.origem}/`, COMPILANDO);
    await expect(assistente.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible(
      COMPILANDO,
    );
    await comandar(assistente, desenvolvimento.origem, acesso.titular, "autorizarFonteDaIa", {
      source: { module: "notas" },
      policy: "simulador-1",
    });
    await assistente.getByRole("button", { name: "Perguntar ao Timbro" }).click(COMPILANDO);
    const conversa = assistente.getByRole("dialog", { name: "Timbro" });
    await expect(conversa.getByLabel("Sua pergunta")).toBeEnabled(COMPILANDO);

    // O que o navegador manda enquanto guarda o item: nada dele vai em claro.
    const enviados: string[] = [];
    const anotar = (pedido: { url(): string; postData(): string | null }) => {
      enviados.push(`${pedido.url()} ${pedido.postData() ?? ""}`);
    };
    cofre.on("request", anotar);
    await abrirCofreNovo(cofre);
    await cofre.getByRole("button", { name: "Novo item", exact: true }).click();
    await cofre.getByLabel("Título").fill(nome);
    await cofre.getByLabel("Usuário").fill(usuario);
    await cofre.getByLabel("Senha", { exact: true }).fill(segredo);
    await cofre.getByRole("button", { name: "Guardar", exact: true }).click();
    const item = cofre.getByRole("button", { name: `${nome}, Login`, exact: true });
    await expect(item).toBeVisible();
    cofre.off("request", anotar);
    expect(enviados.join("\n")).toContain("criarItemDoCofre");
    for (const claro of [nome, usuario, segredo]) expect(enviados.join("\n")).not.toContain(claro);
    // O Cofre não oferece o assistente.
    await expect(cofre.getByRole("button", { name: "Perguntar ao Timbro" })).toHaveCount(0);

    // ⌘K por cima do Cofre aberto: um achado só, o da nota.
    await cofre.getByRole("heading", { name: "Itens privados" }).click();
    const atalho = (await cofre.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent)))
      ? "Meta+k"
      : "Control+k";
    await cofre.keyboard.press(atalho);
    const busca = cofre.getByRole("dialog", { name: /^Buscar no / });
    await expect(cofre.getByRole("combobox", { name: "Buscar no aplicativo" })).toBeFocused();
    await cofre.keyboard.type(nome);
    // A janela tem dois avisos: o visível, enquanto procura, e o do leitor, com a quantidade.
    await expect(busca.locator(".leitor[role=status]")).toContainText(
      "1 resultado",
      DEPOIS_DA_FILA,
    );
    await expect(busca.getByRole("option")).toHaveCount(1);
    await expect(busca.getByRole("group", { name: "Notas" }).getByRole("option")).toContainText(
      nome,
    );
    for (const claro of [usuario, segredo]) await expect(busca).not.toContainText(claro);
    await cofre.keyboard.press("Escape");
    await expect(item).toBeVisible();

    // A pergunta pelo mesmo nome, com o Cofre ainda aberto na outra aba.
    await conversa.getByLabel("Sua pergunta").fill(`O que anotei sobre ${nome}?`);
    await conversa.getByRole("button", { name: "Perguntar", exact: true }).click();
    await expect(conversa.getByText("Encontrei registros nas fontes consultadas.")).toBeVisible(
      COMPILANDO,
    );
    const fontes = conversa.getByRole("list", { name: "Fontes consultadas" });
    await expect(fontes.getByRole("listitem")).toHaveCount(1);
    await expect(fontes.getByRole("listitem")).toContainText(nome);
    for (const claro of [usuario, segredo]) await expect(conversa).not.toContainText(claro);
    await expect(item).toBeVisible();
  } finally {
    await contexto.close();
    await desenvolvimento?.parar();
    await compilado.parar();
  }
});
