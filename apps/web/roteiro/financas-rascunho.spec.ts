/** As saídas de uma janela não descartam o que ainda não foi salvo. */
import type { Locator, Page } from "@playwright/test";
import { type Casca, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Finanças precisa do serviço autenticado.");

test("conta bancária protege Escape, X, Cancelar e Voltar, e fecha depois de salvar", async ({
  page,
  app,
}) => {
  await app.abrir();
  await page.goto("/financas");
  const abrir = () =>
    page.getByRole("button", { name: "Adicionar conta bancária", exact: true }).click();
  await abrir();
  let janela = page.getByRole("dialog", { name: "Adicionar conta bancária", exact: true });
  await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await abrir();
  janela = page.getByRole("dialog", { name: "Adicionar conta bancária", exact: true });
  await janela.getByLabel("Nome da conta bancária", { exact: true }).fill("Temporário");
  await janela.getByLabel("Nome da conta bancária", { exact: true }).fill("");
  await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(janela).toHaveCount(0);
  for (const saida of ["Escape", "Fechar", "Cancelar", "Voltar"] as const) {
    await abrir();
    janela = page.getByRole("dialog", { name: "Adicionar conta bancária", exact: true });
    const nome = janela.getByLabel("Nome da conta bancária", { exact: true });
    await nome.fill("Conta sintética");
    if (saida === "Escape") await page.keyboard.press("Escape");
    else if (saida === "Voltar") await page.goBack();
    else await janela.getByRole("button", { name: saida, exact: true }).click();
    await expect(
      janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
    ).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando", exact: true }).click();
    await expect(nome).toHaveValue("Conta sintética");
    await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
    await janela.getByRole("button", { name: "Descartar alterações", exact: true }).click();
    await expect(janela).toHaveCount(0);
  }
  await abrir();
  janela = page.getByRole("dialog", { name: "Adicionar conta bancária", exact: true });
  await janela.getByLabel("Nome da conta bancária", { exact: true }).fill("Conta sintética");
  await janela.getByLabel("Saldo inicial em R$", { exact: true }).fill("0");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("novo lançamento também pede confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Novo lançamento", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Novo lançamento", exact: true });
  await janela.getByLabel("Descrição", { exact: true }).fill("Lançamento sintético");
  await janela.locator("header").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando", exact: true }).click();
  await expect(janela.getByLabel("Descrição", { exact: true })).toHaveValue("Lançamento sintético");
});

async function abrirFinancas(page: Page, app: Casca) {
  await app.abrir();
  await page.goto("/financas");
}

async function criar(page: Page, nome: string) {
  const menu = page.locator("details.financas-criar");
  await menu.locator("summary").click();
  await menu.getByRole("button", { name: nome, exact: true }).click();
}

async function conferir(janela: Locator, campo: string, texto: string) {
  const entrada = janela.getByLabel(campo, { exact: true });
  const fechar = janela.locator("header").getByRole("button", { name: "Fechar", exact: true });
  await entrada.fill(texto);
  await fechar.click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando", exact: true }).click();
  await expect(entrada).toHaveValue(texto);
  await fechar.click();
  await janela.getByRole("button", { name: "Descartar alterações", exact: true }).click();
  await expect(janela).toHaveCount(0);
}

async function criarCartao(page: Page) {
  await criar(page, "Cartão");
  const janela = page.getByRole("dialog", { name: "Adicionar cartão", exact: true });
  await janela.getByLabel("Nome do cartão", { exact: true }).fill("Cartão sintético");
  await janela.getByLabel("Dia do fechamento", { exact: true }).selectOption("10");
  await janela.getByLabel("Dia do vencimento", { exact: true }).selectOption("20");
  await janela.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
}

async function criarCompra(page: Page, app: Casca, registrarCampo = false) {
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data;
  await criarCartao(page);
  await criar(page, "Compra no cartão");
  const janela = page.getByRole("dialog", { name: "Compra no cartão", exact: true });
  const descricao = janela.getByLabel("Descrição", { exact: true });
  if (registrarCampo) {
    await descricao.evaluate((campo) => {
      const pagina = window as Window & { __campoDaCompra?: Element };
      pagina.__campoDaCompra = campo;
    });
  }
  await descricao.fill("Compra sintética");
  if (registrarCampo) {
    await page.evaluate(() => {
      const pagina = window as Window & {
        __campoDaCompra?: HTMLInputElement;
        __campoDepoisDoPreenchimento?: { conectado: boolean; valor: string };
        __fimDoRegistroDeFoco?: boolean;
      };
      pagina.__fimDoRegistroDeFoco = true;
      if (pagina.__campoDaCompra)
        pagina.__campoDepoisDoPreenchimento = {
          conectado: pagina.__campoDaCompra.isConnected,
          valor: pagina.__campoDaCompra.value,
        };
    });
  }
  await janela.getByLabel("Valor total em R$", { exact: true }).fill("3,00");
  await janela.getByLabel("Número de parcelas", { exact: true }).fill("3");
  await janela.getByLabel("Data da compra", { exact: true }).fill(hoje);
  await janela.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(janela).toHaveCount(0);
}

async function abrirFaturas(page: Page) {
  await page.getByRole("button", { name: "Ver faturas de Cartão sintético", exact: true }).click();
  return page.getByRole("dialog", { name: "Faturas de Cartão sintético", exact: true });
}

test("conta a pagar preserva o rascunho", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await criar(page, "Conta a pagar");
  await conferir(
    page.getByRole("dialog", { name: "Adicionar conta", exact: true }),
    "Nome da conta",
    "Conta sintética",
  );
});

test("transferência preserva o rascunho", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await criar(page, "Transferência");
  await conferir(
    page.getByRole("dialog", { name: "Transferência", exact: true }),
    "Descrição",
    "Transferência sintética",
  );
});

