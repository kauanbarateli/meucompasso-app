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
          sent_all: true,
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
  // A frase segue a causa: a casca em memória não responde; o serviço do `next` responde com erro.
  await expect(
    page.getByText(
      casca === "memoria"
        ? "Não foi possível carregar o resumo. Confira sua conexão."
        : "Não foi possível carregar agora. Tente de novo.",
    ),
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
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

/** Serviço sintético igual nas duas cascas; as operações continuam sendo feitas pela tela. */
async function prepararSugestoes(page: Page, casca: "next" | "memoria") {
  const { aplicarSugestaoDeProva } = await import("./memoria/sugestoes.ts");
  const item = (numero: number, titulo: string, situacao: "aberta" | "desfeita" = "aberta") => ({
    tarefa: `00000000-0000-4000-8000-${String(numero + 200).padStart(12, "0")}`,
    version: 1,
    situacao,
    titulo,
    prazo: numero === 1 ? "2099-01-05" : null,
    hora: null,
    fala: "00000000-0000-4000-8000-000000000001",
    falante: { rotulo: "Pessoa 1", situacao: "confirmed" as const },
    trecho: "Fala sintética.",
  });
  const prova: import("./memoria/sugestoes.ts").SugestoesDeProva = {
    resposta: {
      revision: 1,
      version: null,
      status: "vazio",
      availability: "disponivel",
      estimated_cents: 1,
      sent_all: true,
      items: [],
      cadastradas: [],
    },
    encontradas: [
      item(1, "Enviar proposta"),
      item(2, "Ligar depois"),
      item(3, "Reabrir tarefa", "desfeita"),
      item(4, "Revisar ata"),
    ],
    falharProximaProcura: false,
    operacoes: [],
    regras: {
      daily_limit: 5,
      models: [],
      rules: [
        {
          id: "00000000-0000-4000-8000-000000000301",
          version: 1,
          model: "reuniao",
          title: "Registrar promessas",
          summary: "Cria tarefas escolhidas pela regra.",
          status: "ativa",
          notice: null,
          notice_at: null,
          runs: [
            {
              id: "00000000-0000-4000-8000-000000000302",
              version: 1,
              at: "2026-03-16T14:00:00.000Z",
              reason: null,
              undone: false,
              items: [
                {
                  id: "00000000-0000-4000-8000-000000000303",
                  version: 1,
                  title: "Reabrir tarefa",
                  record_id: "00000000-0000-4000-8000-000000000203",
                  status: "criada",
                },
              ],
            },
          ],
        },
      ],
    },
  };
  let perder = false;
  if (casca === "memoria") {
    await page.evaluate((valor) => {
      window.memoria.sugestoesDeProva = valor;
    }, prova);
  } else {
    await page.route("**/api/v1/consultas/regrasPessoais", (rota) =>
      rota.fulfill({ json: { data: prova.regras } }),
    );
    await page.route("**/api/v1/consultas/sugestoesDaReuniao?*", (rota) =>
      rota.fulfill({ json: { data: prova.resposta } }),
    );
    await page.route("**/api/v1/comandos", (rota) => {
      const operacao = rota.request().postDataJSON();
      const versao = aplicarSugestaoDeProva(prova, operacao);
      if (versao === null) return rota.fallback();
      if (perder) {
        perder = false;
        return rota.abort("connectionfailed");
      }
      return rota.fulfill({
        json: {
          receipt: {
            contract: "sync/v1",
            operation_id: operacao.operation_id,
            entity_id: operacao.entity_id,
            result: "applied",
            code: null,
            message: null,
            version: versao,
            change_number: 1,
            recorded_at: "2026-03-16T14:00:00.000Z",
            conflicts: [],
            last_change: null,
          },
        },
      });
    });
  }
  return {
    async falharProcura() {
      if (casca === "memoria")
        await page.evaluate(() => {
          if (window.memoria.sugestoesDeProva)
            window.memoria.sugestoesDeProva.falharProximaProcura = true;
        });
      else prova.falharProximaProcura = true;
    },
    async perderResposta() {
      if (casca === "memoria")
        await page.evaluate(() => {
          window.memoria.perderRespostas = 1;
        });
      else perder = true;
    },
    async operacoes() {
      return casca === "memoria"
        ? page.evaluate(() => window.memoria.sugestoesDeProva?.operacoes ?? [])
        : prova.operacoes;
    },
  };
}

async function abrirReuniao(page: Page) {
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: "Reunião sintética curta", exact: true }).click();
}

