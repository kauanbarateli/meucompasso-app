/** Quatro semanas de leitura. Quem decide se há postal é a rotina, inclusive ao desfazer. */
import { auditarPagina } from "../e2e/auditoria.ts";
import { expect, test } from "./casca.ts";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

test.skip(
  ({ casca }) => casca !== "memoria",
  "A amostra de quatro semanas é criada na porta em memória.",
);
const dia = (n: number) => new Date(Date.UTC(2026, 3, n)).toISOString().slice(0, 10);
function amostra() {
  return ["Ler por 20 min", "Caminhar", "Estudar design", "Cuidar das plantas"].map((nome, i) => {
    const meta = [3, 3, 3, 2][i];
    const marcas =
      i === 0
        ? [-8, -7, -6, -1, 0, 1, 6, 7, 8, 13, 14]
        : i === 1
          ? [6, 7, 8, 13, 15]
          : i === 2
            ? [13]
            : [15];
    if (i === 0) marcas.push(16);

    return {
      id: `01990000-0000-7000-8000-00000000000${i + 2}`,
      version: 1,
      nome,
      icone: ["book", "steps", "graduation", "sprout"][i],
      inicio: dia(-8),
      metas: [{ desde: dia(-8), vezes: meta }],
      paradas: [],
      marcas: marcas.map(dia),
      estudo: i === 2 ? [dia(14)] : [],
    };
  }) as unknown as HabitoEmMemoria[];
}

test.beforeEach(async ({ page, app }) => {
  await page.clock.setFixedTime(new Date("2026-04-16T15:00:00Z"));
  await app.abrir();
  await page.evaluate((lista) => window.memoria.comHabitos(lista), amostra());
  await page.goto("/habitos");
  await expect(page.getByRole("img", { name: "Personagem sorrindo" })).toBeVisible();
});
test("desfazer restaura a quarta semana, o calendário e o postal mesmo antes do recibo", async ({
  page,
  app,
}) => {
  const postal = page.getByRole("button", { name: /Meus postais/ });
  const total = page.getByRole("progressbar");
  const dia = page.getByRole("gridcell", { name: /hoje$/ });
  await expect(postal).toContainText("Ler por 20 min");
  const soltar = await app.segurarEnvio();
  await page.getByRole("button", { name: /^Ler por 20 min, .*hoje$/ }).press("Space");
  await expect(total).toHaveAttribute("value", "7");
  await expect(dia).toHaveAccessibleName(/0 registros|nenhum registro/i);
  await expect(postal).toContainText("O primeiro postal");
  await expect(page.getByRole("img", { name: "Personagem acenando" })).toBeVisible();
  await page.getByRole("button", { name: "Desfazer", exact: true }).press("Enter");
  await expect(total).toHaveAttribute("value", "8");
  await expect(dia).toHaveAccessibleName(/1 registro/);
  await expect(postal).toContainText("Ler por 20 min");
  await soltar();
  await postal.click();
  const colecao = page.getByRole("dialog", { name: "Meus postais" });
  const abrir = colecao.getByRole("button", { name: /^Abrir postal de Ler por 20 min/ });
  await expect(abrir).toContainText("4 semanas cumpridas");
  await abrir.press("Enter");
  const cartao = page.getByRole("dialog", { name: "Seu postal" });
  await expect(cartao).toContainText("4 semanas seguidas");
  await expect(cartao).toContainText("16 de abril de 2026");
  await expect(cartao.getByRole("heading", { name: "Vela ao vento" })).toBeFocused();
  await cartao.getByRole("button", { name: "Meus postais" }).press("Enter");
  await expect(abrir).toBeFocused();
});
test("o extra fica separado e o registro de Estudos explica onde corrigir", async ({ page }) => {
  const linha = page.getByRole("row", { name: /Ler por 20 min/ });
  await linha.getByRole("button", { name: /quarta-feira/i }).click();
  await expect(linha).toContainText("+1 extra");
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "8");
  await page.getByRole("button", { name: /Ver registro de Estudos/ }).press("Enter");
  const janela = page.getByRole("dialog", { name: "Registro de Estudos" });
  await expect(janela).toContainText("corrija a sessão em Estudos");
  await janela.getByRole("button", { name: "Ir a Estudos" }).click();
  await expect(page).toHaveURL(/\/estudos/);
});
test("as setas mudam só a opção do grupo em foco e Cancelar conserva o visual", async ({
  page,
}) => {
  const abrir = page.getByRole("button", { name: "Personagem", exact: true });
  await abrir.press("Enter");
  const janela = page.getByRole("dialog", { name: "Seu personagem" });
  const escolhas = [
    ["Cabelo", "Ondas", "Cachos"],
    ["Óculos", "Redondos", "Retos"],
    ["Pele", "Papel", "Pêssego"],
    ["Cor do cabelo", "Preto", "Castanho"],
    ["Camiseta", "Preto", "Anil"],
  ] as const;
  const opcao = (grupo: string, nome: string) =>
    janela
      .getByRole("group", { name: grupo, exact: true })
      .getByRole("radio", { name: nome, exact: true });
  for (const [grupo, inicial, seguinte] of escolhas) {
    const atual = opcao(grupo, inicial);
    const proxima = opcao(grupo, seguinte);
    await expect(atual).toBeChecked();
    await atual.press("ArrowRight");
    await expect(proxima).toBeFocused();
    await expect(proxima).toBeChecked();
    await expect(atual).not.toBeChecked();
    await expect(janela.getByRole("radio", { checked: true })).toHaveCount(escolhas.length);
  }
  await janela.getByRole("button", { name: "Cancelar" }).press("Enter");
  await expect(abrir).toBeFocused();
  await abrir.press("Enter");
  for (const [grupo, inicial] of escolhas) await expect(opcao(grupo, inicial)).toBeChecked();
});

