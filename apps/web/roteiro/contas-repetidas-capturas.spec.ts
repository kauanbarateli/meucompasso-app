// capturas: MC18-03
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const dados = { ticket: "MC18-03", titulo: "Contas que se repetem", tela: "contas" } as const;

test("mostra a escolha de valor a receber e a repetição de uma conta", async ({
  page,
  app,
  casca,
}) => {
  test.skip(
    process.env.CAPTURAS !== "1" || casca !== "memoria",
    "Capturas pedidas na casca sintética.",
  );
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  await page.locator('nav a[href="/financas"]').first().click();
  await expect(page.getByText("Nenhuma conta a pagar neste mês.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "vazio" }, [1440, 768, 320]);
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  await capturarVariantes(page, { ...dados, estado: "escolher-tipo" }, [1440, 768, 320]);
  await page.getByRole("button", { name: "Valor a receber" }).click();
  const receber = page.getByRole("dialog", { name: "Adicionar valor a receber" });
  await expect(receber).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "valor-a-receber" }, [1440, 768, 320]);
  await receber.getByRole("button", { name: "Cancelar" }).click();
  await page.locator('summary[aria-label="Outras opções de criação"]').click();
  await page.getByRole("button", { name: "Conta a pagar", exact: true }).click();
  const conta = page.getByRole("dialog", { name: "Adicionar conta" });
  await conta.getByLabel("Nome da conta").fill("Conta sintética");
  await conta.getByLabel("Valor em R$").fill("0,01");
  await conta.getByLabel("Vencimento").fill("2026-03-18");
  await conta.getByLabel("Repetição").selectOption("mensal");
  await expect(conta.getByLabel("Repetir até (opcional)")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "repeticao-mensal" }, [1440, 768, 320]);
});

test("mostra previsão e edição de uma repetição sintética", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  const id = "00000000-0000-4000-8000-000000000001";
  const linha = {
    id,
    version: 1,
    nome: "Conta sintética",
    valor: 1,
    vencimento: "2026-03-18",
    horaDoAviso: null,
    pagaEm: null,
  };
  const privacidade = {
    oculto: false,
    versaoDaPreferencia: 1,
    hoje: "2026-03-18",
    fuso: "America/Sao_Paulo",
  };
  const repeticao = {
    id: "00000000-0000-4000-8000-000000000002",
    version: 1,
    frequencia: "mensal",
    nome: linha.nome,
    valor: 1,
    horaDoAviso: null,
    ate: null,
    pausada: false,
    sucessora: null,
  };
  await page.route("**/api/v1/consultas/contasDoMes**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          ...privacidade,
          mes: "2026-03",
          contas: [linha],
          aPagar: 1,
          vencidas: [],
          vencidasAPagar: 0,
        },
      },
    }),
  );
  let recebido = false;
  await page.route("**/api/v1/consultas/previsaoDoMes**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          ...privacidade,
          mes: "2026-03",
          aReceber: recebido ? 0 : 1,
          aPagar: 1,
          receber: [
            {
              ...linha,
              id: "00000000-0000-4000-8000-000000000003",
              nome: "Valor sintético",
              vencimento: "2026-03-16",
              pagaEm: recebido ? "2026-03-18" : null,
            },
          ],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/detalheDaConta**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          ...privacidade,
          ...linha,
          sentido: "pagar",
          repeticao,
          contaBancaria: null,
          categoria: null,
          contasBancarias: [],
        },
      },
    }),
  );
  await page.locator('nav a[href="/financas"]').first().click();
  await expect(page.getByRole("button", { name: /Conta sintética/ })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "previsao-e-atraso" }, [1440, 768, 320]);
  recebido = true;
  await page.reload();
  await expect(page.getByRole("list", { name: "A receber" })).toContainText("Recebido");
  await capturarVariantes(page, { ...dados, estado: "valor-recebido" }, [1440, 768, 320]);
  await page.getByRole("button", { name: /Conta sintética/ }).click();
  const janela = page.getByRole("dialog");
  await expect(janela.getByText("Repete todo mês.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "pausar-ou-encerrar" }, [1440, 768, 320]);
  await janela.getByRole("button", { name: "Fechar", exact: true }).click();
  repeticao.pausada = true;
  await page.getByRole("button", { name: /Conta sintética/ }).click();
  await expect(janela.getByRole("button", { name: "Retomar repetição" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "repeticao-pausada" }, [1440, 768, 320]);
  await janela.getByRole("button", { name: "Editar conta" }).click();
  await janela.getByLabel("Valor em R$").fill("0,02");
  await janela.getByRole("button", { name: "Salvar conta" }).click();
  await expect(janela.getByLabel("Aplicar a mudança a")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "alcance-da-edicao" }, [1440, 768, 320]);
});

test("mostra os estados de leitura de Finanças", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  await app.abrir();
  const url = "**/api/v1/consultas/contasDoMes**";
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
  await expect(
    page.getByRole("status").filter({ hasText: "Carregando as finanças" }),
  ).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "carregando" }, [1440, 768, 320]);
  liberar();
  await expect(page.getByText("Não foi possível carregar as contas a pagar.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "erro" }, [1440, 768, 320]);
  await page.unrouteAll({ behavior: "wait" });
  await page.route(url, (rota) =>
    rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Sem permissão." } },
    }),
  );
  await page.reload();
  await expect(page.getByText("Você não tem permissão para ver as contas a pagar.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
  await page.unrouteAll({ behavior: "wait" });
  await page.route(url, (rota) => rota.abort("failed"));
  await page.reload();
  await expect(page.getByText("Finanças precisa de internet.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-internet" }, [1440, 768, 320]);
});
