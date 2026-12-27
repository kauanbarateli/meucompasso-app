import type { ConsultaDoDrive, ItemDoDrive } from "@app/arquivos/contrato";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";

const curta = "00000000-0000-4000-8000-000000000101";
const longa = "00000000-0000-4000-8000-000000000102";
const ausente = "00000000-0000-4000-8000-000000000103";

function arquivo(id: string, name: string): ItemDoDrive {
  return {
    id,
    name,
    kind: "file",
    parent_id: null,
    version: 1,
    origin: "timbro",
    media_type: "application/json",
    status: "ready",
    modified_at: "2026-03-16T14:00:00Z",
    trash_id: null,
    deleted_at: null,
    expires_at: null,
  };
}

async function preparar(page: Page, casca: "next" | "memoria") {
  const drive: ConsultaDoDrive = {
    items: [
      arquivo(curta, "Reunião sintética curta"),
      arquivo(longa, "Reunião sintética de quatro horas"),
      arquivo(ausente, "Reunião ausente"),
    ],
    total_bytes: 0,
    trash_bytes: 0,
    uploads_available: true,
  };
  if (casca === "memoria") {
    await page.evaluate((dados) => {
      window.memoria.drive = dados;
    }, drive);
    return;
  }
  await page.route("**/api/v1/consultas/sugestoesDaReuniao?*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          revision: 1,
          version: null,
          status: "vazio",
          availability: "sem_fontes",
          estimated_cents: null,
          items: [],
          cadastradas: [],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/drive", (rota) => rota.fulfill({ json: { data: drive } }));
  await page.route("**/api/v1/consultas/detalheDaTranscricao?*", (rota) => {
    const id = new URL(rota.request().url()).searchParams.get("id");
    if (id !== curta && id !== longa)
      return rota.fulfill({
        status: 404,
        json: { error: { code: "nao_encontrado", message: "Não encontrado." } },
      });
    return rota.fulfill({
      json: {
        data: {
          title: id === longa ? "Reunião sintética de quatro horas" : "Reunião sintética curta",
          revision: 1,
          startedAt: "2026-03-16T14:00:00Z",
          durationMs: id === longa ? 14_400_000 : 15_000,
          speakers: [
            { id: "s1", label: "Pessoa 1", labelStatus: "confirmed" },
            { id: "s2", label: "Pessoa 2", labelStatus: "suggested" },
          ],
        },
      },
    });
  });
  await page.route("**/api/v1/consultas/trechosDaTranscricao?*", (rota) => {
    const params = new URL(rota.request().url()).searchParams;
    const quantidade = params.get("id") === longa ? 3600 : 2;
    const offset = Number(params.get("offset") ?? "0");
    const limite = Math.min(offset + 200, quantidade);
    const items = Array.from({ length: limite - offset }, (_, i) => {
      const posicao = offset + i;
      return {
        kind: "fala",
        id: `00000000-0000-4000-8000-${String(posicao + 1).padStart(12, "0")}`,
        speakerId: posicao % 2 ? "s2" : "s1",
        startMs: posicao * 4000,
        endMs: posicao * 4000 + 1000,
        text: posicao === 0 ? "<script>texto sintético</script>" : `Fala sintética ${posicao + 1}.`,
        flags: posicao === 1 ? ["uncertainVoice"] : [],
        part: 0,
        parts: 1,
      };
    });
    return rota.fulfill({
      json: { data: { revision: 1, items, nextOffset: limite < quantidade ? limite : null } },
    });
  });
}

test("abre e busca o texto literal, com indicação da voz", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reunião sintética curta" })).toBeVisible();
  await expect(page.getByText("Só texto, sem áudio.")).toBeVisible();
  await expect(page.getByText("<script>texto sintético</script>", { exact: true })).toBeVisible();
  await expect(page.locator(".transcricao-conteudo script")).toHaveCount(0);
  await expect(page.getByText("Voz incerta")).toBeVisible();
  await expect(page.getByText("Nome sugerido por voz").first()).toBeVisible();
  await expect(page.getByText("Nome confirmado").first()).toBeVisible();
  await page.getByLabel("Buscar na transcrição").fill("sintética 2");
  await expect(page.getByText("Fala sintética 2.")).toBeVisible();
  await expect(page.getByText("1 de 2 trechos")).toBeVisible();
  await page.getByLabel("Buscar na transcrição").clear();
  await page
    .getByRole("button", { name: "Mostrar tudo para busca do navegador e leitor de tela" })
    .click();
  await expect(page.getByRole("button", { name: "Usar leitura por partes" })).toBeVisible();
  await page.getByRole("button", { name: "Drive / Reuniões" }).click();
  await expect(
    page.getByRole("button", { name: "Reunião sintética curta", exact: true }),
  ).toBeVisible();
});

