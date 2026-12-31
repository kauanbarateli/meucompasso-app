/** Hábitos na casca do Mac: a marca passa pela ponte e fica, e a falta de internet é dita. */
import { expect, type Page, test } from "@playwright/test";

const abrirHabitos = (page: Page) => page.locator('nav a[href="/habitos"]').first().click();

/** O navegador perguntaria antes de recarregar: há marca sem confirmação. */
const sairAvisa = (page: Page) =>
  page.evaluate(() => {
    const saida = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(saida);
    return saida.defaultPrevented;
  });

test("marca o dia de hoje em Hábitos e a marca fica depois de recarregar", async ({ page }) => {
  await page.goto("/");
  await abrirHabitos(page);
  await page.getByRole("button", { name: "Novo hábito" }).first().click();
  const janela = page.getByRole("dialog", { name: "Novo hábito" });
  await janela.getByLabel("Nome do hábito").fill("Caminhar");
  await janela.getByRole("button", { name: "Salvar" }).click();
  await expect(janela).toHaveCount(0);

  const hoje = page
    .getByRole("table", { name: "Rotina da semana" })
    .getByRole("button", { name: /^Caminhar, .*, hoje$/ });
  await hoje.click();
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => sairAvisa(page)).toBe(false);

  await page.reload();
  await expect(hoje).toHaveAttribute("aria-pressed", "true");
});

test("sem internet, Hábitos diz isso e carrega quando ela volta", async ({ page }) => {
  // Entra por Tarefas, para Hábitos nunca ter sido lido.
  await page.goto("/tarefas");
  await expect(page.getByRole("heading", { level: 1, name: "Tarefas" })).toBeVisible();
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
  });
  await abrirHabitos(page);
  await expect(page.getByText("Não foi possível carregar os hábitos.")).toBeVisible();
  const volta = page.getByText("O que depende do serviço volta quando a conexão voltar.");
  await expect(volta).toBeVisible();
  // Quando a casca passa a falar da cópia das tarefas, a frase continua lá.
  await expect(page.getByText("Disponível sem internet")).toBeVisible();
  await expect(volta).toBeVisible();

  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByText("Nenhum hábito ainda")).toBeVisible();
});

test("o cartão do Painel marca e desfaz pela fila do Mac sem rede", async ({ page }) => {
  const endereco = "/?consumo=sim&acesso=conectado&armazem=persistente";
  const fila = () => page.evaluate(() => window.ponteSimulada.tamanhoDaFila());
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  // A ponte de prova só replica tarefas. Entregue um hábito na carga inicial,
  // deixando a leitura local, a gravação na fila e a reabertura com o pacote.
  await page.addInitScript(() => {
    type Ponte = {
      messageHandlers: {
        ponte: {
          postMessage(m: {
            action?: string;
          }): Promise<{ ok: boolean; data?: { changes?: unknown[] } }>;
        };
      };
    };
    Object.defineProperty(window, "webkit", {
      configurable: true,
      set(webkit: Ponte) {
        const ponte = webkit.messageHandlers.ponte;
        const original = ponte.postMessage;
        ponte.postMessage = async (m) => {
          const resposta = await original(m);
          if (m.action === "motorReceber" && resposta.ok)
            resposta.data?.changes?.push({
              type: "habito",
              entity_id: "01990000-0000-7000-8000-000000000069",
              version: 1,
              operation: "upsert",
              fields: { name: "Ler", icon: "book", started_on: "2026-03-16", goal_2026_03_16: 1 },
            });
          return resposta;
        };
        Object.defineProperty(window, "webkit", { value: webkit, configurable: true });
      },
    });
  });
  await page.goto(endereco);
  await expect(
    page.getByRole("button", { name: "Adicionar tarefa", exact: true }).first(),
  ).toBeEnabled();
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("armazem-do-motor")?.includes("goal_2026_03_16")),
    )
    .toBe(true);
  await page.goto(endereco + "&semInternet=sim");
  const alvo = page.locator(".habitos-do-painel").getByRole("button", { name: /^Ler,/ });
  await expect(alvo).toHaveAttribute("aria-pressed", "false");
  await alvo.click();
  await expect(alvo).toHaveAttribute("aria-pressed", "true");
  await expect.poll(fila).toBe(1);
  await page.reload();
  await expect(alvo).toHaveAttribute("aria-pressed", "true");
  await alvo.press("Space");
  await expect(alvo).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(alvo).toHaveAttribute("aria-pressed", "false");
  await expect(alvo.locator(".habito-placar")).toHaveText("0 de 1");
});
