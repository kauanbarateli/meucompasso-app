// capturas: MS-19
import type { Contas } from "@app/conexoes/contrato";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

const TICKET = "MS-19";
const TITULO = "Ajustes e Conexões";
const LARGURAS = [1440, 390] as const;
const TEMAS = [
  ["claro", "light"],
  ["grafite", "dark"],
] as const;

/** Cada seção de Ajustes que tem prévia aprovada, e o nome com que a captura é arquivada. */
const SECOES = [
  ["perfil", "perfil"],
  ["aparencia", "aparencia"],
  ["baixar-dados", "copia"],
  ["atalhos", "atalhos"],
  ["excluir-conta", "excluir"],
] as const;

const google = {
  servico: "google",
  nome: "Google",
  descricao: "Agenda",
  icone: "calendar-days",
} as const;
const clickup = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Tarefas",
  icone: "plug",
  entrada: "chave",
} as const;
const AGENDA = { id: "consultar_calendarios", nome: "Consultar a Agenda", concedida: true };
const TAREFAS = { id: "consultar_tarefas", nome: "Consultar tarefas", concedida: true };
/** Antes da hora fixa das capturas, para "há quanto tempo" não mudar entre as rodadas. */
const DATA = "2026-03-18T13:00:00Z";
const id = (numero: number) => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;

function conexao(
  numero: number,
  servico: typeof google | typeof clickup,
  mudancas: Partial<Contas["conexoes"][number]> = {},
): Contas["conexoes"][number] {
  return {
    ...servico,
    id: id(numero),
    version: 1,
    rotulo: `Conta ${numero}`,
    situacao: "conectado",
    motivo: null,
    acesso: "consultar",
    permissoes: [servico.servico === "google" ? AGENDA : TAREFAS],
    conectadaEm: DATA,
    atualizadaEm: DATA,
    ...mudancas,
  };
}

/** Os estados que a consulta sabe distinguir, um por linha. */
const variosEstados: Contas = {
  servicos: [google, clickup],
  conexoes: [
    conexao(1, google),
    conexao(2, google, { atualizadaEm: null }),
    conexao(3, google, { situacao: "precisa_reconectar", motivo: "revogada" }),
    conexao(4, clickup, { situacao: "atualizacao_atrasada" }),
    conexao(5, clickup, { situacao: "conectado_em_parte" }),
    conexao(6, clickup, { situacao: "desconectando", atualizadaEm: null }),
  ],
  conectando: [google],
};
const semConexao: Contas = { servicos: [google, clickup], conexoes: [], conectando: [] };
const calendarios = ["Agenda pessoal", "Aulas", "Reuniões", "Viagens"].map((nome, indice) => ({
  id: id(indice + 20),
  nome,
  visible: indice < 2,
  version: 1,
}));

test.skip(
  ({ casca }) => process.env.CAPTURAS !== "1" || casca !== "next",
  "As capturas usam uma conta sintética da casca web.",
);

async function responderContas(page: Page, contas: Contas) {
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({ json: { data: contas } }),
  );
  await page.route("**/api/v1/consultas/calendariosDoGoogle**", (rota) =>
    rota.fulfill({ json: { data: calendarios } }),
  );
}

async function abrirSecao(page: Page, secao: string) {
  await page.goto(`/ajustes/${secao}`);
  const alvo = page.locator(`#ajustes-${secao}`);
  await expect(alvo.getByRole("heading").first()).toBeVisible();
  await expect(alvo.locator(".esqueleto")).toHaveCount(0);
  return alvo;
}

for (const [tema, esquema] of TEMAS) {
  for (const largura of LARGURAS) {
    test.describe(`${tema} · ${largura}`, () => {
      test.use({
        colorScheme: esquema,
        reducedMotion: "reduce",
        viewport: { width: largura, height: 900 },
      });
      const dados = (tela: string, estado: string) => ({
        ticket: TICKET,
        titulo: TITULO,
        tela,
        estado,
        tema,
        largura,
      });

      test("captura Ajustes e as seções", async ({ page }) => {
        await entrar(page, await criarConta());
        await responderContas(page, variosEstados);

        await page.goto("/ajustes");
        await expect(page.getByRole("button", { name: /Google · Conta 1/ })).toBeVisible();
        await expect(page.locator(".ajustes .esqueleto")).toHaveCount(0);
        await capturarParaAprovacao(page, dados("ajustes", "pagina-inteira"), { fullPage: true });

        for (const [secao, tela] of SECOES) {
          const alvo = await abrirSecao(page, secao);
          await capturarParaAprovacao(alvo, dados(tela, "secao"));
        }
      });

      test("captura as conexões e a conta do Google", async ({ page }) => {
        await entrar(page, await criarConta());
        await responderContas(page, variosEstados);

        const lista = await abrirSecao(page, "conexoes");
        await expect(page.getByRole("button", { name: /Google · Conta 1/ })).toBeVisible();
        await capturarParaAprovacao(lista, dados("conexoes", "varios-estados"));

        const janela = page.getByRole("dialog", { name: "Google" });
        await page.getByRole("button", { name: /Google · Conta 1/ }).click();
        await expect(janela.getByRole("checkbox", { name: /Agenda pessoal/ })).toBeVisible();
        await capturarParaAprovacao(page, dados("google", "em-dia"));
        await page.keyboard.press("Escape");
        await expect(janela).toBeHidden();

        await page.getByRole("button", { name: /Google · Conta 3/ }).click();
        await expect(janela.getByRole("button", { name: "Reconectar" })).toBeVisible();
        await capturarParaAprovacao(page, dados("google", "precisa-autorizar"));

        await page.unroute("**/api/v1/consultas/contasConectadas");
        await responderContas(page, semConexao);
        await abrirSecao(page, "conexoes");
        await expect(page.getByText("Nenhum serviço conectado.")).toBeVisible();
        await capturarParaAprovacao(lista, dados("conexoes", "vazio"));

        await page.unroute("**/api/v1/consultas/contasConectadas");
        await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
          rota.fulfill({
            status: 500,
            json: { error: { code: "indisponivel", message: "Falha em ensaio." } },
          }),
        );
        await page.goto("/ajustes/conexoes");
        await expect(lista.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
        await capturarParaAprovacao(lista, dados("conexoes", "erro"));
      });
    });
  }
}