test("procura, edita e aceita, recusa, aceita desfeita e conserva abertas se a procura falha", async ({
  app,
  casca,
  page,
}) => {
  await app.abrir();
  await preparar(page, casca);
  const servico = await prepararSugestoes(page, casca);
  await abrirReuniao(page);
  await page.getByRole("button", { name: "Procurar tarefas", exact: true }).click();
  await expect(page.getByText("Você escolhe quais tarefas entram na sua lista.")).toBeVisible();
  await page.getByRole("button", { name: "Revisar e cadastrar" }).click();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("button", { name: "Revisar e cadastrar" })).toBeFocused();
  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  const revisao = page.getByRole("dialog", { name: "Tarefas da reunião" });
  await expect(revisao.getByText("Sugestões da transcrição autorizada do Timbro.")).toBeVisible();
  await expect(revisao.getByRole("heading", { name: "Reunião sintética curta" })).toBeVisible();
  await expect(revisao.getByRole("button", { name: "Cancelar" })).toBeInViewport({ ratio: 1 });
  const cadastradas = page.getByRole("dialog", { name: "Tarefas cadastradas" });
  // A janela fica dentro do bloco e ainda guarda o título enquanto fecha: conte só na lista.
  const naLista = page
    .getByRole("list", { name: "Cadastradas desta reunião" })
    .getByRole("listitem");
  const primeira = page
    .locator("li.sugestao")
    .filter({ has: page.getByRole("checkbox", { name: /Enviar proposta|Proposta revisada/ }) });
  await expect(primeira.getByText("Para 05/01/2099")).toBeVisible();
  await primeira.getByRole("button", { name: "Editar" }).click();
  await primeira.getByLabel("Título", { exact: true }).fill("Proposta revisada");
  await primeira.getByLabel("Prazo", { exact: true }).fill("2099-02-10");
  await primeira.getByRole("checkbox").check();
  await revisao.getByRole("button", { name: "Cadastrar tarefas" }).click();
  await expect(primeira).toHaveCount(0);
  await expect(cadastradas.getByText("Proposta revisada", { exact: true })).toBeVisible();
  await expect(
    cadastradas.getByText("A origem da reunião fica salva em cada tarefa."),
  ).toBeVisible();
  await expect(cadastradas.getByRole("link", { name: "Consultar tarefas" })).toBeVisible();
  await cadastradas.getByRole("button", { name: "Voltar à reunião" }).click();
  await expect(cadastradas).toHaveCount(0);
  await expect(naLista.filter({ hasText: "Proposta revisada" })).toHaveCount(1);
  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  await page
    .locator("li.sugestao")
    .filter({ hasText: "Ligar depois" })
    .getByRole("button", { name: "Recusar" })
    .click();
  await expect(page.getByText("Ligar depois", { exact: true })).toHaveCount(0);
  const desfeita = page.locator("li.sugestao").filter({
    has: page.getByRole("checkbox", { name: /Reabrir tarefa|Tarefa restaurada editada/ }),
  });
  await expect(desfeita.getByText("Este cadastro foi desfeito.")).toBeVisible();
  await desfeita.getByRole("button", { name: "Editar" }).click();
  await desfeita.getByLabel("Título", { exact: true }).fill("Tarefa restaurada editada");
  await desfeita.getByRole("checkbox").check();
  await revisao.getByRole("button", { name: "Cadastrar tarefas" }).click();
  await expect(desfeita).toHaveCount(0);
  await cadastradas.getByRole("button", { name: "Voltar à reunião" }).click();
  await expect(cadastradas).toHaveCount(0);
  // Aceita de novo, a desfeita é a mesma tarefa: aparece uma vez, ao lado da primeira.
  await expect(naLista.filter({ hasText: "Tarefa restaurada editada" })).toHaveCount(1);
  await expect(naLista).toHaveCount(2);
  await servico.falharProcura();
  await page.getByRole("button", { name: "Procurar de novo" }).click();
  await expect(page.getByText("Não foi possível procurar tarefas. Tente de novo.")).toBeVisible();
  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  await expect(revisao.getByText("Revisar ata", { exact: true })).toBeVisible();
  const operacoes = await servico.operacoes();
  const aceite = operacoes.find((o) => o.command === "aceitarSugestao");
  expect(aceite?.changes.title?.next).toBe("Proposta revisada");
  expect(aceite?.changes.due_on?.next).toBe("2099-02-10");
  const aceites = operacoes.filter((o) => o.command === "aceitarSugestao");
  expect(aceites).toHaveLength(2);
  expect(aceites[1]?.changes.title?.next).toBe("Tarefa restaurada editada");
  expect(aceites[1]?.changes.status?.seen).toBe("desfeita");
  expect(operacoes.filter((o) => o.command === "recusarSugestao")).toHaveLength(1);
});

