import type { Contas } from "@app/conexoes/contrato";
import { expect, type Page, test } from "@playwright/test";
import { capturarVariantes } from "../roteiro/capturas.ts";
import { criarConta, entrar, fixarHoraDasConsultas } from "../roteiro/casca.ts";
import { provarFechamentoAtrasado } from "./fechamento-atrasado.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") {
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await fixarHoraDasConsultas(page.context());
  }
});

const DESTINO = "/ajustes/conexoes";

async function capturar(page: Page, nome: string, _fullPage = false) {
  if (process.env.CAPTURAS !== "1" || test.info().project.name !== "claro") return;
  await capturarVariantes(
    page,
    { ticket: "FN-07", titulo: "Contas e conexões", tela: "conexoes", estado: nome },
    [1440, 320],
  );
}

const secao = (page: Page) =>
  page
    .locator("#ajustes-conexoes")
    .filter({ has: page.getByRole("heading", { name: "Contas e conexões" }) });

async function iniciar(page: Page, servico: string) {
  await secao(page).getByRole("button", { name: "Conectar serviço" }).click();
  await page
    .getByRole("dialog", { name: "Conectar serviço" })
    .getByRole("button", { name: servico })
    .click();
  await expect(page.getByRole("heading", { name: servico, exact: true })).toBeVisible();
}

async function decidir(page: Page, botao: string) {
  const enviado = page.waitForResponse(
    (resposta) =>
      resposta.request().method() === "POST" &&
      new URL(resposta.url()).pathname.startsWith("/simulacao-conexoes/"),
  );
  await page.getByRole("button", { name: botao }).click();
  expect((await enviado).status()).toBe(303);
  await expect(page).toHaveURL(new RegExp(`${DESTINO}(?:\\?|$)`));
}

test("autoriza os dois serviços, retorna com foco e desconecta a conta escolhida", async ({
  page,
}) => {
  const mensagens: string[] = [];
  page.on("console", (mensagem) => mensagens.push(mensagem.text()));
  await entrar(page, await criarConta());
  await page.goto(DESTINO);
  await expect(secao(page).getByRole("heading", { name: "Contas e conexões" })).toBeFocused();
  await expect(secao(page).getByText("Nenhum serviço conectado.")).toBeVisible();
  await capturar(page, "vazio");

  await iniciar(page, "Agenda simulada");
  await decidir(page, "Conceder consulta");
  const agenda = secao(page).getByRole("button", { name: /Agenda simulada.*Conta 1/ });
  await expect(agenda).toBeFocused();
  await expect(agenda).toContainText("Conectado em parte");
  await expect(agenda).toContainText("Consultar");
  await expect(agenda).not.toContainText("Consultar e editar");

  await iniciar(page, "Tarefas simuladas");
  await decidir(page, "Conceder tudo");
  const tarefas = secao(page).getByRole("button", { name: /Tarefas simuladas.*Conta 1/ });
  await expect(tarefas).toBeFocused();
  await expect(tarefas).toContainText("Confirmar alterações");
  const primeira = await agenda.boundingBox();
  const segunda = await tarefas.boundingBox();
  // Na coluna de 690 px, o cartão de Ajustes reserva 24 px e 1 px de borda de cada lado.
  expect(primeira?.width).toBe(640);
  expect(segunda?.width).toBe(640);
  expect(primeira?.height).toBe(102);
  expect((segunda?.y ?? 0) - (primeira?.y ?? 0)).toBe(107);
  await capturar(page, "contas");

  await agenda.focus();
  await agenda.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Agenda simulada" });
  await expect(detalhe.getByText("Ver eventos: Sim")).toBeVisible();
  await expect(detalhe.getByText("Mudar eventos: Não")).toBeVisible();
  await capturar(page, "permissoes");
  await page.goBack();
  await expect(detalhe).not.toBeVisible();
  await expect(agenda).toBeFocused();

  await agenda.click();
  await detalhe.getByRole("button", { name: "Reconectar" }).click();
  await page.getByLabel("Conta de teste").selectOption("2");
  await decidir(page, "Conceder tudo");
  await expect(
    page.getByText("Escolha a mesma conta do serviço para reconectar.").first(),
  ).toBeVisible();
  await expect(agenda).toBeFocused();
  await capturar(page, "identidade-diferente");

  await tarefas.click();
  await page
    .getByRole("dialog", { name: "Tarefas simuladas" })
    .getByRole("button", { name: "Desconectar", exact: true })
    .click();
  const confirmar = page.getByRole("dialog", { name: "Desconectar serviço" });
  await expect(confirmar.getByText(/Seus dados continuam no serviço de origem/)).toBeVisible();
  await capturar(page, "confirmar-desconexao");
  await confirmar.getByRole("button", { name: "Confirmar desconexão" }).click();
  await expect(confirmar).not.toBeVisible();
  await expect(agenda).toBeVisible();
  await expect(secao(page).getByRole("button", { name: /Tarefas simuladas.*Conta 1/ })).toHaveCount(
    0,
    { timeout: 15_000 },
  );
  expect(page.url()).not.toContain("segredo-simulado-");
  expect(mensagens.join(" ")).not.toContain("segredo-simulado-");
});

