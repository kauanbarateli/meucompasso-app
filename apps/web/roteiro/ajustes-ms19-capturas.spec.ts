// capturas: MS-19 --project=memoria
// Na casca em memória: o relógio fixo do serviço de capturas impede a entrada na casca web.
import type { Contas } from "@app/conexoes/contrato";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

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

/** O fluxo de capturas do GitHub junta só o que está nesta pasta. */
const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;
test.skip(
  ({ casca }) => process.env.CAPTURAS !== "1" || casca !== "memoria",
  "Só quando as capturas são pedidas, com dados inventados em memória.",
);

/** Muda de tela sem recarregar: os dados em memória não sobrevivem a uma carga nova. */
async function ir(page: Page, caminho: string) {
  await page.evaluate((destino) => {
    history.pushState(null, "", destino);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, caminho);
}

async function responderContas(page: Page, contas: Contas) {
  await page.evaluate((valor) => {
    window.memoria.googleContas = valor;
  }, contas);
}

async function abrirSecao(page: Page, secao: string) {
  await ir(page, `/ajustes/${secao}`);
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

      test("captura Ajustes e as seções", async ({ app, page }) => {
        await app.abrir();
        await responderContas(page, variosEstados);

        await ir(page, "/ajustes");
        await expect(page.locator(".ajustes").first()).toBeVisible();
        await expect(page.locator(".ajustes .esqueleto")).toHaveCount(0);
        await capturarParaAprovacao(page, dados("ajustes", "pagina-inteira"), {
          fullPage: true,
          diretorio: PASTA,
        });

        for (const [secao, tela] of SECOES) {
          const alvo = await abrirSecao(page, secao);
          await capturarParaAprovacao(alvo, dados(tela, "secao"), { diretorio: PASTA });
        }
      });

      test("captura as conexões em vários estados e sem nenhuma", async ({ app, page }) => {
        await app.abrir();
        await responderContas(page, variosEstados);

        const lista = await abrirSecao(page, "conexoes");
        await expect(page.getByRole("button", { name: /Google · Conta 1/ })).toBeVisible();
        await capturarParaAprovacao(lista, dados("conexoes", "varios-estados"), {
          diretorio: PASTA,
        });

        await page.getByRole("button", { name: /Google · Conta 3/ }).click();
        const janela = page.getByRole("dialog", { name: "Google" });
        await expect(janela.getByRole("button", { name: "Reconectar" })).toBeVisible();
        await capturarParaAprovacao(page, dados("google", "precisa-autorizar"), {
          diretorio: PASTA,
        });
        await page.keyboard.press("Escape");
        await expect(janela).toBeHidden();

        await ir(page, "/");
        await responderContas(page, semConexao);
        await abrirSecao(page, "conexoes");
        await expect(page.getByText("Nenhum serviço conectado.")).toBeVisible();
        await capturarParaAprovacao(lista, dados("conexoes", "vazio"), { diretorio: PASTA });
      });
    });
  }
}
