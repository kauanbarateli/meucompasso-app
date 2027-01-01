import { prepararBancoDoRoteiro } from "@app/testes/banco-local";
import { expect, type Page } from "@playwright/test";
import { ENDERECOS_DAS_SECOES } from "../telas/enderecos.ts";
import { type Acesso, criarConta } from "./casca.ts";
import { botao, dialogo, paisagens, registrar } from "./imagens-privadas.ts";

export async function contaAnterior(site: Page) {
  const acesso = await criarConta(undefined, { semAceite: true });
  await prepararBancoDoRoteiro(
    process.env.BANCO_SERVICO_URL ?? "",
    "INSERT INTO policy_acceptances (owner_id, document, text_version) VALUES ($1, 'privacidade', 2), ($1, 'termos', 1)",
    [acesso.titular],
  );
  await site.goto("/entrar?volta=perfil");
  await site.getByLabel("E-mail").fill(acesso.email);
  await site.getByLabel("Senha").fill(acesso.senha);
  await botao(site, "Entrar").click();
  await expect(site).toHaveURL(/\/aceite/);
  await expect(site.getByRole("link", { name: /Política de privacidade, versão 3/ })).toBeVisible();
  await expect(site.getByRole("link", { name: /Termos de uso, versão/ })).toHaveCount(0);
  await expect(site.locator('input[name="privacidade"]')).toHaveValue("3");
  return acesso;
}

