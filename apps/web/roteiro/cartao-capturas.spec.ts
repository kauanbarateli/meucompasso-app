// capturas: MC19-03
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const dados = { ticket: "MC19-03", titulo: "Cartão e faturas", tela: "cartao" } as const;

test("mostra cadastro, parcelas e faturas", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  await page.getByRole("button", { name: "Cartão", exact: true }).click();
  const cartao = page.getByRole("dialog", { name: "Adicionar cartão" });
  await expect(cartao).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "cadastro" }, [1440, 768, 320]);
  await cartao.getByLabel("Nome do cartão").fill("Cartão sintético");
  await cartao.getByLabel("Dia do fechamento").selectOption("10");
  await cartao.getByLabel("Dia do vencimento").selectOption("20");
  await cartao.getByRole("button", { name: "Salvar" }).click();
  await expect(cartao).toBeHidden();
  await expect(page.getByRole("region", { name: "Cartões" })).toBeVisible();
  const resumo = page.getByRole("region", { name: "Resumo do mês" });
  await expect(
    resumo.getByRole("heading", { name: "Fatura do cartão" }).locator(".."),
  ).toContainText("R$ 0,00");
  await expect(
    resumo.getByRole("heading", { name: "Saldo após a fatura" }).locator(".."),
  ).toContainText("Sem saldo");
  await capturarVariantes(page, { ...dados, estado: "fatura-no-resumo" }, [1440, 768, 320]);
  await page.getByRole("button", { name: "Compra no cartão", exact: true }).click();
  const compra = page.getByRole("dialog", { name: "Compra no cartão" });
  await compra.getByLabel("Descrição").fill("Compra sintética");
  await compra.getByLabel("Valor total em R$").fill("0,03");
  await compra.getByLabel("Número de parcelas").fill("3");
  await compra.getByLabel("Data da compra").fill("2026-03-18");
  await expect(compra.getByRole("list", { name: "Parcelas e vencimentos" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "compra-e-parcelas" }, [1440, 768, 320]);
  await compra.getByRole("button", { name: "Salvar" }).click();
  await expect(compra).toBeHidden();
  await expect(
    resumo.getByRole("heading", { name: "Fatura do cartão" }).locator(".."),
  ).toContainText("R$ 0,01");
  await page.getByRole("button", { name: "Ver faturas de Cartão sintético" }).click();
  await capturarVariantes(page, { ...dados, estado: "faturas" }, [1440, 768, 320]);
  const faturas = page.getByRole("dialog", { name: "Faturas de Cartão sintético" });
  await faturas.getByRole("button", { name: "Pagar fatura" }).click();
  const pagamento = page.getByRole("dialog", { name: "Pagar fatura" });
  await pagamento.getByLabel("Valor pago em R$").fill("0,01");
  await expect(pagamento.getByRole("list", { name: "O que este pagamento quita" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "pagamento-e-previa" }, [1440, 768, 320]);
  await pagamento.getByRole("button", { name: "Voltar" }).click();
  await faturas.getByRole("button", { name: "Estorno, juros ou ajuste" }).click();
  const avulso = page.getByRole("dialog", { name: "Estorno, juros ou ajuste" });
  for (const tipo of ["estorno", "juros", "ajuste"]) {
    await avulso.getByLabel("O que é").selectOption(tipo);
    await capturarVariantes(page, { ...dados, estado: tipo }, [1440, 768, 320]);
  }
  await avulso.getByRole("button", { name: "Voltar" }).click();
  await faturas.getByRole("button", { name: "Excluir a compra Compra sintética" }).first().click();
  const aviso = page.locator(".financas-desfazer");
  await expect(aviso).toContainText("Compra excluída.");
  await capturarVariantes(page, { ...dados, estado: "compra-excluida" }, [1440, 768, 320]);
  await aviso.getByRole("button", { name: "Desfazer" }).click();
  await expect(aviso).toBeEmpty();
  await capturarVariantes(page, { ...dados, estado: "compra-restaurada" }, [1440, 768, 320]);
});

test("apresenta espera e falhas da leitura dos cartões", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  const url = "**/api/v1/consultas/cartoes**";
  let liberar = () => {};
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route(url, async (rota) => {
    await espera;
    await rota.fulfill({
      status: 503,
      json: { error: { code: "indisponivel", message: "Falha sintética." } },
    });
  });
  await page.goto("/financas");
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  await page.getByRole("button", { name: "Compra no cartão", exact: true }).click();
  const compra = page.getByRole("dialog", { name: "Compra no cartão" });
  await expect(compra.getByText("Carregando os cartões…")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "carregando" }, [1440, 768, 320]);
  liberar();
  await expect(compra.getByText("Não foi possível carregar os cartões.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "erro" }, [1440, 768, 320]);
  await page.unrouteAll({ behavior: "wait" });
  await page.route(url, (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.reload();
  await expect(page.getByText("Não foi possível carregar os cartões.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
});
