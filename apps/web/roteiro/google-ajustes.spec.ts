// capturas: mc09-01 --project=next
import type { Contas } from "@app/conexoes/contrato";
import type { Locator, Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

const AJUSTES = "/ajustes/conexoes";
const CONEXAO = "00000000-0000-4000-8000-000000000001";
const DATA = "2026-12-26T15:00:00Z";
const FALHA = "Não foi possível guardar a escolha. Tente de novo.";
const OUTRA_CONTA = "Atenção: Escolha a mesma conta do serviço para reconectar.";
const servico = {
  servico: "google",
  nome: "Google",
  descricao: "Agenda",
  icone: "calendar-days",
} as const;
const contas: Contas = {
  servicos: [servico],
  conexoes: [
    {
      ...servico,
      id: CONEXAO,
      version: 1,
      rotulo: "Conta 1",
      situacao: "conectado",
      motivo: null,
      acesso: "consultar",
      permissoes: [{ id: "consultar_calendarios", nome: "Consultar a Agenda", concedida: true }],
      conectadaEm: DATA,
      atualizadaEm: DATA,
    },
  ],
  conectando: [],
};
const calendarios = [
  "Agenda pessoal",
  "Aniversários",
  "Aulas",
  "Calendário com um nome comprido para conferir a quebra na janela",
  "Consultas",
  "Reuniões",
  "Viagens",
].map((nome, indice) => ({
  id: `00000000-0000-4000-8000-${String(indice + 2).padStart(12, "0")}`,
  nome,
  visible: false,
  version: 1,
}));

test.skip(({ casca }) => casca !== "next", "A janela de Conexões é da casca web.");

async function preparar(page: Page) {
  await entrar(page, await criarConta());
  // O roteiro de produção mostra respostas sintéticas na própria tela de Ajustes.
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({ json: { data: contas } }),
  );
  await page.route("**/api/v1/consultas/calendariosDoGoogle**", (rota) =>
    rota.fulfill({ json: { data: calendarios } }),
  );
}

async function capturar(page: Page, nome: string) {
  if (process.env.CAPTURAS !== "1") return;
  const partes = /^(claro|grafite)-(.*?)(?:-(\d+))?$/.exec(nome);
  if (!partes) throw new Error(`Nome de captura inválido: ${nome}`);
  const anterior = page.viewportSize();
  for (const largura of partes[3] ? [Number(partes[3])] : [1440, 320]) {
    await page.setViewportSize({ width: largura, height: 900 });
    await capturarParaAprovacao(page, {
      ticket: "MC09-01",
      titulo: "Conectar o Google",
      tela: "conectar-google",
      estado: partes[2] ?? "estado",
      tema: partes[1] as "claro" | "grafite",
      largura,
    });
  }
  if (anterior) await page.setViewportSize(anterior);
}

async function conferirFocoDaLinha(page: Page, linha: Locator) {
  await expect(linha).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(linha).toBeFocused();
  await expect(linha).toHaveCSS("outline-style", "solid");
}

for (const [tema, esquema] of [
  ["claro", "light"],
  ["grafite", "dark"],
] as const) {
  test.describe(tema, () => {
    test.use({ colorScheme: esquema, reducedMotion: "reduce" });

    test("mostra o alerta focado e a caixa inteira na área visível", async ({ page }) => {
      await preparar(page);
      await page.route("**/api/v1/comandos", (rota) =>
        rota.fulfill({
          status: 503,
          json: { error: { code: "indisponivel", message: "Falha em ensaio." } },
        }),
      );
      for (const width of [320, 1440]) {
        await page.setViewportSize({ width, height: width === 320 ? 740 : 900 });
        await page.goto(AJUSTES);
        await page.getByRole("button", { name: /Google · Conta 1/ }).click();
        const detalhe = page.getByRole("dialog", { name: "Google" });
        const caixa = detalhe.getByRole("checkbox", { name: /Calendário com um nome comprido/ });
        const linha = caixa.locator("xpath=ancestor::li");
        await caixa.focus();
        await linha.evaluate((el) => el.scrollIntoView({ block: "end" }));
        await caixa.press("Space");

        const alerta = linha.getByRole("alert");
        await expect(alerta).toHaveText(FALHA);
        await expect(alerta).toBeFocused();
        await expect(alerta).toHaveCSS("outline-style", "solid");
        await expect(alerta).toBeInViewport({ ratio: 1 });
        await expect(caixa).toBeInViewport({ ratio: 1 });
        await expect(caixa).not.toBeChecked();
        await capturar(page, `${tema}-falha-de-escolha-${width}`);
        await page.keyboard.press("Shift+Tab");
        await expect(caixa).toBeFocused();
      }
    });

    test("Ajustes foca a conta original após recusar outra conta", async ({ page }) => {
      await preparar(page);
      const origem = new URL(page.url()).origin;
      await page.route("**/api/conexoes/google/autorizar", (rota) =>
        rota.fulfill({ json: { data: { endereco: `${origem}/retorno-google-sintetico` } } }),
      );
      const destino = `${origem}${AJUSTES}?conexao=${CONEXAO}&resultado=outra_identidade`;
      await page.route("**/retorno-google-sintetico", (rota) =>
        rota.fulfill({ status: 303, headers: { location: destino } }),
      );
      await page.goto(`${AJUSTES}?conexao=${CONEXAO}&resultado=conectado`);
      const linha = page.getByRole("button", { name: /Google · Conta 1/ });
      await conferirFocoDaLinha(page, linha);
      await capturar(page, `${tema}-linha-com-foco`);

      await linha.press("Enter");
      await page
        .getByRole("dialog", { name: "Google" })
        .getByRole("button", { name: "Reconectar" })
        .click();
      await expect(page.getByText(OUTRA_CONTA, { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /Google · Conta 2/ })).toHaveCount(0);
      await conferirFocoDaLinha(page, linha);
      await capturar(page, `${tema}-outra-conta-na-reconexao`);
    });
  });
}