test("resposta perdida ao criar pela fala: editar ou cancelar usa outro identificador", async ({
  app,
  casca,
  page,
}) => {
  await app.abrir();
  await preparar(page, casca);
  const servico = await prepararSugestoes(page, casca);
  await abrirReuniao(page);
  const fala = page.locator("#fala-00000000-0000-4000-8000-000000000001");
  await fala.getByRole("button", { name: "Criar tarefa desta fala" }).click();
  await fala.getByLabel("Título da tarefa").fill("Primeira tentativa");
  await servico.perderResposta();
  await fala.getByRole("button", { name: "Criar tarefa", exact: true }).click();
  await expect(fala.getByText("Sem resposta. Confira a conexão e tente novamente.")).toBeVisible();
  await fala.getByLabel("Título da tarefa").fill("Título corrigido");
  await servico.perderResposta();
  await fala.getByRole("button", { name: "Criar tarefa", exact: true }).click();
  await expect.poll(async () => (await servico.operacoes()).length).toBe(2);
  await expect(fala.getByText("Sem resposta. Confira a conexão e tente novamente.")).toBeVisible();
  await fala.getByRole("button", { name: "Cancelar" }).click();
  await fala.getByRole("button", { name: "Criar tarefa desta fala" }).click();
  await fala.getByLabel("Título da tarefa").fill("Após cancelar");
  await fala.getByRole("button", { name: "Criar tarefa", exact: true }).click();
  await expect(fala.getByText("Tarefa criada.")).toBeVisible();
  const pedidos = (await servico.operacoes()).filter((o) => o.command === "criarTarefaDaFala");
  expect(pedidos).toHaveLength(3);
  expect(new Set(pedidos.map((o) => o.entity_id)).size).toBe(3);
});

test("o detalhe da tarefa mostra o dia da reunião no fuso da conta", async ({
  app,
  casca,
  page,
}) => {
  await app.abrir("America/Sao_Paulo");
  await app.tarefaDeOntem("Tarefa com reunião sintética");
  await page.reload();
  const origem = {
    origem: {
      transcricao: curta,
      titulo: "Reunião sintética",
      em: "2026-03-16T01:00:00.000Z",
      fala: null,
      trecho: null,
      falante: null,
      mudou: false,
      regra: false,
    },
  };
  if (casca === "memoria")
    await page.evaluate((valor) => {
      window.memoria.origemDaReuniao = valor;
    }, origem);
  else
    await page.route("**/api/v1/consultas/origemDaReuniao?*", (rota) =>
      rota.fulfill({ json: { data: origem } }),
    );
  await page.locator('a[href="/tarefas"]').first().click();
  await page.getByRole("button", { name: "Tarefa com reunião sintética", exact: true }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Detalhes da tarefa" })
      .getByText(/Reunião sintética, de 15 de março/),
  ).toBeVisible();
});

test("Ajustes não consulta nem oferece regras pessoais", async ({ app, page }) => {
  let consultas = 0;
  page.on("request", (pedido) => {
    if (pedido.url().includes("/consultas/regrasPessoais")) consultas++;
  });
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/inteligencia-artificial"]').click();
  await expect(page.getByRole("heading", { name: "Ações propostas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Regras pessoais" })).toHaveCount(0);
  expect(consultas).toBe(0);
});

test("desfaz uma tarefa da regra e a sugestão volta à reunião", async ({ casca, page }) => {
  test.skip(casca !== "memoria", "O editor só existe na montagem de prova.");
  await page.goto("/?secoesDeProva=1");
  await preparar(page, casca);
  const servico = await prepararSugestoes(page, casca);
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/regras-de-prova"]').click();
  await expect(page.getByRole("heading", { name: "Regras pessoais" })).toBeVisible();
  await page.getByText("Histórico", { exact: true }).click();
  await page.getByRole("button", { name: "Desfazer", exact: true }).click();
  await expect(page.getByText("Desfeito.", { exact: true })).toBeVisible();
  await abrirReuniao(page);
  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  const item = page
    .locator("li.sugestao")
    .filter({ has: page.getByRole("checkbox", { name: "Reabrir tarefa" }) });
  await expect(item.getByText("Este cadastro foi desfeito.")).toBeVisible();
  expect((await servico.operacoes()).some((o) => o.command === "desfazerItemDaRegra")).toBe(true);
});

