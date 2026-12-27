import { expect, test } from "./casca.ts";
import { ajustesDeIaDeProva } from "./memoria/dados-ia.ts";

test("a pergunta escrita pede confirmação nas saídas e preserva o texto", async ({
  app,
  casca,
  page,
}) => {
  if (casca === "memoria")
    await page.addInitScript(() => sessionStorage.setItem("ajustes_ia_de_prova", "disponivel"));
  else
    await page.route("**/api/v1/consultas/ajustesDeIa", (rota) =>
      rota.fulfill({ json: { data: ajustesDeIaDeProva(true) } }),
    );
  await app.abrir();
  const abrir = page.getByRole("button", { name: "Perguntar ao Timbro" });
  const janela = page.getByRole("dialog", { name: "Timbro" });
  await abrir.click();
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela).toHaveCount(0);
  await abrir.click();
  await janela.getByLabel("Sua pergunta").fill("Pergunta sintética preservada");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await expect(janela.getByLabel("Sua pergunta")).toHaveValue("Pergunta sintética preservada");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Continuar editando" }).click();
  await page.goBack();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toHaveCount(0);
  await abrir.click();
  await expect(janela.getByLabel("Sua pergunta")).toHaveValue("");
});

test("pergunta recebida fecha sem pedir descarte", async ({ app, casca, page }) => {
  test.skip(casca !== "next", "A resposta sintética vem do serviço de prova.");
  await page.route("**/api/v1/consultas/ajustesDeIa", (rota) =>
    rota.fulfill({ json: { data: ajustesDeIaDeProva(true) } }),
  );
  let liberar = () => {};
  const respostaLiberada = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/perguntaLivre", async (rota) => {
    await respostaLiberada;
    await rota.fulfill({ json: { data: { situacao: "preparando" } } });
  });
  await app.abrir();
  const abrir = page.getByRole("button", { name: "Perguntar ao Timbro" });
  await abrir.click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  await janela.getByLabel("Sua pergunta").fill("Pergunta sintética enviada");
  const enviada = page.waitForRequest("**/api/v1/consultas/perguntaLivre");
  try {
    await janela.getByRole("button", { name: "Perguntar", exact: true }).click();
    const pedido = await enviada;
    expect(pedido.method()).toBe("POST");
    expect(pedido.postDataJSON()).toMatchObject({ pergunta: "Pergunta sintética enviada" });
    await expect(janela.getByText("Consultando suas fontes…")).toBeVisible();
    await janela.getByRole("button", { name: "Fechar" }).click();
    await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await janela.getByRole("button", { name: "Continuar editando" }).click();
  } finally {
    liberar();
  }
  await expect(janela.getByText("A resposta ainda está sendo preparada.")).toBeVisible();
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela).toHaveCount(0);
  await abrir.click();
  await expect(janela.getByLabel("Sua pergunta")).toHaveValue("");
});

test("falha no envio conserva a pergunta", async ({ app, casca, page }) => {
  test.skip(casca !== "next", "A falha de rede é simulada na casca web.");
  await page.route("**/api/v1/consultas/ajustesDeIa", (rota) =>
    rota.fulfill({ json: { data: ajustesDeIaDeProva(true) } }),
  );
  await page.route("**/api/v1/consultas/perguntaLivre", (rota) => rota.abort("connectionfailed"));
  await app.abrir();
  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  const pergunta = "Pergunta sintética sem resposta";
  await janela.getByLabel("Sua pergunta").fill(pergunta);
  await janela.getByRole("button", { name: "Perguntar", exact: true }).click();
  await expect(janela.getByRole("alert")).toContainText("Sem resposta");
  await expect(janela.getByText(pergunta)).toBeVisible();
  await janela.getByRole("button", { name: "Outra pergunta" }).click();
  await expect(janela.getByLabel("Sua pergunta")).toHaveValue(pergunta);
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(janela.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
});

test("resultado vazio gravado aparece ao receber o pedido", async ({ app, casca, page }) => {
  test.skip(casca !== "next", "O serviço sintético é simulado na casca web.");
  const ajustes = ajustesDeIaDeProva(true);
  const tarefas = ajustes.sources.find(
    (fonte) => "module" in fonte.source && fonte.source.module === "tarefas",
  );
  if (!tarefas || !ajustes.policy) throw new Error("Fonte sintética de Tarefas ausente.");
  tarefas.authorized = true;
  tarefas.permission = {
    id: "01800000-0000-7000-8000-000000000003",
    version: 1,
    enabled: true,
    policy: ajustes.policy,
  };
  await page.route("**/api/v1/consultas/ajustesDeIa", (rota) =>
    rota.fulfill({ json: { data: ajustes } }),
  );
  let id = "";
  let envios = 0;
  let leituras = 0;
  await page.route("**/api/v1/consultas/perguntaLivre", (rota) => {
    const pedido = rota.request().postDataJSON() as { id: string };
    id = pedido.id;
    envios++;
    return rota.fulfill({
      json: { data: { situacao: envios === 1 ? "sem_resultado" : "respondida" } },
    });
  });
  await page.route(
    (url) => url.pathname === "/api/v1/consultas/conversasDoAssistente",
    (rota) => {
      leituras++;
      return rota.fulfill({
        json: {
          data: {
            conversas: [
              {
                id,
                pergunta: "Pergunta sintética",
                estado: "respondida",
                version: 2,
                criadaEm: "2026-03-18T15:00:00.000Z",
                resposta: {
                  texto: "Não encontrei resultados nas fontes consultadas.",
                  referencias: [],
                  contagem: null,
                },
              },
            ],
          },
        },
      });
    },
  );
  await app.abrir();
  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  await janela.getByLabel("Sua pergunta").fill("Pergunta sintética");
  await janela.getByRole("button", { name: "Perguntar", exact: true }).click();
  await expect(janela.locator(".assistente-resposta")).toHaveText(
    "Não encontrei resultados nas fontes consultadas.",
  );
  expect(envios).toBe(1);
  expect(leituras).toBe(1);
});