export async function aceitarVersao3(site: Page, acesso: Acesso, mac?: Page) {
  const canal = mac ? "mac" : "site";
  const ler = () =>
    site.request.get("/api/v1/consultas/minhaConta", {
      headers: { "x-app-account": acesso.titular },
    });
  const recusado = await ler();
  expect(recusado.status()).toBe(403);
  expect((await recusado.json()).error.code).toBe("aceite_pendente");
  if (mac) {
    await expect(mac.getByRole("heading", { name: "Há um texto novo para aceitar" })).toBeVisible();
    await botao(mac, "Já aceitei").click();
    await expect(mac.getByLabel("O que você precisa fazer?")).toBeHidden();
    await registrar(mac, "mac-aceite-01-bloqueio", true);
    await botao(mac, "Abrir o aceite no navegador").click();
    await expect
      .poll(() =>
        mac.evaluate(
          () =>
            (window as unknown as { ponteSimulada: { pedidos: string[] } }).ponteSimulada.pedidos,
        ),
      )
      .toContain("abrirAceite");
  }
  await registrar(site, `${canal}-aceite-02-pendente`, true);
  const abrindo = site.context().waitForEvent("page");
  await site.getByRole("link", { name: /Política de privacidade, versão 3/ }).click();
  const texto = await abrindo;
  await expect(texto.getByText(/Versão 3, de /).first()).toBeVisible();
  await expect(texto.getByText(/Neon: armazenamento de arquivos/)).toBeVisible();
  await expect(texto.getByText(/Open Library \(Internet Archive/)).toBeVisible();
  await registrar(texto, `${canal}-aceite-03-texto`, true);
  await texto.close();
  await site.getByRole("checkbox", { name: "Li e aceito." }).check();
  await botao(site, "Aceitar e continuar").click();
  await expect(site).toHaveURL(ENDERECOS_DAS_SECOES.perfil);
  expect((await ler()).status()).toBe(200);
  if (mac) {
    // Só libera a ponte do ensaio depois de o próprio serviço liberar a conta.
    await mac.evaluate(() =>
      (window as unknown as { ponteSimulada: { aceitar(): void } }).ponteSimulada.aceitar(),
    );
    await botao(mac, "Já aceitei").click();
    await expect(mac.getByLabel("O que você precisa fazer?")).toHaveValue("Separar as fotografias");
    await expect(mac.getByRole("heading", { name: "Há um texto novo para aceitar" })).toBeHidden();
  }
  await registrar(mac ?? site, `${canal}-aceite-04-retorno`, true);
}

export type Envio = { command: string; changes: Record<string, unknown> };
export async function livroSemBusca(page: Page, envios: Envio[], mac: boolean) {
  await botao(page, "Abrir menu").click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await botao(page, "Adicionar livro").first().click();
  const novo = dialogo(page, "Adicionar livro");
  await novo.getByLabel("Título").fill("Mar aberto");
  await novo.getByLabel("Total de páginas").fill("200");
  await novo.getByLabel("Página atual").fill("25");
  await expect(botao(novo, "Buscar na internet")).toHaveCount(0);
  await registrar(page, `${mac ? "mac" : "site"}-livro-01-criar`);
  await botao(novo, "Adicionar ao painel").click();
  await expect(novo).toBeHidden();
  const editar = botao(page, "Editar Mar aberto");

  await editar.click();
  const edicao = dialogo(page, "Editar obra");
  await edicao.getByLabel("Título").fill("Mar e céu");
  await expect(botao(edicao, "Buscar na internet")).toHaveCount(0);
  await registrar(page, `${mac ? "mac" : "site"}-livro-02-editar`);
  await botao(edicao, "Salvar").click();
  await expect.poll(() => envios.map((e) => e.command)).toEqual(["criarLivro", "alterarObra"]);
  for (const envio of envios) {
    expect(envio.changes).toHaveProperty("title");
    expect(envio.changes).not.toHaveProperty("cover_id");
    expect(JSON.stringify(envio)).not.toContain("cover_id");
  }
  await expect(edicao).toBeHidden();
  await expect(botao(page, "Editar Mar e céu")).toBeVisible();
  await expect(botao(page, "Iniciar leitura")).toBeVisible();
  await registrar(page, `${mac ? "mac" : "site"}-livro-03-salvo`, true);
}

/** Responde no limite do serviço. O navegador nunca contata o catálogo de fora. */
export function catalogoSimulado() {
  const entradas: unknown[] = [];
  function procurar(entrada: unknown) {
    entradas.push(entrada);
    const cover_id = entradas.length === 1 ? 210 : 220;
    return {
      situacao: "ok",
      capas: [
        {
          title: "Mar aberto",
          author: null,
          year: null,
          cover_id,
          preview: `/api/v1/capas/${cover_id}`,
        },
      ],
    };
  }
  return { entradas, procurar };
}

export async function buscarCapa(
  page: Page,
  mac: boolean,
  envios: Envio[],
  catalogo: ReturnType<typeof catalogoSimulado>,
) {
  const nome = mac ? "mac" : "site";
  if (!mac) {
    await page.route("**/api/v1/consultas/resumoDaBiblioteca", async (rota) => {
      const resposta = await rota.fetch();
      const json = await resposta.json();
      json.data.busca_de_capas = true;
      await rota.fulfill({ response: resposta, json });
    });
    await page.route("**/api/v1/consultas/procurarCapas", async (rota) => {
      expect(rota.request().method()).toBe("POST");
      await rota.fulfill({ json: { data: catalogo.procurar(rota.request().postDataJSON()) } });
    });
  }
  const amostras = await paisagens(page);
  await page.route("**/api/v1/capas/*", (rota) => {
    const dados = rota.request().url().endsWith("/210") ? amostras.azul : amostras.verde;
    return rota.fulfill({
      contentType: "image/png",
      body: Buffer.from(dados.split(",")[1] ?? "", "base64"),
    });
  });
  await botao(page, "Abrir menu").click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await botao(page, "Adicionar livro").first().click();
  const livro = botao(page, "Mar aberto").locator(".biblioteca-impressao img");
  for (const novo of [true, false]) {
    if (!novo) await botao(page, "Editar Mar aberto").click();
    const janela = dialogo(page, novo ? "Adicionar livro" : "Editar obra");
    if (novo) await janela.getByLabel("Título").fill("Mar aberto");
    await botao(janela, "Buscar na internet").click();
    const escolher = janela.getByRole("button", { name: /Escolher capa/ }).first();
    await expect(escolher).toBeVisible();
    await registrar(page, `${nome}-busca-${novo ? "01-nova" : "03-edicao"}`);
    await escolher.click();
    await expect(janela.locator(".biblioteca-previa-capa img[data-pronta=true]")).toBeVisible();
    await botao(janela, novo ? "Adicionar ao painel" : "Salvar").click();
    await expect(janela).toBeHidden();
    await expect(livro).toHaveAttribute("src", novo ? "/api/v1/capas/210" : "/api/v1/capas/220");
    await expect(livro).toHaveAttribute("data-pronta", "true");
    await registrar(page, `${nome}-busca-${novo ? "02-salva" : "04-trocada"}`, true);
  }
  expect(catalogo.entradas).toEqual([{ title: "Mar aberto" }, { title: "Mar aberto" }]);
  expect(envios.map((op) => op.changes.cover_id)).toEqual([
    { next: 210 },
    { seen: 210, next: 220 },
  ]);
}
