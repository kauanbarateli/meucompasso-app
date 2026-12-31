// capturas: mc30-01ms55sited --project=next
import { expect, test } from "@playwright/test";
import { criarConta, entrar } from "./casca.ts";
import {
  abrirServico,
  botao,
  botoes,
  destinos,
  paisagens,
  percurso,
  primeiroAcesso,
  registrar,
} from "./imagens-privadas.ts";
import {
  aceitarVersao3,
  buscarCapa,
  catalogoSimulado,
  contaAnterior,
  type Envio,
  livroSemBusca,
} from "./privacidade-imagens.ts";

let com: Awaited<ReturnType<typeof abrirServico>> | undefined;
let sem: typeof com;
test.skip(process.env.CAPTURAS !== "1", "Somente na rodada de capturas.");
test.beforeEach(async ({ browserName: _ }, info) => {
  test.skip(info.project.name !== "next", "Este roteiro usa o site compilado.");
  test.setTimeout(150_000);
});
test.afterAll(async () => {
  await com?.parar();
  await sem?.parar();
});
test.use({
  baseURL: async ({ browserName: _ }, usar) => {
    com ??= await abrirServico(true);
    await usar(com.origem);
  },
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});

for (const destino of destinos) {
  test(`site · ${destino}: recorta, troca após a conexão cair e remove`, async ({ page }) => {
    await entrar(page, await criarConta());
    const imagens = await paisagens(page);
    let queda = 0;
    const pedidos: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/v1/arquivos/pedir")) pedidos.push(r.postDataJSON().purpose);
    });
    await percurso(
      page,
      destino,
      false,
      async (janela, fonte) => {
        const arquivo =
          fonte === "formato"
            ? { name: "teste.txt", mimeType: "text/plain", buffer: Buffer.from("texto") }
            : {
                name: "amostra.png",
                mimeType: "image/png",
                buffer:
                  fonte === "grande"
                    ? Buffer.alloc(10_000_001)
                    : Buffer.from(imagens[fonte].split(",")[1] ?? "", "base64"),
              };
        await janela.locator('input[type="file"]').setInputFiles(arquivo);
      },
      async () => {
        await page.route("**/*", (rota) => {
          if (rota.request().method() === "PUT" && !queda) {
            queda++;
            return rota.abort("internetdisconnected");
          }
          return rota.continue();
        });
      },
    );
    expect(queda).toBe(1);
    const finalidade = { perfil: "foto_perfil", painel: "capa_painel", projeto: "capa_projeto" }[
      destino
    ];
    expect(pedidos).toEqual([finalidade, finalidade]);
  });
}

for (const ligado of [false, true]) {
  test(`site · botões e primeiro acesso com armazenamento ${ligado ? "ligado" : "desligado"}`, async ({
    browser,
    baseURL,
  }) => {
    if (!ligado) sem ??= await abrirServico(false);
    const origem = ligado ? baseURL : sem?.origem;
    if (!origem) throw new Error("Falta o serviço local.");
    for (const inicio of [false, true]) {
      const page = await browser.newPage({
        baseURL: origem,
        locale: "pt-BR",
        reducedMotion: "reduce",
        viewport: { width: 1440, height: 900 },
      });
      try {
        await entrar(page, await criarConta(undefined, { comConfiguracao: inicio }));
        if (inicio) {
          await page.goto("/primeiro-acesso");
          await primeiroAcesso(page, false, ligado);
        } else await botoes(page, false, ligado);
      } finally {
        await page.close();
      }
    }
  });
}

test("site · depois da política 2 lê só a 3 e volta ao perfil", async ({ page }) => {
  await aceitarVersao3(page, await contaAnterior(page));
});

for (const ligada of [false, true])
  test(`site · cria e edita livro com busca ${ligada ? "ligada" : "desligada"}`, async ({
    page,
  }) => {
    await entrar(page, await criarConta());
    const envios: Envio[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/api/v1/comandos")) {
        const op: Envio = r.postDataJSON();
        if (["criarLivro", "alterarObra"].includes(op.command)) envios.push(op);
      }
    });
    if (ligada) await buscarCapa(page, false, envios, catalogoSimulado());
    else await livroSemBusca(page, envios, false);
  });

test("site · verifica a entrada de Ajustes sem armazenamento", async ({ browser, baseURL }) => {
  if (!baseURL) throw new Error("Falta o serviço.");
  sem ??= await abrirServico(false);
  const page = await browser.newPage({
    baseURL: sem.origem,
    locale: "pt-BR",
    viewport: { width: 1440, height: 900 },
  });
  try {
    await entrar(page, await criarConta());
    await page.getByRole("link", { name: /Minha conta/ }).click();
    await expect(page.getByRole("heading", { name: "Imagem do Painel" })).toBeVisible();
    const controle = botao(page, "Escolher imagem do Painel");
    await page.getByRole("heading", { name: "Imagem do Painel" }).scrollIntoViewIfNeeded();
    await registrar(page, "site-ajustes-depois", true);
    await expect(controle).toHaveCount(0);
  } finally {
    await page.close();
  }
});