test("rascunho da fala sobrevive à busca e à troca de página", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  await prepararSugestoes(page, casca);
  await abrirReuniao(page);
  const fala = page.locator("#fala-00000000-0000-4000-8000-000000000001");
  await fala.getByRole("button", { name: "Criar tarefa desta fala" }).click();
  await fala.getByLabel("Título da tarefa").fill("Título escrito na fala");
  await fala.getByLabel("Prazo").fill("2099-02-10");
  await page.getByLabel("Buscar na transcrição").fill("sintética 2");
  await expect(fala).toHaveCount(0);
  await page.getByLabel("Buscar na transcrição").clear();
  await expect(fala.getByLabel("Título da tarefa")).toHaveValue("Título escrito na fala");
  await page.getByRole("link", { name: "Tarefas", exact: true }).first().click();
  await abrirReuniao(page);
  await expect(fala.getByLabel("Título da tarefa")).toHaveValue("Título escrito na fala");
  await expect(fala.getByLabel("Prazo")).toHaveValue("2099-02-10");
  await fala.getByRole("button", { name: "Cancelar" }).click();
  await fala.getByRole("button", { name: "Criar tarefa desta fala" }).click();
  await expect(fala.getByLabel("Título da tarefa")).not.toHaveValue("Título escrito na fala");
});

test("sugestão editada e selecionada volta ao retornar à reunião", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  await prepararSugestoes(page, casca);
  await abrirReuniao(page);
  await page.getByRole("button", { name: "Procurar tarefas", exact: true }).click();
  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  const sugestao = page
    .locator("li.sugestao")
    .filter({ has: page.getByRole("checkbox", { name: /Enviar proposta|Proposta conservada/ }) });
  await sugestao.getByRole("button", { name: "Editar" }).click();
  await sugestao.getByLabel("Título", { exact: true }).fill("Proposta conservada");
  await sugestao.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("link", { name: "Tarefas", exact: true }).first().click();
  await abrirReuniao(page);
  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  await expect(sugestao.getByLabel("Título", { exact: true })).toHaveValue("Proposta conservada");
  await expect(sugestao.getByRole("checkbox")).toBeChecked();
  await page.getByRole("button", { name: "Cadastrar tarefas" }).click();
  await expect(sugestao).toHaveCount(0);
  await page
    .getByRole("dialog", { name: "Tarefas cadastradas" })
    .getByRole("link", { name: "Consultar tarefas" })
    .click();
  await expect(page).toHaveURL(/\/tarefas$/);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
});

test("rascunho da fala resiste à virtualização na reunião longa", async ({ app, casca, page }) => {
  await app.abrir();
  await preparar(page, casca);
  await prepararSugestoes(page, casca);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page
    .getByRole("button", { name: "Reunião sintética de quatro horas", exact: true })
    .click();
  await expect(page.getByText("3600 de 3600 trechos")).toBeVisible();
  const fala = page.locator("#fala-00000000-0000-4000-8000-000000000001");
  await fala.getByRole("button", { name: "Criar tarefa desta fala" }).click();
  await fala.getByLabel("Título da tarefa").fill("Título após a rolagem");
  await page.getByText("3600 de 3600 trechos").scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(fala).toHaveCount(0);
  await page.getByLabel("Buscar na transcrição").scrollIntoViewIfNeeded();
  await expect(fala.getByLabel("Título da tarefa")).toHaveValue("Título após a rolagem");
});

test("regra pessoal conserva a escrita quando a consulta falha", async ({ casca, page }) => {
  test.skip(casca !== "memoria", "O editor só existe na montagem de prova.");
  await page.goto("/?secoesDeProva=1");
  await prepararSugestoes(page, casca);
  await page.evaluate(() => {
    const regras = window.memoria.sugestoesDeProva?.regras;
    if (!regras) throw new Error("Falta a regra de prova.");
    regras.rules = [];
    regras.models = [
      {
        name: "reuniao",
        title: "Registrar promessas",
        description: "Modelo sintético",
        source_authorized: true,
        calendars: [{ id: "calendario-sintetico", name: "Calendário sintético" }],
        examples: [],
      },
    ];
  });
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/regras-de-prova"]').click();
  await page.getByLabel("Calendário", { exact: true }).selectOption("calendario-sintetico");
  await page.getByLabel("Como seu nome aparece nas reuniões").fill("Pessoa sintética");
  await page.getByRole("checkbox", { name: "Só o que tiver prazo" }).check();
  await page.getByRole("link", { name: "Tarefas", exact: true }).first().click();
  await page.evaluate(() => {
    window.memoria.falhaDasRegras = true;
  });
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/regras-de-prova"]').click();
  await expect(page.getByText("Não foi possível carregar as regras.")).toBeVisible();
  await page.evaluate(() => {
    window.memoria.falhaDasRegras = false;
  });
  await page.getByRole("button", { name: "Tentar de novo" }).last().click();
  await expect(page.getByLabel("Calendário", { exact: true })).toHaveValue("calendario-sintetico");
  await expect(page.getByLabel("Como seu nome aparece nas reuniões")).toHaveValue(
    "Pessoa sintética",
  );
  await expect(page.getByRole("checkbox", { name: "Só o que tiver prazo" })).toBeChecked();
});
