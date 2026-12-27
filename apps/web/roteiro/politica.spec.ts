/**
 * Os cabeçalhos que o serviço manda de verdade, página por página, e o que o navegador faz com
 * eles. Entra na lista de fornecedores como segunda camada: inclusive o que for montado em
 * execução.
 */
import { readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import type { Page, Response } from "@playwright/test";
import { FORNECEDORES, foraDaLista } from "../servidor/fornecedores.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

/** Um endereço de cada página que existe na pasta, para a página nova entrar sozinha. */
const PAGINAS = readdirSync(fileURLToPath(new URL("../app", import.meta.url)), {
  recursive: true,
  encoding: "utf8",
})
  .filter((arquivo) => /(^|\/)page\.tsx$/.test(arquivo))
  .map((arquivo) => `/${arquivo.replace(/\/?page\.tsx$/, "")}`)
  .map((caminho) => caminho.replace("[versao]", "1").replace("[...destino]", "tarefas"));

/** O armazenamento de desenvolvimento, que só existe em casa. */
const DE_CASA = ["http://127.0.0.1:*"];

function conferir(resposta: Pick<Response, "headers"> | null, caminho: string) {
  const cabecalhos = resposta?.headers() ?? {};
  const politica = cabecalhos["content-security-policy"] ?? "";

  expect(politica, caminho).toContain("frame-ancestors 'none'");
  expect(politica, caminho).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(foraDaLista(politica, FORNECEDORES, DE_CASA), caminho).toEqual([]);
  expect(cabecalhos["content-security-policy-report-only"], caminho).toBeUndefined();
  expect(cabecalhos["x-content-type-options"], caminho).toBe("nosniff");
  expect(cabecalhos["referrer-policy"], caminho).toBe("same-origin");
  expect(cabecalhos["permissions-policy"], caminho).toContain("camera=()");
}

/** O que a política barrar, contado pela própria página, igual nos dois motores. */
async function vigiarBarrados(page: Page) {
  const barrados: string[] = [];
  await page.exposeFunction("anotarBarrado", (regra: string) => barrados.push(regra));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (evento) => {
      const alvo = `${evento.violatedDirective} ${evento.blockedURI}`;
      (window as unknown as { anotarBarrado: (texto: string) => void }).anotarBarrado(alvo);
    });
  });
  return barrados;
}

const coberta = (page: Page) => page.locator("[data-com-conta][data-sessao-por-conferir]");

/** O que o navegador viu, para a linha de diagnóstico. */
function acompanhar(page: Page) {
  const visto: string[] = [];
  page.on("request", (r) => visto.push(`request ${r.url()}`));
  page.on("response", (r) => visto.push(`response ${r.status()} ${r.url()}`));
  page.on("requestfailed", (r) => visto.push(`requestfailed ${r.url()} ${r.failure()?.errorText}`));
  page.on("console", (m) => visto.push(`console ${m.type()} ${m.text().slice(0, 200)}`));
  page.on("frameattached", () => visto.push("frameattached"));
  page.on("framenavigated", (quadro) => visto.push(`framenavigated ${quadro.url()}`));
  return visto;
}

/** O site de outra pessoa, num servidor de verdade e em outra porta, com a página numa moldura. */
async function outroSite(alvo: string) {
  const servidor = createServer((_pedido, resposta) => {
    resposta.setHeader("content-type", "text/html; charset=utf-8");
    resposta.end(`<!doctype html><title>outro</title><iframe src="${alvo}"></iframe>`);
  });
  await new Promise<void>((pronto) => servidor.listen(0, "127.0.0.1", pronto));
  const { port } = servidor.address() as AddressInfo;
  return {
    endereco: `http://127.0.0.1:${port}/`,
    fechar: () => {
      servidor.closeAllConnections();
      servidor.close();
    },
  };
}

test.skip(({ casca }) => casca !== "next", "Só o serviço manda cabeçalho.");

test("toda página sai com os cabeçalhos, e nada dela é barrado", async ({ page }) => {
  const barrados = await vigiarBarrados(page);
  const visitar = async (caminho: string) => {
    conferir(await page.goto(caminho), caminho);
    await page.waitForLoadState("networkidle");
  };

  // Sem sessão, todas; com sessão, as da conta.
  for (const caminho of [...PAGINAS, "/nao-existe", "/privacidade/99"]) await visitar(caminho);
  await entrar(page, await criarConta());
  for (const caminho of [...PAGINAS, ...Object.values(ENDERECOS)]) {
    await visitar(caminho);
    await expect(coberta(page), caminho).toHaveCount(0);
  }

  expect(barrados).toEqual([]);
});

