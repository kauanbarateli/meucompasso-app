/** Provas de tela com o serviço local de ensaio. As imagens só existem nesta rodada. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { subirComCofre } from "./servico-com-cofre.ts";

export const destinos = ["perfil", "painel", "projeto"] as const;
export type Destino = (typeof destinos)[number];
export type Fonte = "azul" | "verde" | "grande" | "formato";
export type Selecionar = (janela: Locator, fonte: Fonte, troca: boolean) => Promise<void>;
export const botao = (raiz: Page | Locator, name: string) =>
  raiz.getByRole("button", { name, exact: true });
export const dialogo = (page: Page, name: string) =>
  page.getByRole("dialog", { name, exact: true });

/** O serviço comum das capturas usa data fixa. A sessão destes testes usa o relógio real. */
export async function abrirServico(ligado: boolean) {
  const antes = process.env.ARQUIVOS_SIMULADOS;
  process.env.ARQUIVOS_SIMULADOS = ligado ? "1" : "";
  try {
    return await subirComCofre("start", crypto.randomUUID());
  } finally {
    if (antes === undefined) delete process.env.ARQUIVOS_SIMULADOS;
    else process.env.ARQUIVOS_SIMULADOS = antes;
  }
}

export async function registrar(page: Page, nome: string, duas = false) {
  if (process.env.CAPTURAS !== "1") return;
  const pasta = new URL("../../../test-results/fidelidade/MS-55/", import.meta.url);
  const mac = nome.startsWith("mac-");
  const original = page.viewportSize();
  for (const escuro of duas ? [false, true] : [false]) {
    const width = escuro ? (mac ? 1024 : 390) : 1440;
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.emulateMedia({ colorScheme: escuro ? "dark" : "light", reducedMotion: "reduce" });
    const tema = escuro ? "grafite" : "claro";
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-mc-theme", t);
      return document.fonts.ready.then(() => true);
    }, tema);
    await page.screenshot({
      path: fileURLToPath(new URL(`${nome}-${tema}-${width}.png`, pasta)),
      animations: "disabled",
      style: "nextjs-portal { display:none; }",
    });
  }
  if (original) await page.setViewportSize(original);
}

/** Duas paisagens com cores diferentes para detectar a troca sem depender do endereço da foto. */
export async function paisagens(page: Page) {
  return page.evaluate(() => {
    function desenhar(verde: boolean) {
      const tela = document.createElement("canvas");
      tela.width = 1800;
      tela.height = 900;
      const c = tela.getContext("2d");
      if (!c) throw new Error("Falta o desenho de ensaio.");
      c.fillStyle = verde ? "#278264" : "#3655af";
      c.fillRect(0, 0, 1800, 900);
      c.fillStyle = verde ? "#f8cd83" : "#f4e8bb";
      c.beginPath();
      c.arc(verde ? 700 : 1100, 410, 110, 0, 2 * Math.PI);
      c.fill();
      c.fillStyle = verde ? "#124737" : "#172649";
      c.beginPath();
      c.moveTo(0, 480);
      c.quadraticCurveTo(950, 800, 1800, 380);
      c.lineTo(1800, 900);
      c.lineTo(0, 900);
      c.fill();
      return tela.toDataURL("image/png");
    }
    return { azul: desenhar(false), verde: desenhar(true) };
  });
}

export async function abrir(page: Page, destino: Destino, mac: boolean) {
  if (destino === "perfil") {
    await page.getByRole("link", { name: /Minha conta/ }).click();
    await botao(page, "Editar perfil e foto").click();
    return dialogo(page, "Editar perfil");
  }
  if (destino === "painel") {
    await botao(page, "Imagem do topo").click();
    return dialogo(page, "Imagem do topo");
  }
  await page.getByRole("link", { name: "Projetos", exact: true }).click();
  if (mac) {
    await page.getByRole("button", { name: /Pasta Projeto sintético/ }).click();
    await botao(page, "Abrir projeto Projeto sintético").click();
  } else {
    await botao(page, "Novo projeto").click();
    const novo = dialogo(page, "Novo projeto");
    await novo.getByLabel("Nome do projeto").fill("Projeto sintético");
    await botao(novo, "Salvar").click();
  }
  await expect(page.getByRole("heading", { name: "Projeto sintético" })).toBeVisible();
  return dialogo(page, "Capa do projeto");
}

export async function botoes(page: Page, mac: boolean, ligado: boolean) {
  const nome = mac ? "mac" : "site";
  const topo = await abrir(page, "painel", mac);
  await expect(botao(topo, "Gravura 1")).toBeVisible();
  await expect(botao(topo, "Foto própria")).toHaveCount(Number(ligado));
  await registrar(page, `${nome}-painel-00-${ligado ? "ligado" : "desligado"}`, true);
  await botao(topo, "Cancelar").click();
  const perfil = await abrir(page, "perfil", mac);
  await expect(perfil.getByLabel("Nome de exibição")).toBeVisible();
  await expect(botao(perfil, "Alterar foto")).toHaveCount(Number(ligado));
  await registrar(page, `${nome}-perfil-00-${ligado ? "ligado" : "desligado"}`, true);
  await botao(perfil, "Cancelar").click();
  await abrir(page, "projeto", mac);
  await expect(botao(page, "Renomear")).toBeVisible();
  await expect(botao(page, "Escolher capa")).toHaveCount(Number(ligado));
  await registrar(page, `${nome}-projeto-00-${ligado ? "ligado" : "desligado"}`, true);
}

