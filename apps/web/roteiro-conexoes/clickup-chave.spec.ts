/** Os estados da conexão por chave, com o serviço respondido aqui no formato do contrato. */
import type { Contas } from "@app/conexoes/contrato";
import { expect, type Page, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";

// Um pedido interceptado ainda no ar quando o teste acaba não pode derrubá-lo.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

const CHAVE = "pk_0000000_SINTETICAFALSA0000000000";
const ID = "00000000-0000-4000-8000-000000000001";
const SERVICO = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Tarefas atribuídas a mim",
  icone: "plug",
} as const;
const PERMISSOES = [
  { id: "consultar_tarefas", nome: "Consultar tarefas atribuídas a mim" },
  { id: "alterar_tarefas", nome: "Alterar tarefas, com a sua confirmação" },
];

const conectada = (situacao: "conectado" | "precisa_reconectar"): Contas["conexoes"][number] => ({
  ...SERVICO,
  id: ID,
  version: 1,
  rotulo: "Conta sintética",
  situacao,
  motivo: situacao === "precisa_reconectar" ? "recusada" : null,
  acesso: "confirmar",
  permissoes: PERMISSOES.map((permissao) => ({ ...permissao, concedida: true })),
  conectadaEm: "2026-12-26T11:00:00.000Z",
  atualizadaEm: "2026-12-26T12:00:00.000Z",
});

const GOOGLE: Contas["servicos"][number] = {
  servico: "google",
  nome: "Google",
  descricao: "Agenda e Gmail",
  icone: "calendar-days",
};

/** O serviço de mentira: o que ele lista, o que responde à chave e o que recebeu. */
async function servico(
  page: Page,
  conexoes: Contas["conexoes"] = [],
  outros: Contas["servicos"] = [],
) {
  const estado = {
    conexoes,
    recusa: null as string | null,
    pedidos: [] as unknown[],
  };
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({
      json: {
        data: {
          servicos: [...outros, { ...SERVICO, entrada: "chave", permissoes: PERMISSOES }],
          conexoes: estado.conexoes,
          conectando: [],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/catalogoClickUp**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          itens: [],
          situacoes: [],
          cargas: [],
          perdas: 0,
          descobrindo: false,
          esperando: false,
          semResposta: false,
          falhou: false,
        },
      },
    }),
  );
  await page.route("**/api/conexoes/clickup/chave", (rota) => {
    estado.pedidos.push(rota.request().postDataJSON());
    if (estado.recusa)
      return rota.fulfill({ status: 422, json: { error: { code: estado.recusa } } });
    estado.conexoes = [conectada("conectado")];
    return rota.fulfill({
      json: { situacao: "conectada", conexao: ID, rotulo: "Conta sintética" },
    });
  });
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  return estado;
}

const CONECTAR = "Conectar e trazer minhas tarefas";

const janela = (page: Page) => page.getByRole("dialog");
const campo = (page: Page) => janela(page).getByLabel("Chave do ClickUp", { exact: true });

async function abrirFormulario(page: Page) {
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await janela(page).getByRole("button", { name: "ClickUp", exact: true }).click();
  await expect(campo(page)).toBeFocused();
}

test("sem conta, pede a chave escondida, diz onde achá-la e não a guarda", async ({ page }) => {
  const estado = await servico(page);
  await abrirFormulario(page);
  await expect(campo(page)).toHaveClass(/conexoes-chave-oculta/);
  await expect(campo(page)).toHaveAttribute("autocomplete", "off");
  await expect(janela(page).getByText(/Settings, Apps, API Token, Generate/)).toBeVisible();
  await expect(janela(page).getByText(/tudo o que você vê no ClickUp/)).toBeVisible();
  await expect(janela(page).getByRole("link", { name: /página da chave/ })).toHaveAttribute(
    "href",
    "https://app.clickup.com/settings/apps",
  );
  for (const { nome } of PERMISSOES) {
    await expect(janela(page).getByRole("checkbox", { name: nome })).toBeChecked();
  }

  await campo(page).press("Enter");
  await expect(janela(page).getByText("Cole a chave para continuar.")).toBeVisible();
  expect(estado.pedidos).toHaveLength(0);

  await campo(page).fill(CHAVE);
  await janela(page).getByRole("button", { name: "Mostrar chave" }).click();
  await expect(campo(page)).not.toHaveClass(/conexoes-chave-oculta/);
  await janela(page).getByRole("button", { name: "Ocultar chave" }).click();
  await expect(campo(page)).toHaveClass(/conexoes-chave-oculta/);
  expect(page.url()).not.toContain(CHAVE);
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain(CHAVE);

  await page.setViewportSize({ width: 320, height: 700 });
  await expect(janela(page).getByRole("button", { name: CONECTAR, exact: true })).toBeVisible();
  expect(
    await janela(page).evaluate((elemento) => elemento.scrollWidth <= elemento.clientWidth),
  ).toBe(true);

  await janela(page).getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(janela(page).getByRole("button", { name: "ClickUp", exact: true })).toBeFocused();
});

