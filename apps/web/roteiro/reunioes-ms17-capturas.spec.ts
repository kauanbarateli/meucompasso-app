// capturas: MS-17
/** Reunião, revisão de tarefas e Timbro nos dois temas, para a conferência visual. */
import type { ItemDoDrive } from "@app/arquivos/contrato";
import type { Locator, Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import type { SugestoesDeProva } from "./memoria/sugestoes.ts";

const temas = ["claro", "grafite"] as const;
const larguras = [1440, 390] as const;
const curta = "00000000-0000-4000-8000-000000000101";
const ausente = "00000000-0000-4000-8000-000000000103";
const fala = "00000000-0000-4000-8000-000000000001";

const arquivo = (id: string, name: string): ItemDoDrive => ({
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
});

const sugestao = (numero: number, titulo: string, prazo: string | null) => ({
  tarefa: `00000000-0000-4000-8000-${String(numero + 200).padStart(12, "0")}`,
  version: 1,
  situacao: "aberta" as const,
  titulo,
  prazo,
  hora: null,
  fala,
  falante: { rotulo: "Pessoa 1", situacao: "confirmed" as const },
  trecho: "Fala sintética.",
});

const sugestoes: SugestoesDeProva = {
  resposta: {
    revision: 1,
    version: 1,
    status: "pronto",
    availability: "disponivel",
    estimated_cents: 1,
    sent_all: true,
    items: [
      sugestao(1, "Enviar a proposta revisada", "2099-01-05"),
      sugestao(2, "Ligar para confirmar a próxima reunião", null),
    ],
    cadastradas: [
      {
        tarefa: "00000000-0000-4000-8000-000000000209",
        titulo: "Revisar a ata",
        fala,
        mudou: false,
      },
    ],
  },
  encontradas: [],
  falharProximaProcura: false,
  operacoes: [],
};

/** O fluxo de capturas do GitHub junta só o que está nesta pasta. */
const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

async function preparar(page: Page) {
  await page.evaluate(
    ({ itens, prova, ponto }) => {
      window.memoria.drive = {
        items: itens,
        total_bytes: 0,
        trash_bytes: 0,
        uploads_available: true,
      };
      window.memoria.sugestoesDeProva = prova;
      window.memoria.resumoDaReuniao = {
        revision: 1,
        version: 1,
        status: "pronto",
        points: [{ texto: "A proposta será revisada antes do próximo encontro.", falas: [ponto] }],
        availability: "disponivel",
        estimated_cents: 1,
        parts: 1,
      };
    },
    {
      itens: [arquivo(curta, "Reunião sintética curta"), arquivo(ausente, "Reunião ausente")],
      prova: sugestoes,
      ponto: fala,
    },
  );
}

async function abrirNoDrive(page: Page, nome: string) {
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await page.getByRole("button", { name: nome, exact: true }).click();
}

/** Fotografa o alvo nos dois temas e nas duas larguras, sem rolagem lateral. */
async function fotografar(
  page: Page,
  tela: string,
  estado: string,
  opcoes: { alvo?: Locator; auditar?: string } = {},
) {
  for (const tema of temas) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    await page.evaluate(
      (modo) => document.documentElement.setAttribute("data-mc-theme", modo),
      tema,
    );
    for (const largura of larguras) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
      await capturarParaAprovacao(
        opcoes.alvo ?? page,
        { ticket: "MS-17", titulo: "Reunião e Timbro", tela, estado, tema, largura },
        { fullPage: true, style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
      if (opcoes.auditar) {
        // O contorno de foco só aparece depois do teclado; antes disso, o clique o esconde.
        await page.keyboard.press("Tab");
        const achados = await auditarPagina(page, opcoes.auditar);
        // A fala e o resumo recebem o foco só pelo programa: não são controles.
        expect(achados.filter((achado) => !/^(li#fala-|div$)/.test(achado.elemento))).toEqual([]);
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.beforeEach(async ({ page, casca }) => {
  test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");
  test.skip(casca !== "memoria", "Os estados são programados na porta em memória.");
  await page.emulateMedia({ reducedMotion: "reduce" });
});

test("capturas da reunião e da revisão de tarefas", async ({ page, app }) => {
  test.setTimeout(90_000);
  await app.abrir();
  await preparar(page);
  await abrirNoDrive(page, "Reunião sintética curta");
  await expect(page.getByText("A proposta será revisada antes do próximo encontro.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Revisar tarefas" })).toBeVisible();
  await fotografar(page, "reuniao", "pronta", { auditar: ".transcricao" });

  await page.getByRole("button", { name: "Revisar tarefas" }).click();
  const revisao = page.getByRole("dialog", { name: "Tarefas da reunião" });
  await revisao.getByRole("checkbox", { name: "Enviar a proposta revisada" }).check();
  await fotografar(page, "revisar-tarefas", "uma-marcada", { auditar: ".reuniao-dialogo" });
});

test("capturas da reunião sem resumo e da reunião ausente", async ({ page, app }) => {
  test.setTimeout(90_000);
  await app.abrir();
  await preparar(page);
  await page.evaluate(() => {
    delete window.memoria.resumoDaReuniao;
    delete window.memoria.sugestoesDeProva;
  });
  await abrirNoDrive(page, "Reunião sintética curta");
  await expect(page.getByText("Ainda não há resumo desta reunião.")).toBeVisible();
  await expect(page.getByText("Nada vira tarefa sem você escolher.")).toBeVisible();
  await fotografar(page, "reuniao", "vazia", { auditar: ".transcricao" });

  await page.getByRole("button", { name: "Drive / Reuniões" }).click();
  await page.getByRole("button", { name: "Reunião ausente", exact: true }).click();
  await expect(page.getByText("Transcrição não encontrada.")).toBeVisible();
  await fotografar(page, "reuniao", "ausente");
});

test("capturas do Timbro e dos dispositivos nos Ajustes", async ({ page, app }) => {
  test.setTimeout(90_000);
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/timbro"]').click();
  const secao = (nome: string) =>
    page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: nome, exact: true }) })
      .last();
  await expect(secao("Timbro").getByText("Trabalho sintético")).toBeVisible();
  await fotografar(page, "timbro", "envios", { alvo: secao("Timbro") });
  await page.locator(".ajustes-voltar").click();
  await page.locator('a[href="/ajustes/dispositivos"]').click();
  await expect(secao("Dispositivos").getByText("Aparelho sintético")).toBeVisible();
  await fotografar(page, "timbro", "dispositivos", { alvo: secao("Dispositivos") });
  await secao("Dispositivos").getByRole("button", { name: "Encerrar conexão" }).click();
  await fotografar(page, "timbro", "encerrar-conexao", { alvo: secao("Dispositivos") });
});
