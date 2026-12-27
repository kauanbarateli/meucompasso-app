import { expect, test } from "@playwright/test";
import { capturarVariantes } from "../roteiro/capturas.ts";
import { criarConta, entrar, fixarHoraDasConsultas } from "../roteiro/casca.ts";

test("conecta o simulador, escolhe o espaço e traz a tarefa atribuída", async ({ page }) => {
  if (process.env.CAPTURAS === "1") {
    test.setTimeout(180_000);
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await fixarHoraDasConsultas(page.context());
  }
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ClickUp", exact: true }).click();
  await expect(page.getByRole("heading", { name: "ClickUp", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  const linha = page.getByRole("button", { name: /ClickUp · Conta 1/ });
  await expect(linha).toBeFocused();
  await linha.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "ClickUp" });
  await detalhe.getByRole("button", { name: "Atualizar espaços" }).click();
  const espaco = detalhe.getByRole("checkbox", { name: "Espaço de exemplo" });
  await expect(espaco).toBeVisible();
  await espaco.focus();
  await espaco.press("Space");
  await expect(detalhe.getByRole("checkbox", { name: "Lista de exemplo" })).toBeChecked();
  await detalhe.getByRole("button", { name: "Trazer minhas tarefas" }).click();
  await expect(detalhe.getByRole("button", { name: "Atualizar agora" })).toBeVisible();
  const agrupamento = detalhe.getByRole("combobox", { name: "Aberta" });
  await expect(agrupamento).toHaveValue("open");
  await agrupamento.selectOption("in_progress");
  await expect(agrupamento).toHaveValue("in_progress");
  await detalhe.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(linha).toBeFocused();
  await page.goto("/tarefas");
  await page.getByText("Tarefa de exemplo", { exact: true }).first().click();
  const tarefa = page.getByRole("dialog", { name: "Tarefa de ClickUp" });
  await expect(tarefa.getByText("ClickUp / Espaço de exemplo / Lista de exemplo")).toBeVisible();
  await expect(tarefa.getByRole("link", { name: "Abrir no ClickUp" })).toHaveAttribute(
    "href",
    "https://app.clickup.com/t/sintetica",
  );
  if (process.env.CAPTURAS !== "1") {
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    const escrita = page.getByRole("dialog", { name: "Comentário e anotação" });
    await escrita.getByLabel("Sua anotação").fill("Somente minha");
    await escrita.getByRole("button", { name: "Guardar anotação" }).click();
    await expect(escrita.getByText("Anotação guardada.")).toBeVisible();
    await escrita.getByRole("button", { name: "Voltar" }).click();
    await tarefa.getByRole("button", { name: "Comentário e anotação" }).click();
    await expect(escrita.getByLabel("Sua anotação")).toHaveValue("Somente minha");
    await escrita
      .getByLabel("Comentário", { exact: true })
      .fill("Primeira linha\n  segunda linha  ");
    await escrita
      .getByRole("checkbox", { name: "Avisar todos os participantes no ClickUp" })
      .check();
    await escrita.getByRole("button", { name: "Revisar" }).click();
    const confirmacao = page.getByRole("dialog", { name: "Comentário no ClickUp" });
    await expect(confirmacao.getByText("Primeira linha", { exact: false })).toBeVisible();
    await expect(confirmacao.getByText("Não é possível desfazer esta ação.")).toBeVisible();
    let confirmacoes = 0;
    page.on("request", (pedido) => {
      if (
        pedido.url().includes("/api/v1/comandos") &&
        pedido.postDataJSON()?.command === "confirmarOperacao"
      )
        confirmacoes++;
    });
    await confirmacao.getByRole("button", { name: "Publicar comentário" }).dblclick();
    await expect.poll(() => confirmacoes).toBe(1);
  }
  if (process.env.CAPTURAS === "1" && test.info().project.name === "claro") {
    const dados = {
      ticket: "MC13-01",
      titulo: "Alterar no ClickUp",
      tela: "alterar-clickup",
    } as const;
    let liberar = () => {};
    let espera: Promise<void> | undefined = new Promise<void>((resolver) => {
      liberar = resolver;
    });
    let modo: "permissao" | "formulario" | "limite" | "falha" | "conflito" = "permissao";
    let leituras = 0;
    await page.route("**/api/v1/consultas/alteracaoClickUp**", async (rota) => {
      await espera;
      if (modo === "falha") return rota.abort("connectionfailed");
      const id = new URL(rota.request().url()).searchParams.get("tarefa");
      leituras++;
      await rota.fulfill({
        json: {
          data: {
            id,
            version: 1,
            titulo: "Tarefa sintética",
            situacao: "Aberta",
            situacoes: [
              { nome: "Aberta", tipo: "open", grupo: "open" },
              { nome: "Em andamento", tipo: "custom", grupo: "in_progress" },
            ],
            prazo: null,
            descricao: "Descrição sintética",
            conferidaEm: leituras > 1 ? "2026-03-18T15:00:00.000Z" : null,
            lida: true,
            falha: modo === "limite" ? "limite" : null,
            podeAlterar: modo !== "permissao",
            fuso: "America/Sao_Paulo",
            operacao:
              modo === "conflito"
                ? { id: "00000000-0000-4000-8000-000000000099", situacao: "proposed" }
                : null,
          },
        },
      });
    });
    await page.route("**/api/v1/consultas/detalheDaOperacao**", (rota) =>
      rota.fulfill({
        json: {
          data: {
            id: "00000000-0000-4000-8000-000000000099",
            version: 1,
            status: "proposed",
            reason: "version_changed",
            seal: "sintetico",
            expired: false,
            checking: false,
            can_repropose: false,
            repropose_from: null,
            content: {
              title: "Tarefa sintética",
              action: "Salvar no ClickUp",
              account: "Conta sintética",
              destination: "ClickUp",
              consequence: "Alterar a tarefa sintética.",
              changes: [
                {
                  field: "situacao",
                  before: "Em andamento",
                  after: "Concluída",
                  previous: "Aberta",
                },
              ],
            },
          },
        },
      }),
    );
    await page.route("**/api/v1/comandos", (rota) =>
      rota.fulfill({ json: { receipt: { result: "applied" } } }),
    );
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    const janela = page.getByRole("dialog", { name: "Alterar no ClickUp" });
    await expect(janela.getByText("Conferindo no ClickUp…")).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "conferindo" }, [1440, 768, 320]);
    liberar();
    espera = undefined;
    await expect(janela.getByText(/não permite alterar tarefas/)).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "sem-permissao" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "formulario";
    leituras = 0;
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(janela.getByLabel("Situação no ClickUp")).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "escolher-alteracao" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "limite";
    leituras = 0;
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(
      janela.getByText("O ClickUp pediu para esperar. Tente de novo daqui a pouco."),
    ).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "espera-do-provedor" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "falha";
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(
      janela.getByText("Não foi possível falar com o serviço. Tente de novo."),
    ).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "falha" }, [1440, 768, 320]);
    await janela.getByRole("button", { name: "Voltar" }).click();
    modo = "conflito";
    leituras = 0;
    await tarefa.getByRole("button", { name: "Alterar no ClickUp" }).click();
    await expect(page.getByText("Na proposta anterior")).toBeVisible();
    await capturarVariantes(page, { ...dados, estado: "conflito" }, [1440, 768, 320]);
  }
});
