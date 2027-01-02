/** Finanças e Avisos na casca do Mac: leem pela ponte, e a falta de internet é dita. */

import { expect, type Page, test } from "@playwright/test";
import { abrirDestino } from "../../web/roteiro/abrir-destino.ts";

const abrirFinancas = (page: Page) => abrirDestino(page, "/financas");
const semInternet = (page: Page, sem: boolean) =>
  page.evaluate((valor) => {
    window.ponteSimulada.semInternet = valor;
  }, sem);

test("Finanças e a Central de avisos abrem pela ponte", async ({ page }) => {
  await page.goto("/");
  await abrirFinancas(page);
  await expect(page.getByRole("heading", { level: 1, name: "Finanças" })).toBeVisible();
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();

  await page.locator('nav a[href="/"]').first().click();
  await page.getByRole("button", { name: "Avisos", exact: true }).click();
  const central = page.getByRole("dialog");
  await expect(central).toBeVisible();
  await expect(central.getByText("Os avisos precisam de internet.")).toHaveCount(0);
});

test("sem internet, Finanças e Avisos dizem isso e Finanças carrega quando ela volta", async ({
  page,
}) => {
  // Guarda a leitura da Central antes da queda de rede.
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  await page.getByRole("button", { name: "Avisos", exact: true }).click();
  const central = page.getByRole("dialog", { name: "Central de avisos" });
  await expect(central.getByRole("button", { name: "Próximos" })).toBeVisible();
  await central.getByRole("button", { name: "Fechar" }).click();
  await expect(central).toBeHidden();
  await semInternet(page, true);
  await abrirFinancas(page);
  await expect(page.getByText("Finanças precisa de internet.")).toBeVisible();

  await semInternet(page, false);
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhum lançamento neste mês.")).toBeVisible();

  await semInternet(page, true);
  await page.locator('nav a[href="/"]').first().click();
  await page.getByRole("button", { name: "Avisos", exact: true }).click();
  await expect(central.getByText("Os avisos precisam de internet.")).toBeVisible();
  const tentar = central.getByRole("button", { name: "Tentar de novo" });
  await expect(tentar).toBeEnabled();
  // A ponte comprova que o clique pediu uma nova leitura, ainda sem rede.
  const leituras = await page.evaluate(
    () => window.ponteSimulada.consultas.filter((nome) => nome === "centralDeAvisos").length,
  );
  await tentar.click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.ponteSimulada.consultas.filter((nome) => nome === "centralDeAvisos").length,
      ),
    )
    .toBeGreaterThan(leituras);
  await expect(central.getByText("Os avisos precisam de internet.")).toBeVisible();
  await expect(tentar).toBeEnabled();
  await semInternet(page, false);
  const proximos = central.getByRole("button", { name: "Próximos" });
  if (await tentar.isVisible()) {
    try {
      await tentar.click({ timeout: 2_000 });
    } catch (erro) {
      // A sonda pode concluir a releitura enquanto o clique está sendo preparado.
      try {
        await expect(proximos).toBeVisible({ timeout: 2_000 });
      } catch {
        throw erro;
      }
    }
  }
  await expect(proximos).toBeVisible();
});

