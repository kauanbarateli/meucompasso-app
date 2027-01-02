import { expect, type Locator, type Page, test } from "@playwright/test";

const cenas = {
  farol: "Farol",
  dunas: "Dunas",
  aurora: "Aurora",
  trem: "Trem",
  garca: "Garça",
  baloes: "Balões",
  casario: "Casario",
  baleia: "Baleia",
};
const botao = (alvo: Page | Locator, name: string) =>
  alvo.getByRole("button", { name, exact: true });
async function capturar(page: Page, nome: string, area?: Locator) {
  if (process.env.CAPTURAS !== "1") return;
  await page.evaluate(() => document.fonts.ready);
  await (area ?? page).screenshot({
    path: `../../test-results/fidelidade/MS-67/mac-${nome}.png`,
    scale: "css",
    animations: "disabled",
  });
}

test("a janela da imagem deixa espaço sob Cancelar e só destaca a escolha do arquivo", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await botao(page, "Escolher imagem do Painel").click();
  const janela = page.getByRole("dialog", { name: "Imagem do Painel" });
  const cancelar = botao(janela, "Cancelar");
  const escolher = botao(janela, "Escolher imagem JPEG ou PNG");
  await expect(escolher).toBeEnabled();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.mouse.move(0, 0);
    await capturar(page, `janela-${width}`);
    const medidas = await cancelar.evaluate((el) => {
      const base = el.closest("dialog")?.getBoundingClientRect().bottom ?? 0;
      return {
        folga: base - el.getBoundingClientRect().bottom,
        fundo: getComputedStyle(el).backgroundColor,
      };
    });
    console.log(`MEDIDAS ${JSON.stringify({ width, ...medidas })}`);
    expect(medidas.folga).toBeGreaterThanOrEqual(20);
    expect(medidas.fundo).toBe("rgba(0, 0, 0, 0)");
    await expect(escolher).not.toHaveCSS("background-color", medidas.fundo);
  }
  await cancelar.click();
  await expect(janela).toBeHidden();
});

// A ponte em memória não grava projetos nem cenas. Só os recibos e leituras são simulados.
async function semEnvio(page: Page) {
  await page.goto("/ajustes/aparencia");
  await page.evaluate(() => {
    window.memoria.armazenamentoDeProva = "desligado";
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage: (pedido: Record<string, unknown>) => Promise<unknown> };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const original = ponte.postMessage.bind(ponte);
    let scene: string | undefined;
    let topo = 1;
    let pasta = 0;
    const hoje = "2026-03-16";
    window.memoria.projetosDeProva = { hoje, projetos: [], entregas: [] };
    ponte.postMessage = async (pedido) => {
      if (pedido.type === "consultar" && pedido.name === "capaDoPainel") {
        return {
          contract: "ponte-mac/v1",
          ok: true,
          data: {
            id: "00000000-0000-4000-8000-000000000001",
            version: topo,
            cover: { image_id: null, focus_x: 5000, focus_y: 5000 },
            choice: "gravura_1",
            ...(scene && { scene }),
            photo_available: false,
          },
        };
      }
      if (pedido.type !== "enviar") return original(pedido);
      const op = pedido.operation as {
        command: string;
        operation_id: string;
        entity_id: string;
        changes: Record<string, { next: string }>;
      };
      let version: number;
      if (op.command === "escolherCapaDoPainel") {
        scene = op.changes.choice?.next;
        version = ++topo;
      } else if (op.command === "criarProjeto" || op.command === "editarProjeto") {
        version = ++pasta;
        const projeto = {
          id: op.entity_id,
          version,
          nome: "Estação",
          descricao: "",
          arquivado: false,
          capa_id: null,
          capa_pendente_id: null,
          cena: op.changes.cover_scene?.next,
          folhas: [],
          progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
          proxima: null,
        };
        window.memoria.projetosDeProva = { hoje, projetos: [projeto], entregas: [] };
        window.memoria.projetoDeProva = {
          hoje,
          projeto: { ...projeto, inicio: hoje },
          tarefas: [],
          semProjeto: [],
        };
      } else return original(pedido);
      return {
        contract: "ponte-mac/v1",
        ok: true,
        receipt: {
          operation_id: op.operation_id,
          entity_id: op.entity_id,
          result: "applied",
          version,
          code: null,
          message: null,
        },
      };
    };
  });
}

test("aplica as oito cenas do Painel no pacote sem armazenamento", async ({ page }) => {
  test.setTimeout(90000);
  await semEnvio(page);
  await page.locator('nav a[href="/"]').first().click();
  const janela = page.getByRole("dialog", { name: "Imagem do topo" });
  for (const [codigo, nome] of Object.entries(cenas)) {
    await botao(page, "Imagem do topo").click();
    await botao(janela, nome).click();
    if (codigo === "farol") {
      await expect(botao(janela, "Cancelar")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      const aplicar = botao(janela, "Aplicar");
      await expect(aplicar).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(aplicar).not.toHaveCSS(
        "background-color",
        await janela.evaluate((el) => getComputedStyle(el).backgroundColor),
      );
      await capturar(page, "painel-escolher");
    }
    await botao(janela, "Aplicar").click();
    await expect(page.locator(".painel-topo")).toHaveAttribute("data-imagem", codigo);
    await page.locator(".painel-topo .painel-foto").evaluate((el: HTMLImageElement) => el.decode());
    await capturar(page, `painel-${codigo}`, page.locator(".painel-topo"));
  }
  await botao(page, "Imagem do topo").click();
  await expect(botao(janela, "Foto própria")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.locator("#abrir-ajustes-aparencia").click();
  await expect(page.locator(".conta-previa-capa")).toBeVisible();
  await expect(botao(page, "Escolher imagem do Painel")).toHaveCount(0);
  await capturar(page, "sem-envio");
});

test("aplica as oito cenas ao criar e editar a pasta no pacote sem armazenamento", async ({
  page,
}) => {
  test.setTimeout(90000);
  await semEnvio(page);
  await page.locator('nav a[href="/projetos"]').first().click();
  await botao(page, "Novo projeto").click();
  const janela = page.getByRole("dialog", { name: /^(Novo|Editar) projeto$/ });
  await janela.getByLabel("Nome do projeto").fill("Estação");
  for (const [codigo, nome] of Object.entries(cenas)) {
    if (codigo !== "farol") await botao(page, "Editar projeto").click();
    await botao(janela, nome).click();
    if (codigo === "farol" || codigo === "dunas") await capturar(page, `projeto-${codigo}`);
    await botao(janela, "Salvar").click();
    const capa = page.locator(".projetos-pasta--resumo .projetos-pasta-capa");
    await expect(capa).toHaveAttribute("data-cena", codigo);
    await capa.locator("img").evaluate((el: HTMLImageElement) => el.decode());
    await capturar(page, `pasta-${codigo}`, page.locator(".projetos-pasta--resumo"));
    await expect(botao(page, "Escolher capa")).toHaveCount(0);
  }
});