test("carrega a reunião sintética de quatro horas por páginas", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page
    .getByRole("button", { name: "Reunião sintética de quatro horas", exact: true })
    .click();
  await expect(page.getByText("3600 de 3600 trechos")).toBeVisible();
  await page.getByLabel("Buscar na transcrição").fill("Fala sintética 3600.");
  await expect(page.getByText("Fala sintética 3600.", { exact: true })).toBeVisible();
});

test("mostra que a transcrição não foi encontrada", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião ausente", exact: true }).click();
  await expect(page.getByText("Transcrição não encontrada.")).toBeVisible();
  await page.getByRole("button", { name: "Voltar ao Drive" }).click();
  await expect(page.getByRole("button", { name: "Reunião ausente", exact: true })).toBeVisible();
});

test("oferece dois eventos e vincula somente a escolha confirmada", async ({
  app,
  casca,
  page,
}) => {
  const calendario = "00000000-0000-4000-8000-000000000601";
  const candidates = ["evento-a", "evento-b"].map((chave) => ({
    calendar_id: calendario,
    calendar_name: "Trabalho sintético",
    occurrence_key: chave,
    occurrence_version: "versao-sintetica",
    title: `Reunião ${chave}`,
    starts_at: "2026-03-16T14:00:00.000Z",
    ends_at: "2026-03-16T15:00:00.000Z",
  }));
  let escolhido = "";
  await page.route("**/api/v1/consultas/candidatosDeVinculoDeTranscricao?*", (rota) =>
    rota.fulfill({ json: { data: { link: null, candidates } } }),
  );
  await page.route("**/api/v1/comandos", async (rota) => {
    const operacao = rota.request().postDataJSON();
    if (operacao.command !== "vincularTranscricaoAoEvento") return rota.fallback();
    escolhido = operacao.changes.occurrence_key.next;
    return rota.fulfill({
      json: {
        receipt: {
          contract: "sync/v1",
          operation_id: operacao.operation_id,
          entity_id: operacao.entity_id,
          result: "applied",
          code: null,
          message: null,
          version: 1,
          change_number: 1,
          recorded_at: "2026-03-16T14:00:00.000Z",
          conflicts: [],
          last_change: null,
        },
      },
    });
  });
  await app.abrir();
  await preparar(page, casca);
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await page.getByRole("button", { name: "Escolher evento" }).click();
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Confirmar vínculo" })).toBeDisabled();
  await page.getByRole("radio", { name: /Reunião evento-b/ }).check();
  await page.getByRole("button", { name: "Confirmar vínculo" }).click();
  await expect(page.getByText("Evento vinculado à transcrição.")).toBeVisible();
  if (casca === "next") expect(escolhido).toBe("evento-b");
});

test("o resumo mostra custo e leva do ponto à fala mesmo com a lista filtrada", async ({
  app,
  casca,
  page,
}) => {
  await app.abrir();
  await preparar(page, casca);
  const resumo = {
    revision: 1,
    version: 1,
    status: "pronto" as const,
    points: [{ texto: "Ponto sintético", falas: ["00000000-0000-4000-8000-000000000002"] }],
    availability: "disponivel" as const,
    estimated_cents: 1,
    parts: 2,
  };
  if (casca === "memoria")
    await page.evaluate((valor) => {
      window.memoria.resumoDaReuniao = valor;
    }, resumo);
  else
    await page.route("**/api/v1/consultas/resumoDaReuniao?*", (rota) =>
      rota.fulfill({ json: { data: resumo } }),
    );
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByText("Ponto sintético")).toBeVisible();
  await expect(page.getByText(/Custo previsto: até/)).toContainText("2 partes");
  await page.getByLabel("Buscar na transcrição").fill("não aparece");
  await page.getByRole("button", { name: "Ver fala 0:04" }).click();
  await expect(page.getByText("Fala sintética 2.")).toBeVisible();
  await expect(page.locator("#fala-00000000-0000-4000-8000-000000000002")).toBeFocused();
});