export async function primeiroAcesso(page: Page, mac: boolean, ligado: boolean) {
  await botao(page, "Vamos começar").click();
  await expect(page.getByLabel("Nome para a saudação")).toBeVisible();
  await expect(botao(page, "Adicionar foto")).toHaveCount(Number(ligado));
  if (ligado) await expect(botao(page, "Adicionar foto")).toBeEnabled();
  await registrar(page, `${mac ? "mac" : "site"}-inicio-${ligado ? "ligado" : "desligado"}`, true);
}

export async function percurso(
  page: Page,
  destino: Destino,
  mac: boolean,
  escolher: Selecionar,
  interromper: () => Promise<void>,
) {
  const nome = `${(mac ? "mac-" : "site-") + destino}-`;
  const perfil = destino === "perfil";
  const topo = destino === "painel";
  const janela = await abrir(page, destino, mac);
  const img = perfil
    ? janela.locator(".conta-avatar img")
    : page.locator(topo ? ".painel-topo img" : ".projetos-pasta-capa img").first();
  const aplicar = botao(
    janela,
    topo ? "Aplicar" : perfil && !mac ? "Usar esta foto" : "Aplicar recorte",
  );
  async function recortar() {
    if (perfil && !mac) {
      await botao(janela, "Aproximar").click();
      await expect(janela.getByText("125%")).toBeVisible();
      await janela.getByLabel(/Prévia circular/).press("ArrowRight");
    } else if (topo) {
      const zoom = janela.getByRole("slider");
      // O site recusa endereço `blob:` nas imagens: a prévia precisa aparecer mesmo assim.
      const previa = janela.locator(".topo-previa img");
      await expect
        .poll(() => previa.evaluate((el) => el instanceof HTMLImageElement && el.naturalWidth > 0))
        .toBe(true);
      await zoom.press("ArrowRight");
      await expect(zoom).toHaveValue("1.05");
      await botao(janela, "Reposicionar foto com as setas").press("Shift+ArrowUp");
    } else {
      const zoom = janela.getByLabel("Ampliação");
      await zoom.press("ArrowRight");
      await expect(zoom).toHaveValue("1.01");
      await janela.getByLabel("Posição horizontal").press("ArrowLeft");
    }
  }
  async function editar() {
    if (perfil) await botao(janela, "Alterar foto").click();
    else if (!topo) await botao(page, "Escolher capa").click();
  }
  await editar();
  for (const falha of ["grande", "formato"] as const) {
    await escolher(janela, falha, false);
    await expect(
      janela.getByText(
        mac
          ? /Escolha um PDF, JPEG ou PNG dentro do limite/
          : /Escolha uma imagem JPEG ou PNG de até 10 MB/,
      ),
    ).toBeVisible();
    await registrar(page, nome + (falha === "grande" ? "01-grande" : "02-formato"));
  }
  await escolher(janela, "azul", false);
  await recortar();
  await registrar(page, `${nome}03-recorte`, true);
  await aplicar.click();
  if (!perfil) await expect(janela).toBeHidden({ timeout: 30000 });
  else await expect(botao(janela, "Remover foto")).toBeVisible({ timeout: 30000 });
  if (topo)
    await expect(page.locator(".painel-topo")).toHaveAttribute("data-imagem", "foto_propria");
  await expect(img).toHaveAttribute("src", /^(data:image|blob:)/);
  const carregada = () =>
    img.evaluate((el) => el instanceof HTMLImageElement && el.naturalWidth > 0);
  await expect.poll(carregada).toBe(true);
  const antes = await img.getAttribute("src");
  await registrar(page, `${nome}04-aplicada`, true);
  if (topo) await botao(page, "Imagem do topo").click();
  await editar();
  await escolher(janela, "verde", true);
  await recortar();
  await interromper();
  await aplicar.click();
  await expect(
    mac
      ? janela.getByText(/imagem espera|serviço voltar/).first()
      : janela.getByRole("alert").first(),
  ).toBeVisible({ timeout: 15000 });
  await registrar(page, `${nome}05-queda`);
  if (!mac) await aplicar.click();
  if (!perfil) await expect(janela).toBeHidden({ timeout: 30000 });
  else await expect(botao(janela, "Alterar foto")).toBeVisible({ timeout: 30000 });
  await expect(img).toHaveAttribute("src", /^(data:image|blob:)/);
  await expect.poll(async () => (await img.getAttribute("src")) !== antes).toBe(true);
  await expect.poll(carregada).toBe(true);
  await registrar(page, `${nome}06-trocada`, true);
  if (perfil) {
    await botao(janela, "Remover foto").click();
    await expect(botao(janela, "Voltar")).toBeFocused();
    await botao(janela, "Remover foto").click();
    await expect(botao(janela, "Alterar foto")).toBeFocused();
    await expect(img).toHaveCount(0);
  } else if (topo) {
    await botao(page, "Imagem do topo").click();
    await botao(janela, "Apagar foto").click();
    await botao(janela, "Confirmar exclusão").click();
    await expect(page.locator(".painel-topo")).toHaveAttribute("data-imagem", "gravura_1");
    await expect(janela).toBeHidden();
  } else {
    await botao(page, "Remover capa").click();
    await expect(botao(page, "Remover capa")).toHaveCount(0);
    await expect(img).toHaveCount(0);
  }
  await registrar(page, `${nome}07-removida`, true);
}