test("a página descobre pelo trecho embutido, sem esperar os arquivos de script", async ({
  page,
}) => {
  await entrar(page, await criarConta());
  const barrados = await vigiarBarrados(page);
  await page.route("**/_next/static/**/*.js", (rota) => rota.abort());

  for (const caminho of [ENDERECOS.painel, ENDERECOS.tarefas, "/primeiro-acesso"]) {
    await page.goto(caminho);
    await expect(page.locator("[data-com-conta]"), caminho).toBeAttached();
    await expect(coberta(page), caminho).toHaveCount(0);
  }
  expect(barrados).toEqual([]);
});

test("sem JavaScript a conta não aparece, e a frase de sempre sim", async ({
  page,
  browser,
  baseURL,
}) => {
  await entrar(page, await criarConta());
  const contexto = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
    ...(baseURL && { baseURL }),
  });
  const semJs = await contexto.newPage();

  await semJs.goto(ENDERECOS.painel);

  // Pelo elemento: a busca por texto não olha dentro de `noscript`.
  await expect(semJs.locator("noscript > p")).toHaveText(
    "O aplicativo precisa do JavaScript para abrir.",
  );
  await expect(semJs.locator("noscript > p")).toBeVisible();
  await expect(semJs.getByRole("heading", { name: "Tarefas de hoje" })).toBeHidden();
  await contexto.close();
});

test("um script embutido que não veio do serviço é barrado", async ({ page }) => {
  const barrados = await vigiarBarrados(page);
  // O que um texto de fora faria se chegasse à página como HTML.
  await page.route("**/entrar", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.text();
    await rota.fulfill({
      response: resposta,
      body: corpo.replace("</body>", "<script>window.invadido = true</script></body>"),
    });
  });

  await page.goto("/entrar");

  await expect.poll(() => barrados.join()).toContain("script-src");
  expect(await page.evaluate(() => "invadido" in window)).toBe(false);
});

test("a página não abre dentro da de outro site", async ({ page, baseURL }, info) => {
  const alvo = `${baseURL}/entrar`;
  const site = await outroSite(alvo);
  const visto = acompanhar(page);
  const dentro = page.frameLocator("iframe").getByRole("button", { name: "Entrar" });
  try {
    // Contraprova: a mesma montagem, sem `frame-ancestors` no cabeçalho, mostra o conteúdo.
    await page.route(alvo, async (rota) => {
      const resposta = await rota.fetch();
      const cabecalhos = resposta.headers();
      const politica = cabecalhos["content-security-policy"] ?? "";
      await rota.fulfill({
        response: resposta,
        headers: {
          ...cabecalhos,
          "content-security-policy": politica.replace("frame-ancestors 'none'", ""),
        },
      });
    });
    await page.goto(site.endereco, { waitUntil: "load" });
    await expect(dentro).toBeVisible();

    // Com o cabeçalho como o serviço o manda. O `load` da página de fora espera a moldura.
    await page.unroute(alvo);
    visto.push("--- com o cabeçalho");
    await page.goto(site.endereco, { waitUntil: "load" });
    expect(visto.slice(visto.indexOf("--- com o cabeçalho"))).toContain(`request ${alvo}`);
    await expect(dentro).toHaveCount(0);
  } finally {
    console.log(JSON.stringify({ moldura: info.project.name, visto }));
    site.fechar();
  }
});

// Temporário: por que a montagem anterior, com a página de fora inventada, caía no Chromium.
test("diagnóstico: a montagem antiga de outro site", async ({ page, baseURL }, info) => {
  const FORA = "http://localhost:47999/";
  const alvo = `${baseURL}/entrar`;
  const visto = acompanhar(page);
  await page.route(FORA, (rota) =>
    rota.fulfill({
      contentType: "text/html",
      body: `<!doctype html><iframe src="${alvo}"></iframe>`,
    }),
  );
  const fim = Promise.race(
    (["response", "requestfailed"] as const).map((evento) =>
      page
        .waitForEvent(evento as "response", { predicate: (r) => r.url() === alvo, timeout: 10_000 })
        .then(() => evento),
    ),
  ).catch(() => "nem resposta nem falha");

  await page.goto(FORA, { waitUntil: "domcontentloaded" });

  console.log(JSON.stringify({ antiga: info.project.name, fim: await fim, visto }));
});

test("o erro do serviço também sai com os cabeçalhos", async ({ request }) => {
  // Um estado de rota que o Next não consegue ler: o pedido mais barato que dá 500 de verdade.
  const resposta = await request.get("/", {
    headers: { rsc: "1", "next-router-state-tree": "%" },
  });

  expect(resposta.status()).toBe(500);
  conferir(resposta, "erro");
});

test("o número muda a cada pedido", async ({ page }) => {
  const numero = async () => {
    const resposta = await page.goto("/entrar");
    return /'nonce-([^']+)'/.exec(resposta?.headers()["content-security-policy"] ?? "")?.[1];
  };
  const primeiro = await numero();

  expect(primeiro).toBeTruthy();
  expect(await numero()).not.toBe(primeiro);
});