test("cancelar conserva o desenho, salvar sem ele conserva a grade e o calendário", async ({
  page,
}) => {
  const abrir = page.getByRole("button", { name: "Personagem", exact: true });
  const mostrar = page.getByLabel("Mostrar personagem e postais");
  await abrir.press("Enter");
  await expect(page.getByRole("radio")).toHaveCount(19);
  await mostrar.uncheck();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(abrir).toBeFocused();
  await abrir.press("Enter");
  await expect(mostrar).toBeChecked();
  await mostrar.uncheck();
  await page.getByRole("button", { name: "Salvar visual" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".habito-amigo, .habito-postais")).toHaveCount(0);
  await page.getByRole("button", { name: /^Caminhar, .*hoje$/ }).click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "9");
  await page.getByRole("gridcell", { name: /hoje$/ }).press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Caminhar");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("gridcell", { name: /hoje$/ })).toBeFocused();
});
test("a perda de uma marca após sair de Hábitos avisa sem expor o nome do hábito", async ({
  page,
  app,
}) => {
  const soltar = await app.segurarEnvio();
  await page.getByRole("button", { name: /^Caminhar, .*hoje$/ }).click();
  await page.getByRole("link", { name: "Tarefas" }).first().click();
  await expect(page.getByRole("heading", { name: "Tarefas", level: 1 })).toBeVisible();
  await soltar("sem_chegar");
  const aviso = page.getByRole("alert").filter({ hasText: "Uma marca ficou sem confirmação" });
  await expect(aviso).toBeVisible();
  await expect(aviso).not.toContainText("Caminhar");
  await aviso.getByRole("button", { name: "Dispensar" }).click();
  await expect(aviso).toHaveCount(0);
});

