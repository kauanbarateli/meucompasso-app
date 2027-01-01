import { expect, type Page, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";
import { perguntaAntesDeDescartar } from "./descartar.ts";

// Um pedido interceptado ainda no ar quando o teste acaba não pode derrubá-lo.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

const conexao = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31";
const calendario = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a32";
const evento = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a33";

async function preparar(
  page: Page,
  desfecho: "done" | "refused" = "done",
  escritaDisponivel = true,
) {
  await entrar(page, await criarConta());
  const estados = new Map<string, Record<string, unknown>>();
  let etagAtual = '"v1"';
  let tituloAtual = "Reunião sintética";
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    const dia: string = corpo.data.starts_on;
    corpo.data.google_write_available = escritaDisponivel;
    corpo.data.google = {
      version: 1,
      filter: { own_visible: true, hidden_connections: [] },
      retention_start: "2000-01-01T00:00:00.000Z",
      accounts: [
        {
          id: conexao,
          label: "Conta sintética",
          status: "active",
          reason: null,
          updated_at: null,
          delayed_since: null,
        },
      ],
    };
    corpo.data.occurrences = [
      {
        event_id: evento,
        original_date: dia,
        title: "Reunião sintética",
        category: "meetings",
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
              calendar_id: calendario,
              source_etag: '"v1"',
              organizer_self: true,
              guests_can_modify: false,
              calendar_is_owner: true,
              write_granted: true,
              recurring: false,
              title: "Reunião sintética",
              location: null,
              meeting_url: null,
              self_response: "accepted",
              attendees_incomplete: false,
              attendees: [],
            },
          ],
        },
      },
    ];
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route("**/api/v1/consultas/leituraAgendaGoogle", (rota) =>
    rota.fulfill({
      json: {
        data: {
          etag: etagAtual,
          descricao: "Descrição anterior sintética",
          titulo: tituloAtual,
          inicio: "2026-03-16T13:00:00.000Z",
          fim: "2026-03-16T14:00:00.000Z",
          local: null,
          selo: "selo-sintetico",
          resumo: `hmac:${"a".repeat(43)}`,
          conta: "Conta sintética",
          calendario: "Agenda sintética",
          convidadosIncompletos: false,
          convidados: [
            { name: "Pessoa sintética", email: "sintetica@exemplo.invalid", response: null },
          ],
          operacao:
            [...estados.entries()]
              .map(([id, estado]) => ({ id, situacao: estado.status }))
              .find((estado) => estado.situacao === "proposed") ?? null,
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/agendasGoogleParaCriar*", (rota) =>
    rota.fulfill({
      json: {
        data: [
          {
            id: calendario,
            conexao,
            calendario: "Agenda sintética",
            conta: "Conta sintética",
            podeEscrever: true,
            operacao: null,
          },
        ],
      },
    }),
  );
  await page.route("**/api/v1/consultas/detalheDaOperacao*", (rota) => {
    const id = new URL(rota.request().url()).searchParams.get("id") ?? "";
    return rota.fulfill({ json: { data: estados.get(id) ?? null } });
  });
  await page.route("**/api/v1/comandos", async (rota) => {
    const pedido = rota.request().postDataJSON();
    if (
      ![
        "proporAlteracaoAgendaGoogle",
        "proporCriacaoAgendaGoogle",
        "confirmarOperacao",
        "cancelarOperacao",
      ].includes(pedido.command)
    )
      return rota.fallback();
    const id: string = pedido.entity_id;
    if (pedido.command.startsWith("propor"))
      estados.set(id, {
        id,
        version: 1,
        status: "proposed",
        reason: null,
        seal: "selo-sintetico",
        expired: false,
        checking: false,
        can_repropose: false,
        repropose_from: null,
        content: {
          title: "Reunião sintética",
          action:
            pedido.command === "proporCriacaoAgendaGoogle"
              ? "Criar evento"
              : pedido.changes.acao?.next === "excluir"
                ? "Excluir evento"
                : "Confirmar alteração",
          account: "Conta sintética",
          destination: "Agenda sintética",
          consequence: pedido.changes.avisar.next
            ? "Os convidados do evento serão avisados."
            : "Os convidados não serão avisados.",
          observed_version: '"v1"',
          changes: pedido.changes.changes.next,
        },
      });
    else if (pedido.command === "confirmarOperacao")
      estados.set(id, {
        id,
        version: 2,
        status: desfecho,
        reason: desfecho === "refused" ? "no_permission" : null,
        seal: null,
        expired: false,
        checking: false,
        can_repropose: false,
        repropose_from: null,
        content: null,
      });
    else
      estados.set(id, {
        id,
        version: 2,
        status: "canceled",
        reason: null,
        seal: null,
        expired: false,
        checking: false,
        can_repropose: false,
        repropose_from: null,
        content: null,
      });
    await rota.fulfill({
      json: {
        receipt: {
          contract: "sync/v1",
          operation_id: pedido.operation_id,
          entity_id: id,
          result: "applied",
          code: null,
          message: null,
          version: 1,
          change_number: 1,
          recorded_at: "2026-03-16T12:00:00.000Z",
          conflicts: [],
          last_change: null,
        },
      },
    });
  });
  await page.goto("/agenda");
  return {
    mudarOrigem() {
      etagAtual = '"v2"';
      tituloAtual = "Título vindo do Google";
    },
  };
}

test("edição mostra convidados atuais e mantém o resultado depois que o conteúdo é apagado", async ({
  page,
}) => {
  await preparar(page);
  await page
    .getByRole("button", { name: /Reunião sintética/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Alterar no Google" }).click();
  const janela = page.getByRole("dialog", { name: "Alterar evento no Google" });
  await janela.getByRole("button", { name: "Abrir edição" }).click();
  await janela.getByLabel("Título", { exact: true }).fill("Reunião atualizada");
  await janela.getByLabel("Avisar convidados").selectOption("sim");
  await janela.getByRole("button", { name: "Conferir alteração" }).click();
  const confirmacao = page.getByRole("dialog", { name: "Conferir alteração" });
  await expect(confirmacao.getByText(/sintetica@exemplo.invalid/)).toBeVisible();
  await confirmacao.getByRole("button", { name: "Confirmar alteração" }).click();
  await expect(confirmacao.getByText(/A alteração foi feita no Google/)).toBeVisible();
});

async function novoEventoNoGoogle(page: Page) {
  await page.getByRole("button", { name: "Novo evento", exact: true }).click();
  await page.getByRole("button", { name: "Google Agenda", exact: true }).click();
}

test("criação informa recusa mesmo depois que o conteúdo é apagado", async ({ page }) => {
  await preparar(page, "refused");
  await novoEventoNoGoogle(page);
  const janela = page.getByRole("dialog", { name: "Criar evento no Google" });
  await janela.getByLabel("Conta e calendário").selectOption(calendario);
  await janela.getByLabel("Título", { exact: true }).fill("Evento sintético");
  await janela.getByLabel("Avisar convidados").selectOption("nao");
  await janela.getByRole("button", { name: "Conferir criação" }).click();
  const confirmacao = page.getByRole("dialog", { name: "Conferir criação" });
  await confirmacao.getByRole("button", { name: "Criar evento" }).click();
  await expect(confirmacao.getByText(/Google recusou a alteração/)).toBeVisible();
});

for (const acao of ["criar", "alterar"] as const) {
  test(`${acao} no Google pergunta antes de descartar o que foi digitado`, async ({ page }) => {
    await preparar(page);
    if (acao === "criar") await novoEventoNoGoogle(page);
    else {
      await page
        .getByRole("button", { name: /Reunião sintética/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Alterar no Google" }).click();
    }
    const janela = page.getByRole("dialog", {
      name: acao === "criar" ? "Criar evento no Google" : "Alterar evento no Google",
    });
    if (acao === "alterar") await janela.getByRole("button", { name: "Abrir edição" }).click();
    const titulo = janela.getByLabel("Título", { exact: true });
    await titulo.fill("Título sintético por salvar");
    await perguntaAntesDeDescartar(janela, titulo);
    await janela.getByRole("button", { name: "Voltar", exact: true }).click();
    await janela.getByRole("button", { name: "Descartar alterações" }).click();
    await expect(janela).toBeHidden();
  });
}

test("confirmar e fechar a alteração não leva a janela do evento no descarte seguinte", async ({
  page,
}) => {
  await preparar(page);
  await page
    .getByRole("button", { name: /Reunião sintética/ })
    .first()
    .click();
  const evento = page.getByRole("dialog", { name: "Reunião sintética" });
  const abrir = evento.getByRole("button", { name: "Alterar no Google" });
  const janela = page.getByRole("dialog", { name: "Alterar evento no Google" });
  const titulo = janela.getByLabel("Título", { exact: true });

  await abrir.click();
  await janela.getByRole("button", { name: "Abrir edição" }).click();
  await titulo.fill("Reunião atualizada");
  await janela.getByLabel("Avisar convidados").selectOption("nao");
  await janela.getByRole("button", { name: "Conferir alteração" }).click();
  const confirmacao = page.getByRole("dialog", { name: "Conferir alteração" });
  await confirmacao.getByRole("button", { name: "Confirmar alteração" }).click();
  await expect(confirmacao.getByText(/A alteração foi feita no Google/)).toBeVisible();
  await confirmacao.getByRole("button", { name: "Fechar" }).last().click();
  // Só reabre depois que a janela anterior saiu de vez: ela sai quando o histórico volta.
  await expect(
    page.getByRole("dialog", { name: "Alterar evento no Google", includeHidden: true }),
  ).toHaveCount(0);

  await abrir.click();
  await janela.getByRole("button", { name: "Abrir edição" }).click();
  await titulo.fill("Título sintético por descartar");
  await janela.getByRole("button", { name: "Voltar", exact: true }).click();
  await janela.getByRole("button", { name: "Descartar alterações" }).click();
  await expect(janela).toBeHidden();
  await expect(evento).toBeVisible();
});

test("sem conector de escrita, a Agenda não oferece criar nem alterar no Google", async ({
  page,
}) => {
  await preparar(page, "done", false);
  const novo = page.getByRole("button", { name: "Novo evento", exact: true });
  await expect(novo).toBeEnabled();
  await expect(novo).not.toHaveAttribute("aria-expanded");
  await page
    .getByRole("button", { name: /Reunião sintética/ })
    .first()
    .click();
  await expect(page.getByRole("button", { name: "Alterar no Google" })).toHaveCount(0);
});

for (const excluir of [false, true]) {
  for (const revisar of [false, true]) {
    test(`${excluir ? "exclusão" : "título"}: ${revisar ? "reler" : "cancelar"} proposta após mudança no Google`, async ({
      page,
    }) => {
      const origem = await preparar(page);
      await page
        .getByRole("button", { name: /Reunião sintética/ })
        .first()
        .click();
      await page.getByRole("button", { name: "Alterar no Google" }).click();
      let janela = page.getByRole("dialog", { name: "Alterar evento no Google" });
      await janela.getByRole("button", { name: "Abrir edição" }).click();
      if (!excluir) await janela.getByLabel("Título", { exact: true }).fill("Título escolhido");
      await janela.getByLabel("Avisar convidados").selectOption("nao");
      await janela
        .getByRole("button", { name: excluir ? "Conferir exclusão" : "Conferir alteração" })
        .click();
      await page
        .getByRole("dialog", { name: "Conferir alteração" })
        .getByRole("button", { name: "Fechar" })
        .click();
      origem.mudarOrigem();
      await page.getByRole("button", { name: "Alterar no Google" }).click();
      janela = page.getByRole("dialog", { name: "Alterar evento no Google" });
      await janela.getByRole("button", { name: "Abrir edição" }).click();
      await expect(
        janela.getByText("O evento mudou no Google. Confira a versão atual."),
      ).toBeVisible();
      await expect(janela.getByRole("button", { name: "Continuar sem descrição" })).toHaveCount(0);
      await janela
        .getByRole("button", { name: revisar ? "Conferir a versão atual" : "Cancelar proposta" })
        .click();
      if (revisar)
        await expect(janela.getByLabel("Título", { exact: true })).toHaveValue(
          "Título vindo do Google",
        );
      else
        await expect(
          page.getByRole("dialog", { name: "Conferir alteração" }).getByText(/cancelada/i),
        ).toBeVisible();
    });
  }
}
