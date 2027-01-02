// capturas: mc30-01ms104finance --project=memoria --project=safari --data-de-hoje
/** A própria janela, com ponte de teste e banco local ou Finanças em memória, sem rede e sem extrato pessoal. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    plugins: [
      {
        name: "financas-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { financeInMemory, chooseStatement } from "../tela/financas-memoria.tsx";\n' +
            'import { StatementOnMac } from "@app/financas/interface";\n' +
            code.replace(
              "<TelaLocal dados={dados} copia={copiaDoMac()} />",
              '{location.search === "?disco" ? <TelaLocal dados={dados} copia={copiaDoMac()} /> : <StatementOnMac value={chooseStatement}><TelaLocal dados={financeInMemory(dados)} copia={copiaDoMac()} /></StatementOnMac>}',
            )
          );
        },
      },
    ],
    build: { write: false },
    logLevel: "error",
  });
  for (const parte of Array.isArray(pacote) ? pacote : [pacote]) {
    if (!("output" in parte)) continue;
    for (const item of parte.output)
      arquivos.set(
        `/${item.fileName}`,
        item.type === "chunk" ? item.code : Buffer.from(item.source),
      );
  }
});

const botao = (p: Page | Locator, name: string) => p.getByRole("button", { name, exact: true });
const link = (p: Page, name: string) => p.getByRole("link", { name, exact: true });
const erros: string[] = [];

async function abrir(page: Page, tema: "claro" | "grafite" = "claro", mode = "") {
  erros.length = 0;
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body = arquivos.get(url.pathname);
    if (url.origin !== origem || !body) {
      erros.push(url.pathname);
      return route.abort();
    }
    const contentType = url.pathname.endsWith(".html")
      ? "text/html; charset=utf-8"
      : url.pathname.endsWith(".css")
        ? "text/css"
        : url.pathname.endsWith(".svg")
          ? "image/svg+xml"
          : "application/javascript";
    return route.fulfill({ body, contentType });
  });
  await page.exposeFunction(
    "pedido",
    async (mensagem: {
      type: string;
      caminho?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
      if (mensagem.type === "escolherExtrato" && mode === "disco") {
        return {
          contract,
          ok: true,
          data: {
            name: "folha.OFX",
            content: btoa(
              '<?xml version="1.0" encoding="UTF-8"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF><BANKACCTFROM><BANKID>001</BANKID><ACCTID>0007</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20270116</DTPOSTED><TRNAMT>-118.95</TRNAMT><FITID>t1</FITID><NAME>Marcenaria</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
            ),
          },
        };
      }
      if (mensagem.type === "copiaLocal" && mensagem.action === "estado")
        return {
          contract,
          ok: true,
          data: {
            pasta: null,
            ultima: null,
            chaveConfirmada: false,
            emAndamento: false,
            erro: null,
          },
        };
      if (mensagem.type === "fotos" && mensagem.action === "ler")
        return { contract, ok: true, data: null };
      if (mensagem.type === "notas") {
        if (mensagem.action === "parar") return { contract, ok: true, data: null };
        return ponte.canal.postMessage(mensagem);
      }
      if (mensagem.action === "motorLer")
        return { contract, ok: true, data: { ...(await disco.porta.carregar()), proxima: null } };
      if (mensagem.action !== "motorGravar") {
        erros.push(mensagem.action);
        throw new Error(mensagem.action);
      }
      const revisao = await disco.porta.gravar(mensagem.revisao, mensagem.mudancas);
      return { contract, ok: true, data: { revisao } };
    },
  );
  await page.addInitScript(() => {
    const ponte = { postMessage: (message: unknown) => Reflect.get(window, "pedido")(message) };
    Object.assign(window, { webkit: { messageHandlers: { ponte } } });
  });
  await page.clock.setFixedTime(new Date("2027-01-16T14:00:00Z"));
  await page.goto(`${origem}/index.html?${mode}`);
  await page.getByRole("button", { name: "Pular configuração" }).click();
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.locator("aside a")).toHaveText([
    "Painel",
    "Tarefas",
    "Notas",
    "Projetos",
    "Agenda",
    "Hábitos",
    "Estudos",
    "Biblioteca",
    "Finanças",
    "Ajustes",
  ]);
  await botao(page, "Abrir menu").press("Space");
  await link(page, "Biblioteca").press("ArrowDown");
  await expect(link(page, "Finanças")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#financas h1")).toBeFocused();
  if (mode !== "failure") await expect(page.locator(".financas-resumo")).toBeVisible();
}

test.afterEach(() => expect(erros).toEqual([]));

async function foto(page: Page, nome: string) {
  expect(await page.locator("body").innerText()).not.toMatch(
    /30 dias|sincroniz|ClickUp|em breve|delegar|entrar na conta|outro aparelho|internet|conexão|servidor|foto própria/i,
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  });
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("main, .menu, body, dialog[open]")].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: `../../test-results/fidelidade/moldura/${test.info().project.name}-financas-${nome}.png`,
      animations: "disabled",
      scale: "css",
    });
}

const modal = (page: Page) => page.locator("#financas dialog[open]");
const press = (p: Page | Locator, name: string) => botao(p, name).press("Enter");
const balance = (page: Page) => page.locator(".financas-grande");
const spent = (page: Page) => page.locator(".financas-gasto");
const bill = (page: Page, name: string) =>
  page.locator(".financas-do-mes button").filter({ hasText: name });
const recent = (page: Page) => page.locator(".financas-lancamentos");
async function start(page: Page, name: string) {
  await page.locator(".financas-criar summary").press("Enter");
  await press(page.locator(".financas-criar"), name);
  await expect(modal(page)).toBeVisible();
}
async function close(page: Page) {
  await page.keyboard.press("Escape");
  await expect(modal(page)).toHaveCount(0);
}
async function privateView(page: Page) {
  await expect(page.locator("#financas")).toContainText("Valores ocultos");
  await expect(page.locator("#financas")).not.toContainText(
    /R\$|\d+,\d\d|Feira do bairro|Luz do ateliê|Mesa de desenho|Viagem ao litoral/,
  );
  await expect(
    page.locator(
      "#financas input, #financas svg[aria-label*='R$'], #financas [title*='R$'], #financas .financas-historico",
    ),
  ).toHaveCount(0);
  expect(await page.locator("#financas").ariaSnapshot()).not.toMatch(/R\$|\d+,\d\d/);
}

for (const theme of ["claro", "grafite"] as const) {
  test(`Finanças · visão geral, orçamento e contas · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    await expect(balance(page)).toContainText("4.445,00");
    await expect(spent(page)).toContainText("1.615,00");
    await expect(page.getByText("Viagem ao litoral", { exact: true }).first()).toBeVisible();
    await expect(bill(page, "Luz do ateliê")).toBeInViewport();
    await foto(page, `${theme}-inicio`);
    await page.setViewportSize({ width: 900, height: 600 });
    await expect(bill(page, "Luz do ateliê")).toBeInViewport();
    await expect(spent(page)).toBeInViewport();
    await foto(page, `${theme}-estreita`);
    await page.setViewportSize({ width: 1240, height: 820 });
    await press(page, "Orçamento");
    await expect(page.locator("#financas h1")).toHaveText("Orçamento");
    await foto(page, `${theme}-orcamento`);
    await press(page, "Editar limites");
    await expect(modal(page).getByLabel(/Limite de Moradia/i)).toBeVisible();
    await foto(page, `${theme}-limites`);
    await close(page);
    await press(page, "Contas");
    await expect(page.locator("#financas")).toContainText("Encomenda de gravuras");
    await foto(page, `${theme}-contas`);
    await press(page, "Mês seguinte");
    await expect(page.locator(".financas-cabecalho")).toContainText("Fevereiro");
    await press(page, "Mês anterior");
    await expect(bill(page, "Plano de celular")).toBeVisible();
  });

  test(`Finanças · ocultar em cada seção e na janela aberta · ${theme}`, async ({ page }) => {
    await abrir(page, theme, "hidden");
    await privateView(page);
    await foto(page, `${theme}-oculto`);
    for (const section of ["Orçamento", "Contas", "Visão geral"]) {
      await press(page, section);
      await privateView(page);
    }
    const dialog = modal(page);
    await press(page, "Novo lançamento");
    await expect(dialog).toContainText("Valores ocultos");
    await privateView(page);
    await foto(page, `${theme}-janela-oculta`);
    await press(dialog, "Mostrar valores e continuar");
    await dialog.getByLabel("Valor em R$").fill("762,54");
    await press(dialog, "Ocultar valores");
    await expect(dialog).toContainText("Valores ocultos");
    await privateView(page);
    await press(dialog, "Mostrar valores e continuar");
    await expect(dialog.getByLabel("Valor em R$")).toHaveValue("762,54");
    await dialog.getByLabel("Valor em R$").fill("");
    await close(page);
    await expect(botao(page, "Novo lançamento")).toBeFocused();
    await bill(page, "Luz do ateliê").press("Enter");
    await expect(dialog).toContainText("148,90");
    await press(dialog, "Ocultar valores");
    await expect(dialog).toContainText("Valores ocultos");
    await privateView(page);
    await close(page);
    await press(page, "Mostrar valores");
    await expect(balance(page)).toContainText("4.445,00");
  });

  test(`Finanças · lançamento, transferência e baixa com desfazer · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    const dialog = modal(page);
    await press(page, "Novo lançamento");
    await dialog.getByLabel("Descrição").fill("Material de desenho");
    await dialog.getByLabel("Valor em R$").fill("45,79");
    await dialog.getByLabel("Conta bancária").selectOption({ label: "Conta do dia" });
    await dialog.getByLabel("Categoria").selectOption({ label: "Educação" });
    await foto(page, `${theme}-lancamento`);
    await press(dialog, "Salvar");
    await expect(balance(page)).toContainText("4.399,21");
    await expect(spent(page)).toContainText("1.660,79");
    await start(page, "Transferência");
    await dialog.getByLabel("Descrição").fill("Guardar para julho");
    await dialog.getByLabel("Valor em R$").fill("210,00");
    await dialog.getByLabel("De qual conta").selectOption({ label: "Conta do dia" });
    await dialog.getByLabel("Para qual conta").selectOption({ label: "Reserva" });
    await foto(page, `${theme}-transferencia`);
    await press(dialog, "Salvar");
    await expect(recent(page)).toContainText("Guardar para julho");
    await expect(balance(page)).toContainText("4.399,21");
    await expect(page.locator(".financas-bancos")).toContainText("1.120,00");
    await bill(page, "Luz do ateliê").press("Enter");
    await press(dialog, "Registrar pagamento");
    await dialog.getByLabel("Conta bancária").selectOption({ label: "Conta do dia" });
    await foto(page, `${theme}-baixa`);
    await press(dialog, "Confirmar pagamento");
    await expect(balance(page)).toContainText("4.250,31");
    await press(page.locator(".financas-desfazer"), "Desfazer");
    await expect(balance(page)).toContainText("4.399,21");
  });

  test(`Finanças · meta, fatura e parcelas · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    const dialog = modal(page);
    await press(page, "Registrar aporte em Viagem ao litoral");
    await dialog.getByLabel("Valor do aporte em R$").fill("50,00");
    await foto(page, `${theme}-aporte`);
    await press(dialog, "Registrar");
    await expect(page.locator(".metas")).toContainText("960,00");
    await start(page, "Compra no cartão");
    await dialog.getByLabel("Descrição").fill("Kit de pincéis");
    await dialog.getByLabel("Valor total em R$").fill("100,00");
    await dialog.getByLabel("Número de parcelas").fill("3");
    const parts = dialog.getByRole("list", { name: "Parcelas e vencimentos" });
    await expect(parts.getByRole("listitem")).toHaveCount(3);
    await expect(parts).toContainText("33,34");
    await foto(page, `${theme}-parcelas`);
    await press(dialog, "Salvar");
    await expect(page.locator(".financas-fatura")).toContainText("273,34");
    await press(page, "Ver faturas de Horizonte");
    await expect(dialog).toContainText("Kit de pincéis");
    await expect(page.locator("#financas dialog")).toHaveCount(1);
    await foto(page, `${theme}-fatura`);
    await press(dialog, "Ocultar valores");
    await privateView(page);
  });

  test(`Finanças · prévia, vínculo, repetição e reversão · ${theme}`, async ({ page }) => {
    await abrir(page, theme);
    const dialog = modal(page);
    await press(page, "Importar extrato");
    await press(dialog, "Escolher arquivo");
    await expect(botao(dialog, "Ver prévia")).toBeDisabled();
    await page.evaluate(() => {
      Reflect.set(window, "testStatement", {
        name: "janeiro.csv",
        content: btoa(
          "data;descricao;valor\n15/01/2027;Livraria;-84,30\n16/01/2027;Papelaria;-23,10",
        ),
      });
    });
    await press(dialog, "Escolher arquivo");
    await expect(dialog).toContainText("janeiro.csv");
    await foto(page, `${theme}-importar`);
    await press(dialog, "Ver prévia");
    await expect(dialog).toContainText("Possível vínculo");
    await expect(dialog).toContainText("1 novo · 1 possível repetição");
    await expect(botao(dialog, "Confirmar importação")).toBeDisabled();
    await foto(page, `${theme}-previa`);
    await press(dialog, "Ir para próxima escolha");
    const choice = dialog.getByLabel(/O que fazer com a linha/).first();
    await expect(choice).toBeFocused();
    await choice.selectOption({ index: 3 });
    await press(dialog, "Confirmar importação");
    await expect(dialog).toContainText("Importação concluída");
    await expect(balance(page)).toContainText("4.421,90");
    await foto(page, `${theme}-importado`);
    await press(dialog, "Escolher arquivo");
    await press(dialog, "Ver prévia");
    await expect(dialog.getByText("Já importada", { exact: false })).toHaveCount(2);
    await expect(botao(dialog, "Confirmar importação")).toBeDisabled();
    await foto(page, `${theme}-repetido`);
    await press(dialog, "Voltar ao arquivo");
    await press(dialog, "Desfazer importação");
    await foto(page, `${theme}-desfazer`);
    await press(dialog, "Confirmar desfazer importação");
    await expect(dialog).toContainText("Importação desfeita.");
    await expect(balance(page)).toContainText("4.445,00");
    await expect(recent(page)).toContainText("Livraria da praça");
    await expect(recent(page)).not.toContainText("Papelaria");
  });
}
test("Finanças · sem saldo, primeira conta, excluir e restaurar", async ({ page }) => {
  await abrir(page, "claro", "empty");
  await expect(balance(page)).toHaveText("Sem saldo");
  await foto(page, "vazio");
  await expect(botao(page, "Adicionar conta bancária")).toBeInViewport();
  await press(page, "Adicionar conta bancária");
  const dialog = modal(page);
  await dialog.getByLabel("Nome da conta bancária").fill("Conta de teste");
  await dialog.getByLabel("Saldo inicial em R$").fill("2350,00");
  await foto(page, "banco");
  await press(dialog, "Salvar");
  await expect(balance(page)).toContainText("2.350,00");
  await press(page, "Nova conta");
  await dialog.getByLabel("Nome da conta", { exact: true }).fill("Luz da oficina");
  await dialog.getByLabel("Valor em R$").fill("115,22");
  await dialog.getByLabel(/^Vencimento/).fill("2027-01-18");
  await foto(page, "nova-conta");
  await press(dialog, "Salvar conta");
  await bill(page, "Luz da oficina").press("Enter");
  await press(dialog, "Excluir conta");
  await expect(bill(page, "Luz da oficina")).toHaveCount(0);
  await press(page.locator(".financas-desfazer"), "Desfazer");
  await expect(bill(page, "Luz da oficina")).toBeVisible();
});
test("Finanças · erro de leitura sem saldo antigo, tentar de novo", async ({ page }) => {
  await abrir(page, "claro", "failure");
  await expect(page.locator("#financas")).toContainText("Não foi possível ler as finanças.");
  await expect(balance(page)).toHaveCount(0);
  await foto(page, "falha");
  await press(page, "Tentar de novo");
  await expect(balance(page)).toContainText("4.445,00");
});
test("Finanças · recusa tamanho e formato, oculta prévia OFX", async ({ page }) => {
  await abrir(page, "grafite");
  await press(page, "Importar extrato");
  const dialog = modal(page);
  await page.evaluate(() =>
    Reflect.set(window, "testStatement", { name: "teste.txt", content: "QQ==" }),
  );
  await press(dialog, "Escolher arquivo");
  await expect(dialog.getByRole("alert")).toContainText("Escolha um CSV ou OFX");
  await page.evaluate(() =>
    Reflect.set(window, "testStatement", {
      name: "extenso.csv",
      content: btoa("a".repeat(2000001)),
    }),
  );
  await press(dialog, "Escolher arquivo");
  await expect(dialog.getByRole("alert")).toContainText("até 2 MB");
  await page.evaluate(() =>
    Reflect.set(window, "testStatement", {
      name: "conta.ofx",
      content: btoa(
        '<?xml version="1.0" encoding="UTF-8"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>BRL</CURDEF><BANKACCTFROM><BANKID>001</BANKID><ACCTID>0007</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20270116</DTPOSTED><TRNAMT>-118.95</TRNAMT><FITID>t1</FITID><NAME>Marcenaria</NAME></STMTTRN></BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
      ),
    }),
  );
  await press(dialog, "Escolher arquivo");
  await press(dialog, "Ver prévia");
  await expect(dialog).toContainText("Marcenaria");
  await foto(page, "ofx");
  await press(dialog, "Ocultar valores");
  await privateView(page);
  await expect(dialog).not.toContainText(/Marcenaria|conta.ofx/);
});

for (const theme of ["claro", "grafite"] as const) {
  test(`Finanças · Excluídas, restaurar e esvaziar a pedido · ${theme}`, async ({ page }) => {
    await abrir(page, theme, "trash");
    const section = page.locator(".financas-excluidas");
    await bill(page, "Plano de celular").press("Enter");
    await press(modal(page), "Excluir conta");
    await expect(bill(page, "Plano de celular")).toHaveCount(0);
    await press(page, "Excluídas");
    await expect(section.locator("li")).toHaveCount(7);
    await expect(section.locator("li").first()).toContainText("Plano de celular");
    await foto(page, `${theme}-excluidas`);
    await press(section, "Ocultar valores");
    await privateView(page);
    await expect(section.locator("li")).toHaveCount(0);
    await expect(botao(section, "Esvaziar")).toHaveCount(0);
    await press(section, "Mostrar valores");
    await press(section, "Restaurar Plano de celular");
    await expect(section.locator("li")).toHaveCount(6);
    await press(section, "Esvaziar");
    const confirm = section.locator('dialog[role="alertdialog"]');
    await expect(confirm).toBeVisible();
    await expect(botao(confirm, "Cancelar")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(botao(section, "Esvaziar")).toBeFocused();
    await expect(section.locator("li")).toHaveCount(6);
    await page.keyboard.press("Enter");
    await expect(confirm).toBeVisible();
    await expect(botao(confirm, "Cancelar")).toBeFocused();
    await foto(page, `${theme}-esvaziar`);
    await press(confirm, "Esvaziar");
    await expect(section).toContainText("Nenhum item excluído.");
    await press(page, "Visão geral");
    await expect(bill(page, "Plano de celular")).toBeVisible();
    await expect(balance(page)).toContainText("4.445,00");
  });
}

test("Finanças · valor mensal a receber e sigilo no detalhe", async ({ page }) => {
  await abrir(page, "claro");
  await start(page, "Valor a receber");
  const dialog = modal(page);
  await dialog.getByLabel("Nome do valor").fill("Oficina de aquarela");
  await dialog.getByLabel("Valor em R$").fill("280,00");
  await dialog.getByLabel("Previsto para").fill("2027-01-19");
  await dialog.getByLabel("Repetição").selectOption("mensal");
  await dialog.getByLabel("Repetir até").fill("2027-05-19");
  await foto(page, "receber");
  await press(dialog, "Salvar valor");
  const row = page.locator("#financas button").filter({ hasText: "Oficina de aquarela" });
  await expect(row).toContainText("280,00");
  await row.press("Enter");
  await expect(dialog).toContainText("Repete todo mês");
  await press(dialog, "Ocultar valores");
  await privateView(page);
  await expect(page.locator("#financas")).not.toContainText("Oficina de aquarela");
});

// Cada janela deve retirar também os valores do formulário e da árvore de acessibilidade.
for (const name of [
  "banco",
  "limites",
  "meta",
  "aporte",
  "cartão",
  "compra",
  "transferência",
  "dia",
] as const) {
  test(`Finanças · privacidade da janela de ${name}`, async ({ page }) => {
    await abrir(page, "grafite");
    const dialog = modal(page);
    switch (name) {
      case "banco":
        await page.locator(".financas-bancos button").first().press("Enter");
        break;
      case "limites":
        await press(page, "Orçamento");
        await press(page, "Editar limites");
        break;
      case "meta":
        await press(page, "Editar a meta Viagem ao litoral");
        break;
      case "aporte":
        await press(page, "Registrar aporte em Viagem ao litoral");
        break;
      case "cartão":
        await press(page, "Editar o cartão Horizonte");
        break;
      case "compra":
        await start(page, "Compra no cartão");
        break;
      case "transferência":
        await start(page, "Transferência");
        break;
      case "dia":
        await page.locator(".gastos-dias button").first().press("Enter");
        break;
    }
    await press(dialog, "Ocultar valores");
    await expect(dialog).toContainText("Valores ocultos");
    await privateView(page);
    await expect(botao(dialog, "Mostrar valores e continuar")).toBeVisible();
    await foto(page, `oculto-${name.normalize("NFD").replace(/\p{Mark}/gu, "")}`);
    await close(page);
    await privateView(page);
  });
}

for (const theme of ["claro", "grafite"] as const) {
  test(`Disco · mês da busca, recentes, privacidade e Painel · ${theme}`, async ({ page }) => {
    await abrir(page, theme, "disco");
    const dialog = modal(page);
    const block = page.locator('[data-block="financas"]');
    const search = page.getByRole("combobox", { name: "Buscar no aplicativo" });
    const result = page.locator(".busca-linha").filter({ hasText: "Guaches" });
    await press(page, "Adicionar conta bancária");
    await dialog.getByLabel("Nome da conta bancária").fill("Carteira");
    await dialog.getByLabel("Saldo inicial em R$").fill("2000,00");
    await press(dialog, "Salvar");
    await expect(balance(page)).toContainText("2.000,00");
    for (const [name, date, value, total] of [
      ["Guaches", "2026-12-18", "125,30", "1.874,70"],
      ["Pincéis", "2027-01-12", "51,75", "1.822,95"],
    ] as const) {
      await press(page, "Novo lançamento");
      await dialog.getByLabel("Descrição").fill(name);
      await dialog.getByLabel("Valor em R$").fill(value);
      await dialog.getByLabel("Dia", { exact: true }).fill(date);
      await dialog.getByLabel("Conta bancária").selectOption({ label: "Carteira" });
      await press(dialog, "Salvar");
      await expect(balance(page)).toContainText(total);
    }
    await expect(spent(page)).toContainText("51,75");
    await link(page, "Painel").press("Enter");
    await expect(block).toContainText("1.822,95");
    await expect(block).toContainText("51,75");
    await foto(page, `${theme}-disco-painel`);
    for (const first of [true, false]) {
      await page.keyboard.press("Control+k");
      await expect(search).toBeFocused();
      if (first) await search.fill("guaches");
      await expect(result).toBeVisible();
      if (first) await foto(page, `${theme}-disco-busca`);
      await result.click();
      await expect(dialog.getByLabel("Descrição")).toHaveValue("Guaches");
      await expect(dialog.getByLabel("Dia", { exact: true })).toHaveValue("2026-12-18");
      await close(page);
      await link(page, "Painel").press("Enter");
    }
    await press(block, "Ocultar valores");
    await expect(block).toContainText("Valores ocultos");
    expect(await block.ariaSnapshot()).not.toMatch(/R\$|1\.822|51,75/);
    await page.keyboard.press("Control+k");
    await expect(search).toBeFocused();
    await expect(page.locator(".busca-vazio")).toContainText(
      "O que você abrir pela busca aparece aqui.",
    );
    await expect(result).toHaveCount(0);
    await search.fill("guaches");
    await expect(page.locator(".busca-vazio")).toHaveText(/^Nada encontrado( neste Mac)?\.$/);
    await foto(page, `${theme}-disco-busca-oculta`);
    await page.keyboard.press("Escape");
    await expect(search).toHaveCount(0);
    await press(block, "Ver finanças");
    await privateView(page);
    await page.reload();
    await botao(page, "Abrir menu").press("Space");
    await link(page, "Finanças").press("Enter");
    await privateView(page);
    await press(page, "Mostrar valores");
    await expect(balance(page)).toContainText("1.822,95");
    await press(page, "Ocultar valores");
    await privateView(page);
    await link(page, "Painel").press("Enter");
    await expect(block).toContainText("Valores ocultos");
    await foto(page, `${theme}-disco-oculto`);
    await press(block, "Mostrar valores");
    await expect(block).toContainText("1.822,95");
  });
}
test("Disco · ponte OFX, duplicata e reversão", async ({ page }) => {
  await abrir(page, "claro", "disco");
  const dialog = modal(page);
  await press(page, "Adicionar conta bancária");
  await dialog.getByLabel("Nome da conta bancária").fill("Carteira");
  await dialog.getByLabel("Saldo inicial em R$").fill("500,00");
  await press(dialog, "Salvar");
  await expect(balance(page)).toContainText("500,00");
  for (const first of [true, false]) {
    await press(page, "Importar extrato");
    await press(dialog, "Escolher arquivo");
    await expect(dialog).toContainText("folha.OFX");
    await press(dialog, "Ver prévia");
    await expect(dialog).toContainText("Marcenaria");
    if (first) {
      await foto(page, "disco-ofx");
      await press(dialog, "Confirmar importação");
      await expect(dialog).toContainText("Importação concluída");
      await expect(balance(page)).toContainText("381,05");
      await close(page);
    } else {
      await expect(dialog).toContainText("Já importada");
      await expect(botao(dialog, "Confirmar importação")).toBeDisabled();
      await press(dialog, "Voltar ao arquivo");
      await press(dialog, "Desfazer importação");
      await press(dialog, "Confirmar desfazer importação");
      await expect(dialog).toContainText("Importação desfeita.");
      await expect(balance(page)).toContainText("500,00");
    }
  }
});

