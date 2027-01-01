// Sem armazenamento o envio é recusado: os botões de foto e de capa somem, e o que já existe fica.
import { fileURLToPath } from "node:url";
import type { Page, Route } from "@playwright/test";
import { criarConta, entrar, expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

const foto = fileURLToPath(new URL("../tests/fixtures/imagem-valida.png", import.meta.url));
const capa = fileURLToPath(new URL("../tests/fixtures/imagem-larga.png", import.meta.url));
const SINAL = "**/api/v1/consultas/capaDoPainel";
const SEM_TROCA_NESTE_APARELHO = "A troca de foto ainda não está disponível neste aparelho.";

const botao = (dono: Page | ReturnType<Page["getByRole"]>, name: string) =>
  dono.getByRole("button", { name, exact: true });

/**
 * O sinal que o serviço deu, lido na própria resposta que a tela recebeu. A leitura da página que
 * a navegação trocou chega sem corpo: vale a primeira que ainda dá para ler.
 */
async function sinalDoServico(page: Page) {
  let sinal: unknown;
  await page.waitForResponse(async (resposta) => {
    if (!resposta.url().endsWith("/api/v1/consultas/capaDoPainel")) return false;
    try {
      sinal = (await resposta.json()).data.photo_available;
      return true;
    } catch {
      return false;
    }
  });
  return sinal;
}

async function abrirPerfil(page: Page) {
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await botao(page, "Editar perfil e foto").click();
  return page.getByRole("dialog", { name: "Editar perfil" });
}

async function criarProjeto(page: Page) {
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  await botao(page, "Novo projeto").click();
  const criacao = page.getByRole("dialog", { name: "Novo projeto" });
  await criacao.getByLabel("Nome do projeto").fill("Projeto sintético");
  await criacao.getByRole("button", { name: "Salvar" }).click();
  await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
}

test.describe("com o serviço de verdade", () => {
  test.skip(({ casca }) => casca !== "next", "A prova liga e desliga o armazenamento do serviço.");

  // O servidor comum do roteiro sobe com o armazenamento de ensaio; este sobe sem nenhum.
  // Sobe dentro do caso, e não num `beforeAll`: o `skip` por casca não segura o `beforeAll`, e o
  // pacote do Mac não tem a compilação do site.
  let semArmazenamento: Awaited<ReturnType<typeof subirComCofre>> | undefined;
  async function origemSemArmazenamento() {
    const antes = process.env.ARQUIVOS_SIMULADOS;
    process.env.ARQUIVOS_SIMULADOS = "";
    try {
      semArmazenamento ??= await subirComCofre("start", crypto.randomUUID());
    } finally {
      process.env.ARQUIVOS_SIMULADOS = antes ?? "";
    }
    return semArmazenamento.origem;
  }
  test.afterAll(async () => {
    await semArmazenamento?.parar();
  });

  test("foto e capa: o envio some sem armazenamento e o que existe continua removível", async ({
    page,
    browser,
  }) => {
    test.setTimeout(180_000);
    const acesso = await criarConta();
    await entrar(page, acesso);

    const perfil = await abrirPerfil(page);
    await botao(perfil, "Alterar foto").click();
    await perfil.getByLabel("Escolher uma imagem JPEG ou PNG").setInputFiles(foto);
    await botao(perfil, "Usar esta foto").click();
    await expect(perfil.locator(".conta-avatar img")).toHaveAttribute("src", /^data:image\//);
    await botao(perfil, "Cancelar").click();
    await expect(botao(page, "Escolher imagem do Painel")).toBeEnabled();

    await criarProjeto(page);
    await botao(page, "Escolher capa").click();
    const recorte = page.getByRole("dialog", { name: "Capa do projeto" });
    await recorte.getByLabel("Escolher imagem JPEG ou PNG").setInputFiles(capa);
    await expect(recorte.getByRole("img", { name: "Prévia do recorte" })).toBeVisible();
    await botao(recorte, "Aplicar recorte").click();
    await expect(recorte).toBeHidden({ timeout: 30_000 });
    await expect(page.locator(".projetos-pasta-capa img")).toHaveAttribute("src", /^data:image\//);
    const { pathname, search } = new URL(page.url());

    const contexto = await browser.newContext({ baseURL: await origemSemArmazenamento() });
    try {
      const desligado = await contexto.newPage();
      await entrar(desligado, acesso);

      const noProjeto = sinalDoServico(desligado);
      await desligado.goto(`${pathname}${search}`);
      expect(await noProjeto).toBe(false);
      await expect(botao(desligado, "Remover capa")).toBeVisible();
      await expect(botao(desligado, "Editar projeto")).toBeVisible();
      await expect(botao(desligado, "Escolher capa")).toHaveCount(0);
      await botao(desligado, "Remover capa").click();
      await expect(botao(desligado, "Remover capa")).toHaveCount(0);

      const janela = await abrirPerfil(desligado);
      await expect(botao(janela, "Remover foto")).toBeVisible();
      await expect(botao(janela, "Alterar foto")).toHaveCount(0);
      await expect(janela.getByText(SEM_TROCA_NESTE_APARELHO)).toHaveCount(0);
      await botao(janela, "Remover foto").click();
      await expect(janela.getByRole("heading", { name: "Remover a foto?" })).toBeVisible();
      await botao(janela, "Remover foto").click();
      await expect(botao(janela, "Remover foto")).toHaveCount(0);
      // Sem botão de troca para receber o foco, ele vai para o campo do nome.
      await expect(janela.getByLabel("Nome de exibição")).toBeFocused();
      await botao(janela, "Cancelar").click();
      await expect(botao(desligado, "Escolher imagem do Painel")).toHaveCount(0);

      await desligado.reload();
      await desligado.goto(`${pathname}${search}`);
      await expect(botao(desligado, "Editar projeto")).toBeVisible();
      await expect(botao(desligado, "Remover capa")).toHaveCount(0);
    } finally {
      await contexto.close();
    }
  });

  test("a configuração inicial só oferece foto com armazenamento", async ({ page, browser }) => {
    test.setTimeout(180_000);
    await entrar(page, await criarConta("America/Sao_Paulo", { comConfiguracao: true }));
    await page.goto("/primeiro-acesso");
    await botao(page, "Vamos começar").click();
    const explicacao = "Escolha o nome que aparece na saudação.";
    const aviso = "A foto fica visível só na sua conta.";
    await expect(botao(page, "Adicionar foto")).toBeVisible();
    await expect(page.getByText("JPG ou PNG, até 10 MB.")).toBeVisible();
    await expect(page.getByText(aviso)).toBeVisible();
    await expect(page.getByText(explicacao, { exact: true })).toBeVisible();

    const contexto = await browser.newContext({ baseURL: await origemSemArmazenamento() });
    try {
      const desligado = await contexto.newPage();
      await entrar(desligado, await criarConta("America/Sao_Paulo", { comConfiguracao: true }));
      await desligado.goto("/primeiro-acesso");
      const sinal = sinalDoServico(desligado);
      await botao(desligado, "Vamos começar").click();
      expect(await sinal).toBe(false);
      await expect(desligado.getByLabel("Nome para a saudação")).toBeVisible();
      await expect(botao(desligado, "Continuar")).toBeVisible();
      await expect(botao(desligado, "Adicionar foto")).toHaveCount(0);
      await expect(desligado.getByText("JPG ou PNG, até 10 MB.")).toHaveCount(0);
      await expect(desligado.getByText(aviso)).toHaveCount(0);
      await expect(desligado.getByText(explicacao, { exact: true })).toBeVisible();
    } finally {
      await contexto.close();
    }
  });

  const DEFEITOS = {
    "a leitura falha": (rota: Route) => rota.abort(),
    "a resposta vem sem o sinal": async (rota: Route) => {
      const resposta = await rota.fetch();
      const corpo = await resposta.json();
      const { photo_available: _sinal, ...resto } = corpo.data;
      await rota.fulfill({ response: resposta, json: { ...corpo, data: resto } });
    },
  };

  for (const [nome, defeito] of Object.entries(DEFEITOS))
    test(`com armazenamento, mas ${nome}: não há botão, nem pelo que foi lido antes`, async ({
      page,
    }) => {
      await entrar(page, await criarConta());
      await criarProjeto(page);
      await expect(botao(page, "Escolher capa")).toBeVisible();
      let perfil = await abrirPerfil(page);
      await expect(botao(perfil, "Alterar foto")).toBeVisible();
      await botao(perfil, "Cancelar").click();

      let pedidos = 0;
      await page.route(SINAL, async (rota) => {
        pedidos += 1;
        await defeito(rota);
      });

      // A tela já tinha lido um "sim": a releitura que não confirma vale mais que ele.
      await page.getByRole("link", { name: "Projetos", exact: true }).click();
      await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
      await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
      await expect.poll(() => pedidos).toBeGreaterThan(0);
      await expect(botao(page, "Editar projeto")).toBeVisible();
      await expect(botao(page, "Escolher capa")).toHaveCount(0);
      perfil = await abrirPerfil(page);
      await expect(perfil.getByLabel("Nome de exibição")).toBeVisible();
      await expect(botao(perfil, "Alterar foto")).toHaveCount(0);

      // Sem nada lido antes, também não.
      const antes = pedidos;
      await page.reload();
      await botao(page, "Editar perfil e foto").click();
      await expect(perfil.getByLabel("Nome de exibição")).toBeVisible();
      await expect.poll(() => pedidos).toBeGreaterThan(antes);
      await page.waitForTimeout(500);
      await expect(botao(perfil, "Alterar foto")).toHaveCount(0);
      // Uma releitura ainda na interceptação não vira falha do caso quando a página fecha.
      await page.unrouteAll({ behavior: "ignoreErrors" });
    });
});

const PROJETO = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01";
const CAPA = "11111111-1111-4111-8111-111111111111";

/** A casca em memória roda no navegador e no pacote do Mac: o sinal muda, a tela é a mesma. */
test.describe("na casca do site e na do Mac, com o serviço em memória", () => {
  test.skip(({ casca }) => casca !== "memoria", "O serviço de verdade tem o grupo dele.");

  for (const [caso, sinal, envia] of [
    ["com armazenamento", null, true],
    ["sem armazenamento", "desligado", false],
    ["sem o sinal na resposta", "sem_sinal", false],
    ["com a leitura do sinal falhando", "falha", false],
  ] as const)
    test(`${caso}: ${envia ? "há" : "não há"} botão de foto nem de capa`, async ({ page, app }) => {
      await app.abrir();
      await page.evaluate(
        ({ id, capa, sinal }) => {
          const projeto = {
            id,
            version: 3,
            nome: "Projeto sintético",
            arquivado: false,
            capa_id: capa,
            capa_pendente_id: null,
            folhas: [],
            progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
            proxima: null,
          };
          const hoje = "2026-03-16";
          window.memoria.projetosDeProva = { hoje, projetos: [projeto], entregas: [] };
          window.memoria.projetoDeProva = {
            hoje,
            projeto: { ...projeto, inicio: hoje },
            tarefas: [],
            semProjeto: [],
          };
          if (sinal) window.memoria.armazenamentoDeProva = sinal;
        },
        { id: PROJETO, capa: CAPA, sinal },
      );
      const quantos = envia ? 1 : 0;

      await page.locator('nav a[href="/projetos"]').first().click();
      const pasta = page.getByRole("button", { name: /Pasta Projeto sintético/ });
      const opcoes = botao(page, "Menu do projeto Projeto sintético");
      const escolha = page.getByRole("menuitem", { name: "Escolher capa" });
      await opcoes.press("Enter");
      await expect(page.getByRole("menuitem", { name: "Abrir" })).toBeFocused();
      if (!envia) await page.waitForTimeout(500);
      await expect(escolha).toHaveCount(quantos);
      // O serviço em memória do navegador só injeta envio para o Painel.
      // O pacote tem a porta de projeto. No site, o envio é exercitado em pasta-de-projeto.
      if (envia && test.info().project.name.startsWith("mac-")) {
        await expect(escolha).toBeEnabled();
        await page.keyboard.press("ArrowDown");
        await expect(escolha).toBeFocused();
        await page.keyboard.press("Enter");
        const janela = page.getByRole("dialog", { name: "Capa do projeto" });
        await expect(janela).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(janela).toBeHidden();
      } else {
        if (envia) await expect(escolha).toBeDisabled();
        await page.keyboard.press("Escape");
      }
      await expect(opcoes).toBeFocused();
      await pasta.click({ button: "right" });
      await expect(page.getByRole("menuitem", { name: "Abrir" })).toBeVisible();
      await expect(escolha).toHaveCount(quantos);
      await page.keyboard.press("Escape");
      await expect(opcoes).toBeFocused();
      await pasta.click();
      await page.getByRole("button", { name: "Abrir projeto Projeto sintético" }).click();
      await expect(botao(page, "Remover capa")).toBeVisible();
      // A ausência só vale depois de a leitura do sinal ter tido tempo de voltar.
      await page.waitForTimeout(500);
      await expect(botao(page, "Escolher capa")).toHaveCount(quantos);

      const perfil = await abrirPerfil(page);
      await expect(perfil.getByLabel("Nome de exibição")).toBeVisible();
      await page.waitForTimeout(500);
      await expect(botao(perfil, "Alterar foto")).toHaveCount(quantos);
      if (!envia) await expect(perfil.getByText(SEM_TROCA_NESTE_APARELHO)).toHaveCount(0);
      await botao(perfil, "Cancelar").click();
      await expect(botao(page, "Escolher imagem do Painel")).toHaveCount(quantos);
    });
});
