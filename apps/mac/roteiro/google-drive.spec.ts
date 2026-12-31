import { expect, test } from "@playwright/test";
import { abrirDestino } from "../../web/roteiro/abrir-destino.ts";

test("o Drive do Google aparece no Mac e exige internet", async ({ page, context }) => {
  await page.goto("/");
  await abrirDestino(page, "/drive");
  await expect(
    page.getByText("Nenhuma conta Google conectada. Abra Ajustes para conectar uma conta."),
  ).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText("Conecte-se à internet para acessar o Drive no Mac.")).toBeVisible();
  await expect(
    page.getByText("Nenhuma conta Google conectada. Abra Ajustes para conectar uma conta."),
  ).toHaveCount(0);
  await context.setOffline(false);
});

test("a mesma navegação ampla mostra arquivos e abre o original no navegador", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const id = "00000000-0000-4000-8000-000000000101";
    window.memoria.googleContas = {
      servicos: [],
      conectando: [],
      conexoes: [
        {
          id,
          version: 1,
          servico: "google",
          nome: "Google",
          descricao: "Agenda",
          rotulo: "Conta sintética",
          situacao: "conectado",
          motivo: null,
          acesso: "consultar",
          conectadaEm: "2026-03-16T14:00:00.000Z",
          atualizadaEm: null,
          permissoes: [
            { id: "consultar_drive", nome: "Arquivos escolhidos", concedida: true },
            { id: "consultar_drive_amplo", nome: "Todo o Drive", concedida: true },
          ],
        },
      ],
    };
    window.memoria.googleArquivos = { conta: "Conta sintética", itens: [], mais: false };
    window.memoria.googleNavegacao = {
      arquivos: [
        {
          id: "arquivo-sintetico",
          nome: "Arquivo sintético",
          tipo: "text/plain",
          pasta: false,
          local: null,
          link: "https://drive.google.com/open?id=arquivo-sintetico",
        },
      ],
      unidades: [],
      proxima: null,
    };
  });
  await abrirDestino(page, "/drive");
  await page.getByLabel("Conta Google").selectOption("00000000-0000-4000-8000-000000000101");
  await expect(page.getByRole("heading", { name: "Navegar no Google Drive" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Arquivo sintético" })).toHaveAttribute(
    "href",
    "https://drive.google.com/open?id=arquivo-sintetico",
  );
  await expect(page.getByRole("button", { name: "Unidades compartilhadas" })).toBeVisible();
  await expect(page.getByLabel("Buscar por nome")).toBeVisible();
});

test("a cópia do Google confirma a origem e não duplica após resposta perdida", async ({
  page,
}) => {
  const { prepararCopiaGoogle, exercitarCopiaGoogle } = await import(
    "../../web/roteiro/copia-google-cenario.ts"
  );
  await page.goto("/");
  await prepararCopiaGoogle(page);
  await exercitarCopiaGoogle(page);
});

test("a cópia do Google explica o aceite pendente no Mac", async ({ page }) => {
  const { prepararCopiaGoogle, provocarAceiteDaCopia, retomarCopiaDepoisDoAceite } = await import(
    "../../web/roteiro/copia-google-cenario.ts"
  );
  await page.goto("/");
  await prepararCopiaGoogle(page);
  await provocarAceiteDaCopia(page);
  await expect(page.getByRole("heading", { name: "Há um texto novo para aceitar" })).toBeVisible();
  await page.getByRole("button", { name: "Abrir o aceite no navegador" }).click();
  await page.evaluate(() => window.ponteSimulada.aceitar());
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await retomarCopiaDepoisDoAceite(page);
});