test("a Central aceita tentar de novo quando a rede volta e o serviço falha uma vez", async ({
  page,
}) => {
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  const sino = page.getByRole("button", { name: "Avisos", exact: true });
  await sino.click();
  const central = page.getByRole("dialog", { name: "Central de avisos" });
  await expect(central.getByRole("button", { name: "Próximos" })).toBeVisible();
  await central.getByRole("button", { name: "Fechar" }).click();
  await expect(central).toBeHidden();
  await semInternet(page, true);
  await sino.click();
  await expect(central.getByText("Os avisos precisam de internet.")).toBeVisible();

  await page.evaluate(() => {
    const controle = window as typeof window & { falhasDaCentral?: number };
    controle.falhasDaCentral = 0;
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: {
              postMessage: (pedido: { type: string; name?: string }) => Promise<unknown>;
            };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (pedido) => {
      if (
        pedido.type === "consultar" &&
        pedido.name === "centralDeAvisos" &&
        !window.ponteSimulada.semInternet &&
        controle.falhasDaCentral === 0
      ) {
        controle.falhasDaCentral = 1;
        return {
          contract: "ponte-mac/v1",
          ok: false,
          error: { code: "sem_internet", message: "Falha sintética." },
        };
      }
      return enviar(pedido);
    };
    // A rede volta no gesto, antes de a ação pedir a leitura à ponte.
    document.addEventListener(
      "pointerdown",
      () => {
        window.ponteSimulada.semInternet = false;
      },
      { once: true, capture: true },
    );
  });

  const tentar = central.getByRole("button", { name: "Tentar de novo" });
  await expect(tentar).toBeEnabled();
  await tentar.click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as typeof window & { falhasDaCentral?: number }).falhasDaCentral),
    )
    .toBe(1);
  await expect(central.getByText("Os avisos precisam de internet.")).toBeVisible();
  await expect(tentar).toBeEnabled();
  const antes = await page.evaluate(
    () => window.ponteSimulada.consultas.filter((nome) => nome === "centralDeAvisos").length,
  );
  await tentar.click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.ponteSimulada.consultas.filter((nome) => nome === "centralDeAvisos").length,
      ),
    )
    .toBeGreaterThan(antes);
  await expect(central.getByRole("button", { name: "Próximos" })).toBeVisible();
});

test("a janela de Finanças conserva a edição ao cancelar o descarte no Mac", async ({ page }) => {
  await page.goto("/");
  await abrirFinancas(page);
  await page.getByRole("button", { name: "Adicionar conta bancária" }).click();
  const janela = page.getByRole("dialog", { name: "Adicionar conta bancária" });
  await janela.getByLabel("Nome da conta bancária").fill("Conta sintética");
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Nome da conta bancária")).toHaveValue("Conta sintética");
  await janela.getByRole("button", { name: "Cancelar" }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toHaveCount(0);
});

test("o nome com número da conta a pagar só aparece com os valores à mostra", async ({ page }) => {
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  // A Central do serviço simulado é vazia: aqui ela ganha uma conta, à mostra ou não.
  await page.evaluate(() => {
    const controle = window as typeof window & { contaAVista?: boolean };
    controle.contaAVista = true;
    type Pedido = { type: string; name?: string; queries?: { name: string }[] };
    type Lida = { proximos?: unknown[]; data?: Lida };
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage: (pedido: Pedido) => Promise<{ data?: unknown }> };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    const comConta = (lida: Lida) => {
      const central = lida.data ?? lida;
      central.proximos = [
        {
          id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c02",
          version: 1,
          tipo: "contaapagar",
          item: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",
          titulo: "Parcela 2 de 12",
          horario: "2026-03-17T12:00:00.000Z",
          devido: "2026-03-17T12:00:00.000Z",
          adiado: false,
          atrasado: false,
          visto: false,
          ...(controle.contaAVista && { valoresAVista: true }),
        },
      ];
    };
    ponte.postMessage = async (pedido) => {
      const resposta = await enviar(pedido);
      if (pedido.type === "consultar" && pedido.name === "centralDeAvisos")
        comConta(resposta.data as Lida);
      if (pedido.type === "consultarLote")
        pedido.queries?.forEach(({ name }, indice) => {
          const parte = (resposta.data as { data?: Lida }[])[indice];
          if (name === "centralDeAvisos" && parte?.data) comConta(parte.data);
        });
      return resposta;
    };
  });
  const sino = page.getByRole("button", { name: "Avisos", exact: true });
  const central = page.getByRole("dialog", { name: "Central de avisos" });
  await sino.click();
  await expect(central.getByRole("button", { name: /Parcela 2 de 12/ })).toBeVisible();
  await central.getByRole("button", { name: "Fechar" }).click();
  await expect(central).toBeHidden();

  await page.evaluate(() => {
    (window as typeof window & { contaAVista?: boolean }).contaAVista = false;
  });
  await sino.click();
  await expect(central.getByRole("button", { name: /Conta a pagar/ })).toBeVisible();
  await expect(central.getByText("Parcela 2 de 12")).toHaveCount(0);
});
