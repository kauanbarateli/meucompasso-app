// capturas: mc30-01ms55macd --project=next
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { type Browser, expect, type Page, test, webkit } from "@playwright/test";
import { criarConta, entrar } from "./casca.ts";
import {
  abrirServico,
  botao,
  botoes,
  destinos,
  percurso,
  primeiroAcesso,
  registrar,
} from "./imagens-privadas.ts";
import { interromper, pedidosDeLivro, provas, selecionar, simular } from "./ponte-imagens.ts";
import {
  aceitarVersao3,
  buscarCapa,
  catalogoSimulado,
  contaAnterior,
  livroSemBusca,
} from "./privacidade-imagens.ts";

test.skip(process.env.CAPTURAS !== "1", "Só no ensaio isolado do pacote.");
test.use({ launchOptions: { args: [] } });
let navegador: Browser;
let servico: Awaited<ReturnType<typeof abrirServico>> | undefined;
const origem = "http://127.0.0.1:4199";
test.beforeAll(async () => {
  test.setTimeout(180000);
  execFileSync(
    "pnpm",
    ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.roteiro.config.ts"],
    { cwd: fileURLToPath(new URL("../../../", import.meta.url)), stdio: "inherit" },
  );
  navegador = await webkit.launch({ args: [] });
});
test.afterAll(async () => {
  await servico?.parar();
  await navegador?.close();
});
async function pacote(rodar: (page: Page) => Promise<void>) {
  test.setTimeout(120000);
  const page = await navegador.newPage({
    baseURL: origem,
    locale: "pt-BR",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(12000);
  try {
    await page.route("**/*", (rota) => {
      const url = new URL(rota.request().url());
      if (url.origin !== origem) return rota.abort();
      const nome = rota.request().isNavigationRequest() ? "index.html" : url.pathname.slice(1);
      const path = fileURLToPath(new URL(`../../../dist/roteiro-mac/${nome}`, import.meta.url));
      return rota.fulfill({ path });
    });
    await rodar(page);
  } catch (erro) {
    await registrar(page, `mac-falha-${test.info().title.replace(/[^A-Za-z0-9]/g, "_")}`);
    throw erro;
  } finally {
    await page.close();
  }
}

for (const destino of destinos) {
  test(`pacote · ${destino}: recorte, troca interrompida e remoção`, async () => {
    await pacote(async (page) => {
      await simular(page);
      await percurso(
        page,
        destino,
        true,
        async (janela, fonte, troca) => {
          await selecionar(page, fonte);
          const nome =
            destino === "painel"
              ? troca
                ? "Escolher outra foto"
                : fonte === "grande"
                  ? "Foto própria"
                  : "Escolher imagem"
              : "Escolher imagem JPEG ou PNG";
          await botao(janela, nome).click();
        },
        () => interromper(page),
      );
      const resultado = await provas(page);
      const finalidade = { perfil: "foto_perfil", painel: "capa_painel", projeto: "capa_projeto" }[
        destino
      ];
      expect(resultado.recortes).toEqual([finalidade, finalidade]);
      expect(resultado.retomadas).toBe(1);
      expect(resultado.falhas).toEqual(["grande", "formato"]);
      expect(new Set(resultado.leituras).size).toBe(2);
    });
  });
}
for (const ligado of [true, false]) {
  test(`pacote · botões e primeiro acesso com armazenamento ${ligado ? "ligado" : "desligado"}`, async () => {
    await pacote(async (page) => {
      await simular(page, ligado);
      await botoes(page, true, ligado);
      await page.goto("/primeiro-acesso?configuracao=nova");
      await primeiroAcesso(page, true, ligado);
    });
  });
}

async function comSite(rodar: (page: Page) => Promise<void>) {
  servico ??= await abrirServico(true);
  const page = await navegador.newPage({
    baseURL: servico.origem,
    locale: "pt-BR",
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  try {
    await rodar(page);
  } finally {
    await page.close();
  }
}
test("pacote · aceita a versão 3 no navegador e recupera a tarefa em edição", async () => {
  await pacote(async (mac) => {
    await comSite(async (site) => {
      const conta = await contaAnterior(site);
      await mac.goto("/?acesso=conectado");
      await botao(mac, "Adicionar tarefa").first().click();
      const campo = mac.getByLabel("O que você precisa fazer?");
      await campo.fill("Separar as fotografias");
      await mac.evaluate(() =>
        (
          window as unknown as { ponteSimulada: { pedirAceite(): void } }
        ).ponteSimulada.pedirAceite(),
      );
      await botao(mac, "Salvar tarefa").click();
      await aceitarVersao3(site, conta, mac);
      await expect(campo).toHaveValue("Separar as fotografias");
      await botao(mac, "Salvar tarefa").click();
      await expect(mac.getByText("Tarefa salva")).toBeVisible();
    });
  });
});

for (const ligada of [false, true])
  test(`pacote · cria e edita livro com busca ${ligada ? "ligada" : "desligada"}`, async () => {
    await pacote(async (mac) => {
      await comSite(async (site) => {
        const conta = await criarConta();
        await entrar(site, conta);
        await mac.addInitScript(() =>
          Object.defineProperty(globalThis, "__capaRealNoMac", { value: true }),
        );
        await mac.goto("/");
        const catalogo = ligada ? catalogoSimulado() : undefined;
        const envios = await pedidosDeLivro(mac, site, conta.titular, catalogo);
        if (catalogo) await buscarCapa(mac, true, envios, catalogo);
        else await livroSemBusca(mac, envios, true);
      });
    });
  });

test("pacote · verifica a entrada de Ajustes sem armazenamento", async () => {
  await pacote(async (page) => {
    await simular(page, false);
    await page.getByRole("link", { name: /Minha conta/ }).click();
    await expect(page.getByRole("heading", { name: "Imagem do Painel" })).toBeVisible();
    const controle = botao(page, "Escolher imagem do Painel");
    await page.getByRole("heading", { name: "Imagem do Painel" }).scrollIntoViewIfNeeded();
    await registrar(page, "mac-ajustes-depois", true);
    await expect(controle).toHaveCount(0);
  });
});