test("mostra recusa e estados de consulta sem esconder as outras seções", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(DESTINO);
  await iniciar(page, "Tarefas simuladas");
  await decidir(page, "Recusar");
  await expect(page.getByText("Você voltou sem autorizar o serviço.").first()).toBeVisible();
  await capturar(page, "recusa");

  await page.route("**/api/v1/consultas/contasConectadas", async (rota) => {
    await rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Este acesso não permite essa ação." } },
    });
  });
  await page.reload();
  await expect(
    secao(page).getByText("Você não tem acesso às conexões nesta sessão."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Meu perfil" })).toBeVisible();
  await capturar(page, "sem-permissao");
});

test("apresenta as seis situações e o vazio quando não há provedor", async ({ page }) => {
  await entrar(page, await criarConta());
  const estados = [
    ["conectando", "Conectando"],
    ["conectado", "Conectado"],
    ["conectado_em_parte", "Conectado em parte"],
    ["atualizacao_atrasada", "Atualização atrasada"],
    ["precisa_reconectar", "Precisa reconectar"],
    ["desconectando", "Desconectando"],
  ] as const;
  const servico = {
    servico: "agenda-simulada",
    nome: "Agenda simulada",
    descricao: "Calendários e eventos",
    icone: "calendar-days",
  } as const;
  const conexoes: Contas["conexoes"] = estados.map(([situacao], indice) => ({
    ...servico,
    id: `00000000-0000-4000-8000-00000000000${indice}`,
    version: 1,
    rotulo: `Conta ${indice + 1}`,
    situacao,
    motivo: situacao === "precisa_reconectar" ? "revogada" : null,
    acesso: situacao === "conectado" ? "editar" : "consultar",
    permissoes: [
      { id: "ver", nome: "Ver eventos", concedida: true },
      { id: "mudar", nome: "Mudar eventos", concedida: situacao === "conectado" },
    ],
    conectadaEm: "2026-12-26T11:00:00.000Z",
    atualizadaEm: situacao === "conectando" ? null : "2026-12-26T12:00:00.000Z",
  }));
  let temProvedor = true;
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({
      json: {
        data: {
          servicos: temProvedor ? [servico] : [],
          conexoes: temProvedor ? conexoes : [],
          conectando: [],
        },
      },
    }),
  );
  await page.goto(DESTINO);

  for (const [[, descricao], indice] of estados.map((valor, indice) => [valor, indice] as const)) {
    const linha = secao(page).getByRole("button", { name: new RegExp(`Conta ${indice + 1}\\b`) });
    await expect(linha).toContainText(descricao);
    await expect(linha.locator(".conexoes-situacao svg")).toBeVisible();
  }
  await capturar(page, "seis-situacoes", true);
  await secao(page)
    .getByRole("button", { name: /Conta 5/ })
    .click();
  await expect(page.getByRole("dialog").getByText(/O acesso foi revogado/)).toBeVisible();
  await capturar(page, "precisa-reconectar");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();

  await page.setViewportSize({ width: 640, height: 900 });
  const linhaEstreita = secao(page).getByRole("button", { name: /Conta 2/ });
  const descricao = await linhaEstreita.locator(".conexoes-descricao").boundingBox();
  const permissao = await linhaEstreita
    .getByText("Consultar e editar", { exact: true })
    .boundingBox();
  expect(permissao?.y).toBeGreaterThan(descricao?.y ?? Infinity);
  await page.setViewportSize({ width: 1440, height: 900 });

  temProvedor = false;
  await page.reload();
  await expect(secao(page).getByText("Ainda não há serviço para conectar.")).toBeVisible();
  await expect(secao(page).getByRole("button", { name: "Conectar serviço" })).toHaveCount(0);
  await capturar(page, "vazio-sem-provedor");
});