test("cartão preserva o rascunho", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await criar(page, "Cartão");
  await conferir(
    page.getByRole("dialog", { name: "Adicionar cartão", exact: true }),
    "Nome do cartão",
    "Cartão sintético",
  );
});

test("compra no cartão preserva o rascunho", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await criarCartao(page);
  await criar(page, "Compra no cartão");
  await conferir(
    page.getByRole("dialog", { name: "Compra no cartão", exact: true }),
    "Descrição",
    "Compra sintética",
  );
});

test("faturas fecha sem perguntar quando só muda a escolha", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await criarCompra(page, app);
  const faturas = await abrirFaturas(page);
  await faturas.getByLabel("Fatura", { exact: true }).selectOption({ index: 1 });
  await faturas.locator("footer").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(faturas).toHaveCount(0);
  const reaberta = await abrirFaturas(page);
  await reaberta.locator("header").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(reaberta).toHaveCount(0);
});

test("pagar fatura conserva o valor ao voltar", async ({ page, app }) => {
  await page.addInitScript(() => {
    type Item = { instante: number; evento: string; alvo: string; pilha?: string | undefined };
    const pagina = window as Window & {
      __focoDoToque?: Item[];
      __fimDoRegistroDeFoco?: boolean;
    };
    const itens: Item[] = [];
    pagina.__focoDoToque = itens;
    const alvo = (elemento: Element) => {
      const controle = elemento as HTMLInputElement;
      return `${elemento.tagName}#${elemento.id} ${controle.labels?.[0]?.textContent ?? elemento.getAttribute("aria-label") ?? ""}`;
    };
    const registrar = (evento: string, elemento: Element, pilha?: string) => {
      if (pagina.__fimDoRegistroDeFoco) return;
      itens.push({ instante: Math.round(performance.now()), evento, alvo: alvo(elemento), pilha });
      if (itens.length > 120) itens.shift();
    };
    const original = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (opcoes?: FocusOptions) {
      registrar("focus()", this, new Error().stack);
      original.call(this, opcoes);
    };
    document.addEventListener(
      "focusin",
      (evento) => {
        if (evento.target instanceof Element)
          registrar("focusin", evento.target, new Error().stack);
      },
      true,
    );
  });
  await abrirFinancas(page, app);
  try {
    await criarCompra(page, app, true);
  } catch (erro) {
    const estado = await page.evaluate(() => {
      const dialogo = [...document.querySelectorAll("dialog")].find(
        (item) => item.open && item.querySelector("h2")?.textContent === "Compra no cartão",
      );
      const pagina = window as Window & {
        __campoDaCompra?: HTMLInputElement;
        __campoDepoisDoPreenchimento?: unknown;
        __focoDoToque?: unknown;
      };
      const primeiro = pagina.__campoDaCompra;
      return {
        historico: history.state,
        foco: pagina.__focoDoToque,
        primeiroCampo: primeiro && {
          conectado: primeiro.isConnected,
          valor: primeiro.value,
          mesmoCampo: dialogo?.querySelector('input[id$="-descricao"]') === primeiro,
          aposPreencher: pagina.__campoDepoisDoPreenchimento,
        },
        campos: [...(dialogo?.querySelectorAll("input, select") ?? [])].map((campo) => {
          const controle = campo as HTMLInputElement | HTMLSelectElement;
          const rastreador = controle as typeof controle & {
            _valueTracker?: { getValue(): string };
          };
          const chaveReact = Object.keys(controle).find((chave) =>
            chave.startsWith("__reactProps$"),
          );
          const propriedades = chaveReact
            ? (controle as unknown as Record<string, { value?: unknown }>)[chaveReact]
            : undefined;
          return {
            rotulo: controle.labels?.[0]?.textContent,
            valor: controle.value,
            valorReact: propriedades?.value,
            valorRastreado: rastreador._valueTracker?.getValue(),
            invalido: controle.getAttribute("aria-invalid"),
            descricao: controle.getAttribute("aria-describedby"),
          };
        }),
        alertas: [...(dialogo?.querySelectorAll('[role="alert"]') ?? [])].map(
          (alerta) => alerta.textContent,
        ),
      };
    });
    const erros = (await page.pageErrors()).map((item) => item.message);
    throw new Error(`Estado após falha da compra: ${JSON.stringify({ estado, erros })}`, {
      cause: erro,
    });
  }
  let faturas = await abrirFaturas(page);
  await faturas
    .locator("footer")
    .getByRole("button", { name: "Pagar fatura", exact: true })
    .click();
  const janela = page.getByRole("dialog", { name: "Pagar fatura", exact: true });
  await janela.getByLabel("Valor pago em R$", { exact: true }).fill("0,50");
  await janela.locator("footer").getByRole("button", { name: "Voltar", exact: true }).click();
  faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético", exact: true });
  await faturas
    .locator("footer")
    .getByRole("button", { name: "Pagar fatura", exact: true })
    .click();
  await expect(janela.getByLabel("Valor pago em R$", { exact: true })).toHaveValue("0,50");
  await janela.locator("header").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Descartar alterações", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("estorno conserva a descrição ao voltar", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await criarCompra(page, app);
  let faturas = await abrirFaturas(page);
  await faturas
    .locator("footer")
    .getByRole("button", { name: "Estorno, juros ou ajuste", exact: true })
    .click();
  const janela = page.getByRole("dialog", { name: "Estorno, juros ou ajuste", exact: true });
  await janela.getByLabel("Descrição", { exact: true }).fill("Ajuste sintético");
  await janela.locator("footer").getByRole("button", { name: "Voltar", exact: true }).click();
  faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético", exact: true });
  await faturas
    .locator("footer")
    .getByRole("button", { name: "Estorno, juros ou ajuste", exact: true })
    .click();
  await expect(janela.getByLabel("Descrição", { exact: true })).toHaveValue("Ajuste sintético");
  await janela.locator("header").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Descartar alterações", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("meta preserva o rascunho", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await page.getByRole("button", { name: "Nova meta", exact: true }).click();
  await conferir(
    page.getByRole("dialog", { name: "Nova meta", exact: true }),
    "Nome da meta",
    "Meta sintética",
  );
});

