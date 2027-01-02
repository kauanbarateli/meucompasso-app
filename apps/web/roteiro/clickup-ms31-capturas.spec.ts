// capturas: MS-31 --project=next
// ClickUp dentro do app: o campo da chave, a janela da conta e a etapa das contas, com dados
// inventados e sem contato com o ClickUp.
import type { Browser, Page } from "@playwright/test";
import { ENDERECOS_DAS_SECOES } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { type Acesso, criarConta, expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;
const data = "2026-12-28T12:40:00Z";
const id = (numero: number) => `00000000-0000-4000-8000-${numero.toString().padStart(12, "0")}`;

const PERMISSOES = [
  { id: "consultar_tarefas", nome: "Consultar tarefas atribuídas a mim" },
  { id: "alterar_tarefas", nome: "Alterar tarefas, com a sua confirmação" },
];
const CLICKUP = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Suas tarefas do ClickUp, com a sua chave.",
  entrada: "chave",
  permissoes: PERMISSOES,
};
const CONTA = {
  ...CLICKUP,
  id: id(50),
  version: 1,
  rotulo: "Conta sintética",
  situacao: "conectado",
  motivo: null,
  acesso: "consultar",
  permissoes: PERMISSOES.map((permissao) => ({ ...permissao, concedida: true })),
  conectadaEm: data,
  atualizadaEm: data,
};
const item = (kind: string, numero: number, external_id: string, name: string) => ({
  id: id(numero),
  workspace_id: "9001",
  kind,
  external_id,
  space_id: kind === "workspace" ? "" : "s1",
  name,
  selected: kind !== "workspace",
  loaded_at: data,
  version: 1,
});
const SEM_ESCOLHA = {
  itens: [],
  situacoes: [],
  cargas: [],
  perdas: 0,
  descobrindo: false,
  esperando: false,
  semResposta: false,
  falhou: false,
};
const COM_TAREFAS = {
  ...SEM_ESCOLHA,
  tarefas: 12,
  itens: [
    item("workspace", 60, "9001", "Estúdio Norte"),
    item("space", 61, "s1", "Produção"),
    item("list", 62, "l1", "Entregas"),
    item("list", 63, "l2", "Revisões"),
  ],
};

// O serviço comum das capturas tem a data parada, e a sessão aberta nele já nasce vencida para o
// navegador. Este sobe a mesma compilação com o relógio de verdade.
let servico: Awaited<ReturnType<typeof subirComCofre>> | undefined;
test.beforeAll(async () => {
  servico = await subirComCofre("start", crypto.randomUUID());
});
test.afterAll(async () => {
  await servico?.parar();
});

/** Abre uma página já com a sessão da conta, sem passar pelo Painel. */
async function comSessao(browser: Browser, acesso: Acesso, fazer: (page: Page) => Promise<void>) {
  const origem = servico?.origem ?? "";
  const contexto = await browser.newContext({
    baseURL: origem,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    viewport: { width: 1440, height: 900 },
  });
  try {
    const page = await contexto.newPage();
    const sessao = await page.request.post("/api/entrar", {
      headers: { origin: origem },
      data: { email: acesso.email, senha: acesso.senha },
    });
    expect(sessao.ok()).toBe(true);
    await fazer(page);
  } finally {
    await contexto.close();
  }
}

async function responder(page: Page, conexoes: object[], catalogo: object = SEM_ESCOLHA) {
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({ json: { data: { servicos: [CLICKUP], conectando: [], conexoes } } }),
  );
  await page.route("**/api/v1/consultas/catalogoClickUp*", (rota) =>
    rota.fulfill({ json: { data: catalogo } }),
  );
}

async function fotografar(page: Page, tela: string, estado: string) {
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    for (const largura of [1440, 390] as const) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      await page.evaluate((modo) => {
        document.documentElement.setAttribute("data-mc-theme", modo);
      }, tema);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${tela}, ${estado}, ${largura} px`,
      ).toBeLessThanOrEqual(largura);
      await capturarParaAprovacao(
        page,
        { ticket: "MS-31", titulo: "ClickUp dentro do app", tela, estado, tema, largura },
        { style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("o campo da chave", async ({ browser, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await comSessao(browser, await criarConta(), async (page) => {
    await responder(page, []);
    await page.goto(ENDERECOS_DAS_SECOES.conexoes);
    await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "ClickUp", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Conectar e trazer minhas tarefas" }),
    ).toBeVisible();
    await fotografar(page, "chave", "vazia");
  });
});

for (const [estado, catalogo, botao] of [
  ["sem-escolha", SEM_ESCOLHA, "Trazer minhas tarefas"],
  ["com-tarefas", COM_TAREFAS, "Atualizar agora"],
] as const) {
  test(`a janela do ClickUp ${estado}`, async ({ browser, casca, browserName }) => {
    test.skip(casca !== "next" || browserName !== "chromium");
    await comSessao(browser, await criarConta(), async (page) => {
      await responder(page, [CONTA], catalogo);
      await page.goto(ENDERECOS_DAS_SECOES.conexoes);
      await page.getByRole("button", { name: /ClickUp · Conta sintética/ }).click();
      await expect(page.getByRole("button", { name: botao, exact: true })).toBeVisible();
      await fotografar(page, "janela", estado);
      if (estado !== "com-tarefas") return;
      await page.getByText("Filtrar por espaço ou lista").click();
      await expect(page.getByRole("checkbox", { name: "Entregas" })).toBeChecked();
      await fotografar(page, "janela", "filtro-aberto");
    });
  });
}

test("a etapa das contas com o ClickUp conectado", async ({ browser, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  const acesso = await criarConta("America/Sao_Paulo", { comConfiguracao: true });
  await comSessao(browser, acesso, async (page) => {
    await responder(page, [CONTA]);
    await page.goto("/primeiro-acesso");
    await page.getByRole("button", { name: "Vamos começar", exact: true }).click();
    await page.getByRole("button", { name: "Usar só o nome", exact: true }).click();
    await expect(page.getByText("Etapa 2 de 4")).toBeVisible();
    await page.getByRole("button", { name: "Continuar", exact: true }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Conta conectada", exact: true }),
    ).toBeVisible();
    await fotografar(page, "etapa-contas", "conectada");
  });
});
