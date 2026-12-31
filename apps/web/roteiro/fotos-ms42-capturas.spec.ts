// capturas: mc30-01ms42 --project=next
// A pergunta antes de remover a foto do perfil, com uma imagem desenhada na hora.
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

// O serviço comum das capturas tem a data parada, e a sessão aberta nele já nasce vencida para o
// navegador. Este sobe a mesma compilação com o relógio de verdade e o armazenamento de ensaio.
let servico: Awaited<ReturnType<typeof subirComCofre>> | undefined;
test.beforeAll(async () => {
  process.env.ARQUIVOS_SIMULADOS = "1";
  servico = await subirComCofre("start", crypto.randomUUID());
});
test.afterAll(async () => {
  await servico?.parar();
});
test.use({
  baseURL: async ({ browserName: _ }, usar) => {
    await usar(servico?.origem);
  },
});

test("a pergunta de remover a foto", async ({ page, app, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await page.setViewportSize({ width: 1440, height: 900 });
  await app.abrir();
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const janela = page.getByRole("dialog", { name: "Editar perfil" });
  await janela.getByRole("button", { name: "Alterar foto" }).click();
  // Duas faixas e um círculo: dá para ver que há foto sem usar imagem de ninguém.
  const desenho = await page.evaluate(() => {
    const tela = document.createElement("canvas");
    tela.width = tela.height = 800;
    const c = tela.getContext("2d");
    if (!c) throw new Error("A imagem de ensaio precisa de um canvas 2D.");
    c.fillStyle = "#2f5d8c";
    c.fillRect(0, 0, 800, 800);
    c.fillStyle = "#3d6b59";
    c.fillRect(0, 520, 800, 280);
    c.fillStyle = "#f7e3a1";
    c.beginPath();
    c.arc(500, 300, 110, 0, Math.PI * 2);
    c.fill();
    return tela.toDataURL("image/png").split(",")[1] ?? "";
  });
  await janela.getByLabel("Escolher uma imagem JPEG ou PNG").setInputFiles({
    name: "ensaio.png",
    mimeType: "image/png",
    buffer: Buffer.from(desenho, "base64"),
  });
  await janela.getByRole("button", { name: "Usar esta foto" }).click();
  await expect(janela.locator(".conta-avatar img")).toHaveAttribute("src", /^data:image\//);
  await janela.getByRole("button", { name: "Remover foto" }).click();
  await expect(janela.getByRole("heading", { name: "Remover a foto?" })).toBeVisible();

  // Só a pergunta aparece: o formulário e o rodapé ficam escondidos até a resposta.
  await expect(janela.getByRole("button", { name: "Salvar alterações" })).toBeHidden();

  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    for (const largura of [1440, 390] as const) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      await page.evaluate((modo) => {
        document.documentElement.setAttribute("data-mc-theme", modo);
      }, tema);
      await capturarParaAprovacao(
        page,
        {
          ticket: "MS-42",
          titulo: "Remover a foto",
          tela: "perfil",
          estado: "confirmar",
          tema,
          largura,
        },
        { style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
    }
  }
});