test("aporte preserva o rascunho", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await page.getByRole("button", { name: "Nova meta", exact: true }).click();
  const meta = page.getByRole("dialog", { name: "Nova meta", exact: true });
  await meta.getByLabel("Nome da meta", { exact: true }).fill("Meta sintética");
  await meta.getByLabel("Valor da meta em R$", { exact: true }).fill("100,00");
  await meta.getByLabel("Prazo", { exact: true }).fill("2030-12-18");
  await meta.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(meta).toHaveCount(0);
  await page
    .getByRole("button", { name: "Registrar aporte em Meta sintética", exact: true })
    .click();
  await conferir(
    page.getByRole("dialog", { name: "Registrar aporte", exact: true }),
    "Valor do aporte em R$",
    "10,00",
  );
});

test("limites de orçamento conservam o valor ao ocultar", async ({ page, app }) => {
  await abrirFinancas(page, app);
  await page.getByRole("button", { name: "Definir limites", exact: true }).click();
  const janela = page.getByRole("dialog", { name: /^Limites de / });
  const limite = janela.getByLabel("Limite de Alimentação em R$", { exact: true });
  await limite.fill("45,00");
  await page
    .locator('button[aria-label="Ocultar valores"]')
    .evaluate((botao: HTMLButtonElement) => botao.click());
  await expect(janela.getByText("Valores ocultos", { exact: true })).toBeVisible();
  await page
    .locator('button[aria-label="Mostrar valores"]')
    .evaluate((botao: HTMLButtonElement) => botao.click());
  await expect(limite).toHaveValue("45,00");
  await janela.locator("header").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Descartar alterações", exact: true }).click();
  await expect(janela).toHaveCount(0);
});

