import { expect, test } from "@playwright/test";

test("no Mac a Agenda informa a falta de internet e guarda o rascunho até salvar", async ({
  page,
}) => {
  await page.goto("/?fuso=America%2FSao_Paulo");
  const bloco = page.locator(".bloco").filter({
    has: page.getByRole("heading", { name: "Agenda", exact: true }),
  });
  // O link já aparece no esqueleto; os dias só vêm com a semana lida.
  await expect(bloco.getByRole("list", { name: "Dias da semana" })).toBeVisible();

  async function ligarInternet(ligada: boolean) {
    await page.evaluate((ligada) => {
      window.ponteSimulada.semInternet = !ligada;
      window.dispatchEvent(new Event("focus"));
    }, ligada);
  }

  await ligarInternet(false);
  await expect(bloco.getByText("A Agenda precisa de internet para atualizar.")).toBeVisible();
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Agenda sem internet" })).toBeVisible();
  await expect(
    page.getByText("A Agenda precisa de internet para carregar a semana."),
  ).toBeVisible();

  await ligarInternet(true);
  await page.getByRole("button", { name: "Novo evento", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Novo evento" });
  const titulo = janela.getByLabel("Título", { exact: true });
  await titulo.fill("Rascunho sintético no Mac");

  await ligarInternet(false);
  await expect(janela.getByText("A Agenda precisa de internet para atualizar.")).toBeVisible();
  await janela.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(janela.getByText(/Ainda não chegou a confirmação/)).toBeVisible();
  await expect(titulo).toHaveValue("Rascunho sintético no Mac");

  await ligarInternet(true);
  await janela.getByRole("button", { name: "Enviar novamente" }).click();
  await expect(janela).toBeHidden();
  await expect(page.getByRole("button", { name: /Rascunho sintético no Mac/ })).toHaveCount(1);
});

test("no detalhe conectado do Mac a ação some sem internet", async ({ page }) => {
  await page.goto("/?fuso=America%2FSao_Paulo");
  await page.evaluate(() => {
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: {
              postMessage: (pedido: {
                type: string;
                name?: string;
              }) => Promise<Record<string, unknown>>;
            };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (pedido) => {
      const resposta = await enviar(pedido);
      if (!resposta.ok) return resposta;
      if (pedido.type === "consultar" && pedido.name === "transcricaoDaOcorrencia")
        return { ...resposta, data: { document_id: null } };
      if (pedido.type !== "consultar" || pedido.name !== "semanaDaAgenda") return resposta;
      const semana = resposta.data as { starts_on: string; occurrences: unknown[] };
      const dia = semana.starts_on;
      return {
        ...resposta,
        data: {
          ...semana,
          occurrences: [
            {
              event_id: "00000000-0000-4000-8000-000000000610",
              original_date: dia,
              title: "Compromisso sintético do Mac",
              category: "work",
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
                category_key: "evento-mac",
                category_override: null,
                response: "aceito",
                sources: [
                  {
                    connection_id: "00000000-0000-4000-8000-000000000611",
                    connection_label: "Conta sintética",
                    event_id: "00000000-0000-4000-8000-000000000610",
                    calendar_id: "00000000-0000-4000-8000-000000000612",
                    occurrence_key: '["evento-mac","unico"]',
                    title: "Compromisso sintético do Mac",
                    location: null,
                    meeting_url: null,
                    self_response: "accepted",
                    attendees_incomplete: false,
                    attendees: [],
                  },
                ],
              },
            },
          ],
        },
      };
    };
  });
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await page.getByRole("button", { name: /Compromisso sintético do Mac/ }).click();
  const detalhe = page.getByRole("dialog", { name: "Compromisso sintético do Mac" });
  await expect(detalhe.getByRole("button", { name: "Criar nota" })).toBeVisible();
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(detalhe.getByRole("button", { name: "Criar nota" })).toHaveCount(0);
  await expect(detalhe.getByRole("button", { name: "Ver transcrição" })).toHaveCount(0);
});