test("uma janela nova conserva seus dados e foco quando chega o close antigo", async ({ page }) => {
  await entrar(page, await criarConta());
  await provarFechamentoAtrasado(page);
});

test("só o provedor escolhido indica a espera da autorização", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(DESTINO);
  await secao(page).getByRole("button", { name: "Conectar serviço" }).click();

  const seletor = page.getByRole("dialog", { name: "Conectar serviço" });
  const agenda = seletor.getByRole("button", { name: "Agenda simulada", exact: true });
  const tarefas = seletor.getByRole("button", { name: "Tarefas simuladas", exact: true });
  // O último da lista, que não é o segundo: o Google e o ClickUp vêm depois.
  const derradeiro = seletor.getByRole("listitem").last().getByRole("button");
  async function conferirRespiro() {
    const janela = await seletor.boundingBox();
    const ultimo = await derradeiro.boundingBox();
    if (!janela || !ultimo) throw new Error("A janela ou o último provedor está sem medida.");
    const respiro = janela.y + janela.height - ultimo.y - ultimo.height;
    expect(respiro).toBeGreaterThanOrEqual(16);
    expect(respiro).toBeLessThanOrEqual(24);
  }

  await expect(tarefas).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(agenda).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(tarefas).toBeFocused();
  await conferirRespiro();
  await capturar(page, "seletor-de-provedor");

  const pedido = Promise.withResolvers<void>();
  const soltar = Promise.withResolvers<void>();
  await page.route("**/api/conexoes/agenda-simulada/autorizar", async (rota) => {
    pedido.resolve();
    await soltar.promise;
    await rota.abort();
  });
  try {
    await agenda.click();
    await pedido.promise;
    await expect(agenda).toHaveAttribute("aria-busy", "true");
    await expect(tarefas).toBeDisabled();
    await expect(tarefas).not.toHaveAttribute("aria-busy", "true");
    await expect(seletor.getByRole("status")).toHaveText(
      "Aguardando autorização de Agenda simulada.",
    );
    await conferirRespiro();
    await capturar(page, "espera-da-autorizacao");
  } finally {
    soltar.resolve();
  }
  await expect(tarefas).toBeEnabled();
  await expect(seletor.getByRole("status")).toBeEmpty();
});

test("mostra o motivo que o servidor manda quando o serviço não abre", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto(DESTINO);
  await secao(page).getByRole("button", { name: "Conectar serviço" }).click();
  const seletor = page.getByRole("dialog", { name: "Conectar serviço" });
  const mensagem = "Muitas tentativas de conexão em pouco tempo. Aguarde alguns minutos.";
  await page.route("**/api/conexoes/agenda-simulada/autorizar", (rota) =>
    rota.fulfill({
      status: 429,
      json: { error: { code: "muitas_tentativas", message: mensagem } },
    }),
  );

  await seletor.getByRole("button", { name: "Agenda simulada", exact: true }).click();

  await expect(seletor.getByRole("alert")).toContainText(mensagem);
});

test("conta do Google sem acesso diz o que houve mesmo sem o motivo", async ({ page }) => {
  await entrar(page, await criarConta());
  const google = {
    servico: "google",
    nome: "Google",
    descricao: "Agenda",
    icone: "calendar-days",
  } as const;
  const conta: Contas["conexoes"][number] = {
    ...google,
    id: "00000000-0000-4000-8000-000000000001",
    version: 1,
    rotulo: "Conta 1",
    situacao: "precisa_reconectar",
    motivo: null,
    acesso: null,
    permissoes: [],
    conectadaEm: "2026-12-26T11:00:00.000Z",
    atualizadaEm: null,
  };
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({ json: { data: { servicos: [google], conexoes: [conta], conectando: [] } } }),
  );
  await page.goto(DESTINO);

  await secao(page)
    .getByRole("button", { name: /Google · Conta 1/ })
    .click();

  await expect(page.getByRole("dialog").getByText(/O acesso venceu ou foi retirado/)).toBeVisible();
});