test("índices escritos na importação pedem confirmação", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  await page.getByRole("button", { name: "Adicionar conta bancária", exact: true }).click();
  let janela = page.getByRole("dialog", { name: "Adicionar conta bancária", exact: true });
  await janela.getByLabel("Nome da conta bancária", { exact: true }).fill("Banco sintético");
  await janela.getByLabel("Saldo inicial em R$", { exact: true }).fill("0");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  await page.getByRole("button", { name: "Importar extrato", exact: true }).click();
  janela = page.getByRole("dialog", { name: "Importar extrato", exact: true });
  await janela.getByLabel("Arquivo do extrato", { exact: true }).setInputFiles({
    name: "extrato.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Data;Descrição;Valor\n"),
  });
  await janela.getByLabel("Coluna da data", { exact: true }).fill("4");
  await janela.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando", exact: true }).click();
  await expect(janela.getByLabel("Coluna da data", { exact: true })).toHaveValue("4");
});

test("voltar da edição da conta preserva os campos escritos", async ({ page, app }) => {
  await app.abrir();
  await page.goto("/financas");
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data;
  await criar(page, "Conta a pagar");
  let janela = page.getByRole("dialog", { name: "Adicionar conta", exact: true });
  await janela.getByLabel("Nome da conta", { exact: true }).fill("Conta sintética");
  await janela.getByLabel("Valor em R$", { exact: true }).fill("10,00");
  await janela.getByLabel(/^Vencimento(?: em |$)/).fill(hoje);
  await janela.getByRole("button", { name: "Salvar conta", exact: true }).click();
  await expect(janela).toHaveCount(0);
  await expect
    .poll(async () => {
      const leitura = await page.request.get("/api/v1/consultas/contasDoMes", {
        headers: app.cabecalhos(),
      });
      if (!leitura.ok()) return false;
      const { contas } = (await leitura.json()).data;
      return contas.some((conta: { nome: string }) => conta.nome === "Conta sintética");
    })
    .toBe(true);
  await page.getByRole("button", { name: /Conta sintética/ }).click();
  janela = page.getByRole("dialog", { name: "Conta sintética", exact: true });
  await janela.getByRole("button", { name: "Editar conta", exact: true }).click();
  janela = page.getByRole("dialog", { name: "Editar conta", exact: true });
  await janela.getByLabel("Nome da conta", { exact: true }).fill("Edição preservada");
  await janela.getByRole("button", { name: "Voltar", exact: true }).click();
  janela = page.getByRole("dialog", { name: "Conta sintética", exact: true });
  await janela.getByRole("button", { name: "Editar conta", exact: true }).click();
  janela = page.getByRole("dialog", { name: "Editar conta", exact: true });
  await expect(janela.getByLabel("Nome da conta", { exact: true })).toHaveValue(
    "Edição preservada",
  );
  await janela.locator("header").getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(
    janela.getByRole("heading", { name: "Descartar alterações?", exact: true }),
  ).toBeVisible();
});

test("uma releitura atrasada dos cartões conserva a compra digitada", async ({ page, app }) => {
  await abrirFinancas(page, app);
  const resposta = await page.request.get("/api/v1/consultas/contasDoMes", {
    headers: app.cabecalhos(),
  });
  expect(resposta.ok()).toBe(true);
  const { hoje } = (await resposta.json()).data;
  await criarCartao(page);
  await expect(page.getByRole("button", { name: "Ver faturas de Cartão sintético" })).toBeVisible();

  let liberar = () => {};
  let avisarPedido = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  const pedidoAtrasado = new Promise<void>((resolver) => {
    avisarPedido = resolver;
  });
  let primeiro = true;
  await page.route("**/api/v1/consultas/cartoes**", async (rota) => {
    if (primeiro) {
      primeiro = false;
      avisarPedido();
      await espera;
    }
    await rota.continue();
  });
  try {
    // Retomar Finanças relê o extrato e, em seguida, a lista da tela.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await pedidoAtrasado;
    await criar(page, "Compra no cartão");
    const compra = page.getByRole("dialog", { name: "Compra no cartão", exact: true });
    const descricao = compra.getByLabel("Descrição", { exact: true });
    await descricao.fill("Compra sintética");
    await compra.getByLabel("Valor total em R$", { exact: true }).fill("3,00");
    await compra.getByLabel("Número de parcelas", { exact: true }).fill("3");
    await compra.getByLabel("Data da compra", { exact: true }).fill(hoje);
    const respostaAtrasada = page.waitForResponse("**/api/v1/consultas/cartoes**");
    liberar();
    expect((await respostaAtrasada).ok()).toBe(true);
    await expect(descricao).toHaveValue("Compra sintética");
    await expect(compra.getByLabel("Valor total em R$", { exact: true })).toHaveValue("3,00");
    await expect(compra.getByLabel("Número de parcelas", { exact: true })).toHaveValue("3");
    await expect(compra.getByLabel("Data da compra", { exact: true })).toHaveValue(hoje);
    await compra.locator("footer").getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(compra).toHaveCount(0);
  } finally {
    liberar();
    await page.unrouteAll({ behavior: "wait" });
  }
});