test("sem autorização o texto continua legível e o resumo orienta os ajustes", async ({
  app,
  casca,
  page,
}) => {
  await app.abrir();
  await preparar(page, casca);
  if (casca === "next")
    await page.route("**/api/v1/consultas/resumoDaReuniao?*", (rota) =>
      rota.fulfill({
        json: {
          data: {
            revision: 1,
            version: null,
            status: "vazio",
            points: [],
            availability: "sem_fontes",
            estimated_cents: null,
            parts: null,
          },
        },
      }),
    );
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByText(/autorize o Drive nos Ajustes/)).toBeVisible();
  await expect(page.getByText("<script>texto sintético</script>", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gerar resumo" })).toHaveCount(0);
});

test("gera e apaga um resumo depois de mostrar o custo", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  let estado = {
    revision: 1,
    version: null as number | null,
    status: "vazio" as "vazio" | "pronto",
    points: [] as { texto: string; falas: string[] }[],
    availability: "disponivel" as const,
    estimated_cents: 1,
    parts: 1,
  };
  if (casca === "memoria")
    await page.evaluate((valor) => {
      window.memoria.resumoDaReuniao = valor;
    }, estado);
  else {
    await page.route("**/api/v1/consultas/resumoDaReuniao?*", (rota) =>
      rota.fulfill({ json: { data: estado } }),
    );
    await page.route("**/api/v1/comandos", async (rota) => {
      const pedido = rota.request().postDataJSON();
      if (!["gerarResumoDaReuniao", "apagarResumoDaReuniao"].includes(pedido.command))
        return rota.continue();
      const gerou = pedido.command === "gerarResumoDaReuniao";
      estado = {
        ...estado,
        version: (estado.version ?? 0) + 1,
        status: gerou ? "pronto" : "vazio",
        points: gerou
          ? [{ texto: "Ponto sintético", falas: ["00000000-0000-4000-8000-000000000002"] }]
          : [],
      };
      return rota.fulfill({
        json: {
          receipt: {
            contract: "sync/v1",
            operation_id: pedido.operation_id,
            entity_id: pedido.entity_id,
            result: "applied",
            code: null,
            message: null,
            version: estado.version,
            change_number: 1,
            recorded_at: "2026-03-16T14:00:00Z",
            conflicts: [],
            last_change: null,
          },
        },
      });
    });
  }
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByText(/Custo previsto: até/)).toBeVisible();
  await page.getByRole("button", { name: "Gerar resumo" }).click();
  await expect(page.getByText("Ponto sintético")).toBeVisible();
  await page.getByRole("button", { name: "Apagar resumo" }).click();
  await expect(page.getByText("Ainda não há resumo desta reunião.")).toBeVisible();
  await expect(page.getByText("Ponto sintético")).toHaveCount(0);
});

test("uma falha ao ler o resumo permite tentar novamente", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  const resumo = {
    revision: 1,
    version: null,
    status: "vazio" as const,
    points: [],
    availability: "sem_fontes" as const,
    estimated_cents: null,
    parts: null,
  };
  if (casca === "memoria")
    await page.evaluate((valor) => {
      window.memoria.resumoDaReuniao = valor;
      window.memoria.falhaDoResumo = true;
    }, resumo);
  else {
    let primeira = true;
    await page.route("**/api/v1/consultas/resumoDaReuniao?*", (rota) => {
      if (primeira) {
        primeira = false;
        return rota.fulfill({
          status: 503,
          json: { error: { code: "indisponivel", message: "Indisponível." } },
        });
      }
      return rota.fulfill({ json: { data: resumo } });
    });
  }
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(
    page.getByText("Não foi possível carregar o resumo. Confira sua conexão."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  await expect(page.getByText("Ainda não há resumo desta reunião.")).toBeVisible();
});

test("não mistura resumo de revisão nova com a transcrição antiga", async ({
  app,
  casca,
  page,
}) => {
  await app.abrir();
  await preparar(page, casca);
  const resumo = {
    revision: 2,
    version: 2,
    status: "pronto" as const,
    points: [{ texto: "Resumo da revisão nova", falas: ["00000000-0000-4000-8000-000000000002"] }],
    availability: "disponivel" as const,
    estimated_cents: 1,
    parts: 1,
  };
  if (casca === "memoria")
    await page.evaluate((valor) => {
      window.memoria.resumoDaReuniao = valor;
    }, resumo);
  else
    await page.route("**/api/v1/consultas/resumoDaReuniao?*", (rota) =>
      rota.fulfill({ json: { data: resumo } }),
    );
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByText("Resumo da revisão nova")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Atualizar transcrição" })).toBeVisible();
  await expect(page.getByText("Fala sintética 2.")).toBeVisible();
});

test("o resumo pronto deixa de ser consultado periodicamente", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  const resumo = {
    revision: 1,
    version: 1,
    status: "pronto" as const,
    points: [{ texto: "Resumo sem sondagem", falas: ["00000000-0000-4000-8000-000000000002"] }],
    availability: "disponivel" as const,
    estimated_cents: 1,
    parts: 1,
  };
  let chamadas = 0;
  if (casca === "memoria")
    await page.evaluate((valor) => {
      window.memoria.resumoDaReuniao = valor;
    }, resumo);
  else
    await page.route("**/api/v1/consultas/resumoDaReuniao?*", (rota) => {
      chamadas++;
      return rota.fulfill({ json: { data: resumo } });
    });
  await page.getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  await expect(page.getByText("Resumo sem sondagem")).toBeVisible();
  const contagem = () =>
    casca === "memoria"
      ? page.evaluate(() => window.memoria.consultasPorNome.resumoDaReuniao ?? 0)
      : Promise.resolve(chamadas);
  const antes = await contagem();
  await page.waitForTimeout(5500);
  expect(await contagem()).toBe(antes);
});
