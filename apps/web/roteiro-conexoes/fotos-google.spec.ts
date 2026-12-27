import { expect, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";

// Um pedido interceptado ainda no ar quando o teste acaba não pode derrubá-lo.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

const conexao = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12";
const evento = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13";
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";

test("autoriza fotos separadamente e conserva o círculo ao trocar iniciais por foto", async ({
  page,
}) => {
  const conta = await criarConta();
  await entrar(page, conta);
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Google", exact: true }).click();
  await expect(page.getByText("Fotos dos participantes", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Conceder tudo" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  await page.getByRole("button", { name: /Google · Conta 1/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Google" });
  await detalhe.getByRole("switch", { name: "Fotos dos participantes" }).click();
  await expect(detalhe.getByText(/fotos vêm dos contatos/)).toBeVisible();
  await detalhe.getByRole("button", { name: "Autorizar fotos" }).click();
  await expect(page.getByText("Fotos dos participantes", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Conceder tudo" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");

  let liberar = () => {};
  const atraso = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const pedidos: string[] = [];
  await page.route("**/api/v1/consultas/fotoDoParticipante?*", async (rota) => {
    pedidos.push(rota.request().url());
    await atraso;
    await rota.fulfill({ json: { data: { foto: { tipo: "image/png", dados: png } } } });
  });
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    const dia = corpo.data.starts_on as string;
    corpo.data.occurrences = [
      {
        event_id: evento,
        original_date: dia,
        title: "Encontro sintético",
        category: "meetings",
        has_description: false,
        starts_at: `${dia}T13:00:00.000Z`,
        ends_at: `${dia}T14:00:00.000Z`,
        schedule: {
          date: dia,
          time_zone: "America/Sao_Paulo",
          time: "10:00",
          duration_minutes: 60,
        },
        external: {
          original: null,
          category_key: "sintetico",
          category_override: null,
          response: "aceito",
          sources: [
            {
              connection_id: conexao,
              connection_label: "Conta sintética",
              event_id: evento,
              title: "Encontro sintético",
              location: null,
              meeting_url: null,
              self_response: "accepted",
              attendees_incomplete: false,
              attendees: [
                { name: "Pessoa Sintética", email: "pessoa@exemplo.invalid", response: "accepted" },
              ],
            },
          ],
        },
      },
    ];
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.goto("/agenda");
  const circulo = page.getByRole("img", { name: "Pessoa Sintética" });
  await circulo.scrollIntoViewIfNeeded();
  await expect(circulo).toHaveText("PS");
  const antes = await circulo.boundingBox();
  liberar();
  await expect(circulo.locator("img")).toBeVisible();
  const depois = await circulo.boundingBox();
  expect(depois?.width).toBe(antes?.width);
  expect(depois?.height).toBe(antes?.height);
  expect(pedidos).toHaveLength(1);
  expect(pedidos[0]).not.toContain("pessoa@exemplo.invalid");
  await page.evaluate(
    ({ conta, conexao }) =>
      window.dispatchEvent(new CustomEvent("agenda:fotos-limpas", { detail: { conta, conexao } })),
    { conta: conta.titular, conexao },
  );
  await expect(circulo).toHaveText("PS");
  await expect(circulo.locator("img")).toHaveCount(0);
});
