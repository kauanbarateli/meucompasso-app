import type { Locator, Page, TestInfo } from "@playwright/test";
import { esperarAcoesRecuadas } from "./botoes-livres.ts";
import { expect, test } from "./casca.ts";

// Um pedido desviado ainda pode correr quando o caso acaba: espera antes de fechar a página.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "wait" });
});

async function medir(janela: Locator) {
  const formulario = janela.locator(":scope > form");
  await expect(janela).toBeVisible();
  return formulario.evaluate((elemento) => {
    const estilo = getComputedStyle(elemento);
    return {
      display: estilo.display,
      altura: Math.round(elemento.getBoundingClientRect().height),
      minimo: Number.parseFloat(estilo.minHeight),
    };
  });
}

type Medida = Awaited<ReturnType<typeof medir>>;

/** As janelas abertas num teste, medidas pelo nome. Em 320, cada uma tem de caber na tela. */
function medidor(page: Page, largura: number) {
  const amostras: Record<string, Medida> = {};
  const janela = (nome: string) => page.getByRole("dialog", { name: nome, exact: true });
  return {
    amostras,
    async registrar(nome: string, chave = nome) {
      const aberta = janela(nome);
      amostras[chave] = await medir(aberta);
      if (largura === 320) {
        const limites = await aberta.evaluate((elemento) => {
          const caixa = elemento.getBoundingClientRect();
          return {
            esquerda: caixa.left,
            direita: caixa.right,
            topo: caixa.top,
            base: caixa.bottom,
          };
        });
        expect(limites.esquerda, chave).toBeGreaterThanOrEqual(-1);
        expect(limites.direita, chave).toBeLessThanOrEqual(321);
        expect(limites.topo, chave).toBeGreaterThanOrEqual(-1);
        expect(limites.base, chave).toBeLessThanOrEqual(569);
        await esperarAcoesRecuadas(aberta);
      }
      return aberta;
    },
    async sair(aberta: Locator) {
      await page.keyboard.press("Escape");
      await expect(aberta).toBeHidden();
    },
    botao: (nome: string) => page.getByRole("button", { name: nome, exact: true }),
  };
}

async function conferirFormularios(info: TestInfo, amostras: Record<string, Medida>) {
  await info.attach("medidas", {
    body: JSON.stringify(amostras, null, 2),
    contentType: "application/json",
  });
  for (const [nome, { display, altura, minimo }] of Object.entries(amostras)) {
    if (nome === "Detalhes da tarefa") continue;
    expect(display, nome).toBe("flex");
    expect(altura, nome).toBeGreaterThan(0);
    expect(altura, nome).toBeGreaterThanOrEqual(minimo);
  }
}

// Dois casos por largura: tudo num só não cabia no prazo.
for (const largura of [320, 390, 1280]) {
  const tela = { width: largura, height: largura === 320 ? 568 : 900 };

  test(`diálogos de tarefas e da biblioteca mantêm a altura e o display em ${largura}px`, async ({
    page,
    app,
    casca,
  }, info) => {
    test.skip(casca !== "next", "A medida é a da casca web.");
    await page.setViewportSize(tela);
    await app.abrir();
    const { amostras, registrar, sair, botao } = medidor(page, largura);

    await app.tarefaDeOntem("Tarefa para a medida");
    await page.goto("/tarefas");
    await botao("Nova tarefa").click();
    await sair(await registrar("Nova tarefa"));
    await botao("Tarefa para a medida").click();
    await sair(await registrar("Detalhes da tarefa"));

    await page.goto("/biblioteca");
    await botao("Adicionar livro").first().click();
    const livro = await registrar("Adicionar livro");
    await livro.getByLabel("Título").fill("Livro para a medida");
    await livro.getByLabel("Página atual").fill("84");
    await livro.getByLabel("Total de páginas").fill("240");
    await livro.getByRole("button", { name: "Adicionar ao painel" }).click();
    await expect(livro).toBeHidden();
    await botao("Registrar leitura").click();
    await sair(await registrar("Registrar leitura"));
    await botao("Corrigir").click();
    await sair(await registrar("Corrigir registro"));
    await botao("Excluir").click();
    await sair(await registrar("Excluir registro"));

    expect(amostras["Detalhes da tarefa"]).toMatchObject({ display: "none", altura: 0 });
    expect(amostras["Adicionar livro"]).toMatchObject({
      display: "flex",
      minimo: largura <= 390 ? 0 : 513,
    });
    expect(amostras["Registrar leitura"]).toMatchObject({
      display: "flex",
      minimo: largura <= 390 ? 0 : 465,
    });
    expect(amostras["Corrigir registro"]).toMatchObject({ display: "flex", minimo: 0 });
    expect(amostras["Excluir registro"]).toMatchObject({ display: "flex", minimo: 0 });
    await conferirFormularios(info, amostras);
  });

  test(`diálogos do Drive mantêm a altura e o display em ${largura}px`, async ({
    page,
    app,
    casca,
  }, info) => {
    test.skip(casca !== "next", "O Drive usa a sessão da casca web.");
    await page.setViewportSize(tela);
    await app.abrir();
    const { amostras, registrar, sair, botao } = medidor(page, largura);

    await page.route("**/api/v1/consultas/drive", async (rota) => {
      const resposta = await rota.fetch();
      const corpo = await resposta.json();
      await rota.fulfill({
        response: resposta,
        json: {
          ...corpo,
          data: { ...corpo.data, uploads_available: true },
        },
      });
    });
    await page.goto("/drive");
    await botao("Nova pasta").click();
    const pasta = await registrar("Nova pasta");
    await pasta.getByRole("textbox", { name: "Nome" }).fill("Pasta para a medida");
    await pasta.getByRole("button", { name: "Criar pasta" }).click();
    await expect(pasta).toBeHidden();
    for (const nome of ["Renomear", "Mover", "Excluir"]) {
      await page.getByLabel("Ações de Pasta para a medida").click({ timeout: 5_000 });
      // Prazo curto: se algo cobrir a opção, o relatório diz qual clique parou e o que a cobre.
      await botao(nome).click({ timeout: 5_000 });
      const aberta = await registrar(nome, `Drive: ${nome}`);
      if (nome === "Excluir") {
        await aberta.getByRole("button", { name: "Excluir", exact: true }).click();
        await expect(aberta).toBeHidden();
      } else await sair(aberta);
    }
    await page.getByRole("link", { name: "Lixeira", exact: true }).click();
    await botao("Esvaziar lixeira").click();
    await sair(await registrar("Esvaziar lixeira"));

    await page.getByRole("link", { name: "Voltar ao Drive", exact: true }).click();
    const destino = new URL("/envio-sintetico/documento.pdf", page.url()).href;
    await page.route(destino, (rota) => rota.fulfill({ status: 204 }));
    await page.route("**/api/v1/arquivos/pedir", (rota) =>
      rota.fulfill({
        json: {
          data: {
            id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12",
            version_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a13",
            upload_url: destino,
          },
        },
      }),
    );
    await page.route(
      "**/api/v1/comandos",
      (rota) =>
        rota.fulfill({
          json: {
            receipt: { result: "rejected", code: "nome_repetido", message: "Nome repetido." },
          },
        }),
      { times: 1 },
    );
    await page.locator('input[aria-label="Adicionar arquivo"]').setInputFiles({
      name: "Documento.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
    });
    await botao("Escolher outro nome").click();
    await sair(await registrar("Escolher outro nome"));

    await conferirFormularios(info, amostras);
  });
}