test("o conflito relê o visual de outro aparelho e permite salvar na versão nova", async ({
  page,
}) => {
  const abrir = page.getByRole("button", { name: "Personagem", exact: true });
  await abrir.click();
  await page.evaluate(() => {
    window.memoria.proximoVisual = "conflito";
  });
  const janela = page.getByRole("dialog", { name: "Seu personagem" });
  await janela.getByText("Anil", { exact: true }).click();
  const salvar = janela.getByRole("button", { name: "Salvar visual" });
  await salvar.click();
  await expect(janela.getByRole("alert")).toContainText("outro aparelho");
  await expect(janela.getByRole("radio", { name: "Terracota" })).toBeChecked();
  await janela.getByText("Curto", { exact: true }).click();
  await salvar.click();
  await expect(janela).toHaveCount(0);
  await page.reload();
  await abrir.click();
  await expect(janela.getByRole("radio", { name: "Curto" })).toBeChecked();
  await expect(janela.getByRole("radio", { name: "Terracota" })).toBeChecked();
});

test("a gravação na fila fecha o diálogo e mantém o visual escolhido", async ({ page }) => {
  const abrir = page.getByRole("button", { name: "Personagem", exact: true });
  await abrir.click();
  await page.evaluate(() => {
    window.memoria.proximoVisual = "fila";
  });
  const janela = page.getByRole("dialog", { name: "Seu personagem" });
  await janela.getByText("Cachos", { exact: true }).click();
  await janela.getByText("Retos", { exact: true }).click();
  await janela.getByText("Caramelo", { exact: true }).click();
  await janela.getByText("Prata", { exact: true }).click();
  await janela.getByRole("button", { name: "Salvar visual" }).click();
  await expect(janela).toHaveCount(0);
  await abrir.click();
  for (const name of ["Cachos", "Retos", "Caramelo", "Prata"])
    await expect(janela.getByRole("radio", { name })).toBeChecked();
});

test("a perda de acesso fecha a edição e não recupera a janela ao voltar", async ({ page }) => {
  await page.getByRole("button", { name: /Caminhar: editar$/ }).click();
  const janela = page.getByRole("dialog", { name: "Editar hábito" });
  await expect(janela.getByLabel("Nome do hábito")).toHaveValue("Caminhar");
  await page.evaluate(() => {
    window.memoria.negarRotina = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("Este acesso não permite ver os hábitos.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Personagem", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Novo hábito", exact: true })).toBeDisabled();
  await expect(page.locator(".habitos-tabela, .habito-amigo, .habito-postal")).toHaveCount(0);
  await expect(janela).toHaveCount(0);
  await page.evaluate(() => {
    window.memoria.negarRotina = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByRole("row", { name: /Caminhar/ })).toBeVisible();
  await expect(janela).toHaveCount(0);
});

test("o foco na grade e no postal fica ao alcance acima da barra inferior", async ({ page }) => {
  await page.keyboard.press("Tab");
  for (const width of [320, 390, 1000]) {
    await page.setViewportSize({ width, height: 620 });
    const botoes = page.locator(".habitos-tabela button, .habito-postal");
    for (const botao of await botoes.all()) {
      if (!(await botao.isEnabled())) continue;
      const livre = await botao.evaluate(async (elemento) => {
        (elemento as HTMLElement).focus();
        await new Promise<void>((r) =>
          requestAnimationFrame(() => requestAnimationFrame(() => r())),
        );
        const { x, y, width, height } = elemento.getBoundingClientRect();
        return (
          document.activeElement === elemento &&
          elemento.contains(document.elementFromPoint(x + width / 2, y + height / 2))
        );
      });
      expect(livre, `foco visível em ${width} px`).toBe(true);
    }
  }
});

for (const tema of ["claro", "grafite"]) {
  test(`personagem, postais e histórico passam na auditoria em ${tema}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-mc-theme", t);
      document.documentElement.setAttribute("data-mc-reduzir-movimento", "");
    }, tema);
    for (const name of [/^Personagem$/, /Meus postais/, /ver histórico anual/, /Rever a semana/]) {
      await page.getByRole("button", { name }).press("Enter");
      const janela = page.getByRole("dialog");
      await expect(janela).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      expect.soft(await auditarPagina(page, "dialog[open]"), String(name)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(janela).toHaveCount(0);
    }
  });
}