for (const [codigo, frase] of [
  ["chave_invalida", /não tem o formato de uma chave/],
  ["chave_recusada", /não aceitou esta chave\. Gere outra/],
  ["limite_de_contas", /limite de contas do ClickUp\. Desconecte uma/],
  ["muitas_tentativas", /Espere alguns minutos/],
  ["servico_indisponivel", /não respondeu\. Tente de novo daqui a pouco/],
] as const) {
  test(`a recusa ${codigo} diz o que fazer e deixa o que foi colado`, async ({ page }) => {
    const estado = await servico(page);
    estado.recusa = codigo;
    await abrirFormulario(page);
    await campo(page).fill(CHAVE);
    await janela(page).getByRole("button", { name: CONECTAR, exact: true }).click();
    await expect(janela(page).getByRole("alert")).toHaveText(frase);
    await expect(campo(page)).toHaveValue(CHAVE);
  });
}

test("sem internet, diz o que conferir e deixa o que foi colado", async ({ page }) => {
  await servico(page);
  await page.route("**/api/conexoes/clickup/chave", (rota) => rota.abort("internetdisconnected"));
  await abrirFormulario(page);
  await campo(page).fill(CHAVE);
  await janela(page).getByRole("button", { name: CONECTAR, exact: true }).click();
  await expect(janela(page).getByRole("alert")).toContainText("Confira a conexão com a internet");
  await expect(campo(page)).toHaveValue(CHAVE);
});

test("conectada, mostra a conta na mesma janela e a chave não volta", async ({ page }) => {
  const estado = await servico(page);
  await abrirFormulario(page);
  await campo(page).fill(`  ${CHAVE}  `);
  await campo(page).press("Enter");
  await expect(janela(page).getByText("Conta sintética")).toBeVisible();
  await expect(janela(page).getByRole("button", { name: "Trocar chave" })).toBeVisible();
  await expect(janela(page).getByRole("button", { name: "Desconectar" })).toBeVisible();
  await expect(janela(page).getByRole("heading", { name: "Suas tarefas" })).toBeVisible();
  await expect(campo(page)).toHaveCount(0);
  expect(await page.content()).not.toContain("SINTETICAFALSA");
  expect(estado.pedidos).toEqual([
    { chave: CHAVE, permissoes: PERMISSOES.map(({ id }) => id), trazer: true },
  ]);
});

test("trocar por chave de outra pessoa recusa, e cancelar volta à conta", async ({ page }) => {
  const estado = await servico(page, [conectada("conectado")]);
  estado.recusa = "outra_conta";
  await page.getByRole("button", { name: /ClickUp · Conta sintética/ }).click();
  await janela(page).getByRole("button", { name: "Trocar chave" }).click();
  await expect(janela(page).getByRole("heading", { name: "Trocar chave" })).toBeVisible();
  await campo(page).fill(CHAVE);
  await janela(page).getByRole("button", { name: "Trocar chave" }).click();
  await expect(janela(page).getByRole("alert")).toHaveText(/é de outra pessoa no ClickUp/);
  expect(estado.pedidos).toEqual([
    { chave: CHAVE, permissoes: PERMISSOES.map(({ id }) => id), reconectar: ID },
  ]);
  await janela(page).getByRole("button", { name: "Cancelar" }).click();
  await expect(janela(page).getByRole("button", { name: "Trocar chave" })).toBeFocused();
});

test("chave que deixou de valer e desconexão dizem o que acontece com ela", async ({ page }) => {
  await servico(page, [conectada("precisa_reconectar")]);
  await page.getByRole("button", { name: /ClickUp · Conta sintética/ }).click();
  await expect(janela(page).getByText(/não aceita mais esta chave/)).toBeVisible();
  await expect(janela(page).getByRole("button", { name: "Reconectar" })).toHaveCount(0);
  await janela(page).getByRole("button", { name: "Desconectar" }).click();
  await expect(janela(page).getByText(/continua valendo lá até você gerar outra/)).toBeVisible();
});

test("quem veio do app sem sessão entra, vê os serviços e chega ao campo da chave", async ({
  page,
}) => {
  const { email, senha } = await criarConta();
  await page.goto("/ajustes/conexoes?conectar=chave");
  await expect(page).toHaveURL(/\/entrar\?volta=chave$/);

  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();

  // Com mais de um serviço, o app não diz qual: a pessoa escolhe na lista.
  await janela(page).getByRole("button", { name: "ClickUp", exact: true }).click();
  await expect(campo(page)).toBeVisible();
  await expect(page).toHaveURL(/\/ajustes\/conexoes$/);
});

test("com dois serviços, o pedido do app abre a lista e o do ClickUp, o campo", async ({
  page,
}) => {
  await servico(page, [], [GOOGLE]);
  await page.goto("/ajustes/conexoes?conectar=chave");
  await expect(janela(page).getByRole("button", { name: "ClickUp", exact: true })).toBeVisible();
  await expect(campo(page)).toHaveCount(0);

  await page.goto("/ajustes/conexoes?conectar=clickup");
  await expect(campo(page)).toBeVisible();
  await expect(page).toHaveURL(/\/ajustes\/conexoes$/);
});
