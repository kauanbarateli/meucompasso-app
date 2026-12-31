/** Texto novo a aceitar: quem entra para na tela dele, aceita ou sai. Só na casca web. */
import { prepararBancoDoRoteiro } from "@app/testes/banco-local";
import type { BrowserContext, Page } from "@playwright/test";
import { auditarPagina } from "../e2e/auditoria.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao, capturarVariantes } from "./capturas.ts";
import { type Acesso, acompanharPedidosDaApi, criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "O aceite é da casca web.");

async function entrarSemAceite(page: Page, { email, senha }: Acesso) {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/aceite$/);
}

const marcar = (page: Page) => page.getByRole("checkbox", { name: "Li e aceito." });
const aceitar = (page: Page) => page.getByRole("button", { name: "Aceitar e continuar" }).click();

test("para na tela do aceite, exige a marca e depois leva ao Painel", async ({ page }) => {
  const pessoa = await criarConta(undefined, { semAceite: true });
  await entrarSemAceite(page, pessoa);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toHaveCount(0);
  for (const endereco of [ENDERECOS.painel, "/primeiro-acesso"]) {
    await page.goto(endereco);
    await expect(page).toHaveURL(/\/aceite$/);
  }

  await aceitar(page);

  await expect(page).toHaveURL(/\/aceite\?erro=marque$/);
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Marque que leu e aceita para continuar.",
  );
  // O aceite e a saída são formulários. A cópia é um endereço próprio.
  await expect(page.getByRole("button")).toHaveText(["Aceitar e continuar", "Sair"]);
  await marcar(page).check();
  await aceitar(page);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("abre a cópia da conta antes de aceitar", async ({ page }) => {
  await page.route("**/api/v1/exportacao", (rota) =>
    rota.fulfill({
      json: { data: { status: "empty", expires_at: null, parts: [] } },
    }),
  );
  await entrarSemAceite(page, await criarConta(undefined, { semAceite: true }));
  await page.getByRole("link", { name: "Baixar meus dados" }).click();
  await expect(page.getByRole("button", { name: "Pedir uma cópia" })).toBeVisible();
  if (test.info().project.name === "next") {
    await capturarVariantes(page, {
      ticket: "LG-01",
      titulo: "Baixar meus dados",
      tela: "baixar-dados",
      estado: "aceite-pendente",
    });
  }

  await page.getByRole("link", { name: "Voltar ao aceite" }).click();
  await expect(page).toHaveURL(/\/aceite$/);
});

test("sair encerra a sessão", async ({ page }) => {
  await entrarSemAceite(page, await criarConta(undefined, { semAceite: true }));

  await page.getByRole("button", { name: "Sair" }).click();

  await expect(page).toHaveURL(ENDERECOS.painel);
  await page.goto("/aceite");
  await expect(page).toHaveURL(/\/entrar$/);
});

test("sair pelo formulário simples também apaga o envio pendente da aba", async ({ page }) => {
  await entrarSemAceite(page, await criarConta(undefined, { semAceite: true }));
  await page.evaluate(() => sessionStorage.setItem("tarefas.envio", '{"tarefa":"sintetica"}'));
  // Sem resposta ao pedido do código, a tela envia o formulário como sem JavaScript.
  await page.route("**/api/sair", (rota) =>
    rota.request().resourceType() === "fetch" ? rota.abort() : rota.continue(),
  );

  await page.getByRole("button", { name: "Sair" }).click();

  await expect(page).toHaveURL(ENDERECOS.painel);
  expect(await page.evaluate(() => sessionStorage.getItem("tarefas.envio"))).toBeNull();
});

test("falha na saída mantém a tela e oferece nova tentativa", async ({ page }) => {
  await entrarSemAceite(page, await criarConta(undefined, { semAceite: true }));
  await page.route(
    "**/api/sair",
    (rota) => rota.fulfill({ status: 503, body: "Não foi possível sair." }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/aceite$/);
  const alertasDaTela = page.getByRole("main").getByRole("alert");
  await expect(alertasDaTela).toHaveCount(1);
  await expect(alertasDaTela).toHaveText("Não foi possível sair. Tente de novo.");
  await expect(page.getByRole("button", { name: "Sair" })).toBeEnabled();
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(ENDERECOS.painel);
});

test("aceita sem JavaScript", async ({ browser, baseURL }) => {
  const contexto = await browser.newContext({
    javaScriptEnabled: false,
    ...(baseURL && { baseURL }),
  });
  const page = await contexto.newPage();
  const pessoa = await criarConta(undefined, { semAceite: true });
  // A entrada precisa de JavaScript: a sessão nasce pela rota dela.
  await page.request.post("/api/entrar", {
    headers: { origin: baseURL as string },
    data: { email: pessoa.email, senha: pessoa.senha },
  });
  await page.goto("/aceite");

  await marcar(page).check();
  await aceitar(page);

  await expect(page).toHaveURL(ENDERECOS.painel);
  await contexto.close();
});

for (const tema of ["light", "dark"] as const) {
  test(`auditoria e capturas da tela do aceite (${tema})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: tema, reducedMotion: "reduce" });
    await entrarSemAceite(page, await criarConta(undefined, { semAceite: true }));
    for (const largura of [320, 1440]) {
      await page.setViewportSize({ width: largura, height: 800 });
      await page.reload();
      const nome = `aceite-${tema === "light" ? "claro" : "grafite"}-${largura}.png`;
      await capturarParaAprovacao(
        page,
        {
          ticket: "LG-03",
          titulo: "Aceite",
          tela: "aceite",
          estado: "pendente",
          tema: tema === "light" ? "claro" : "grafite",
          largura,
        },
        { fullPage: true },
      );
      await page.keyboard.press("Tab");
      expect(await auditarPagina(page, "main"), nome).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
    }
  });
}

/** O que o navegador faz com uma aba que sai da frente e depois volta. */
const mudarVisibilidade = (page: Page, estado: "hidden" | "visible") =>
  page.evaluate((valor) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => valor });
    document.dispatchEvent(new Event("visibilitychange"));
  }, estado);

/** O que aparece por cima da tela pausada. */
const aviso = (page: Page) =>
  page.getByRole("dialog").filter({ hasText: "A sessão acabou. Entre de novo para continuar." });

const painel = (page: Page) => page.getByRole("heading", { name: "Tarefas de hoje" });

/** Sai por fora desta aba, sem aviso nenhum: como outra janela que só derrubou a sessão. */
const sairPorFora = async (page: Page, { titular }: Acesso, origem: string) => {
  await page.request.post("/api/sair", { headers: { origin: origem }, form: { conta: titular } });
};

async function noPainel(page: Page) {
  const pessoa = await criarConta();
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(pessoa.email);
  await page.getByLabel("Senha").fill(pessoa.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(painel(page)).toBeVisible();
  // O título vem pronto do serviço: antes desta marca, ninguém escuta a volta à aba.
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  return pessoa;
}

test("sair limpa os envios desta aba e avisa as outras", async ({ page, context }) => {
  const pessoa = await criarConta(undefined, { semAceite: true });
  await entrarSemAceite(page, pessoa);
  await page.evaluate(() => {
    sessionStorage.setItem("tarefas.envio", JSON.stringify({ conta: "c", tarefa: "t" }));
    localStorage.setItem("tema", "grafite");
  });
  const outra = await context.newPage();
  await outra.goto("/privacidade");
  await outra.evaluate(() => {
    new BroadcastChannel("saida").onmessage = ({ data }) => {
      document.title = `saiu:${data}`;
    };
  });

  await page.getByRole("button", { name: "Sair" }).click();

  await expect(page).toHaveURL(ENDERECOS.painel);
  await expect(outra).toHaveTitle(`saiu:${pessoa.titular}`);
  expect(await page.evaluate(() => sessionStorage.getItem("tarefas.envio"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("tema"))).toBe("grafite");
});

test("o Painel avisado da saída descarta tudo e vai para a entrada", async ({ page, context }) => {
  const pessoa = await noPainel(page);
  const outra = await context.newPage();
  await outra.goto("/privacidade");

  await outra.evaluate((conta) => new BroadcastChannel("saida").postMessage(conta), pessoa.titular);

  await expect(page).toHaveURL(/\/entrar$/);
});

test("a aba que volta confere a sessão antes de mostrar", async ({ page, baseURL }) => {
  const pessoa = await noPainel(page);
  await mudarVisibilidade(page, "hidden");
  // Guardada, a aba já fica coberta: o primeiro quadro da volta não mostra nada.
  await expect(painel(page)).toBeHidden();
  await mudarVisibilidade(page, "visible");
  await expect(painel(page)).toBeVisible();

  await mudarVisibilidade(page, "hidden");
  await sairPorFora(page, pessoa, baseURL as string);
  let soltar = () => {};
  const solta = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  await page.route("**/api/v1/consultas/minhaConta", async (rota) => {
    await solta;
    await rota.continue();
  });
  await mudarVisibilidade(page, "visible");
  // Enquanto a resposta não vem, nada aparece.
  await expect(painel(page)).toBeHidden();
  soltar();

  await expect(aviso(page)).toBeVisible();
  await expect(painel(page)).toBeHidden();
});

test("sem resposta na volta, continua coberta e deixa tentar de novo", async ({ page }) => {
  await noPainel(page);
  await mudarVisibilidade(page, "hidden");
  await page.route("**/api/v1/consultas/minhaConta", (rota) => rota.abort("connectionfailed"), {
    times: 1,
  });
  await mudarVisibilidade(page, "visible");

  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
  await expect(painel(page)).toBeHidden();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(painel(page)).toBeVisible();
});

/** O que o roteiro pode entregar no lugar da resposta presa. */
type Entrega = "sem_resposta" | "sem_sessao";

/**
 * Prende cada conferência da sessão. A resposta é buscada na hora do pedido, com a sessão como
 * estava, e só chega à aba quando o roteiro manda. O número é o da chegada do pedido.
 */
async function prenderConferencias(page: Page) {
  const presas: Promise<{ soltar: (como?: Entrega) => Promise<void> }>[] = [];
  await page.route("**/api/v1/consultas/minhaConta", async (rota) => {
    let pronta!: (presa: Awaited<(typeof presas)[number]>) => void;
    presas.push(
      new Promise((resolver) => {
        pronta = resolver;
      }),
    );
    const resposta = await rota.fetch();
    await new Promise<void>((entregue) => {
      pronta({
        async soltar(como) {
          if (como === "sem_resposta") await rota.abort("connectionfailed");
          else if (como === "sem_sessao") {
            const error = { code: "sem_sessao", message: "Entre de novo para continuar." };
            await rota.fulfill({ status: 401, json: { error } });
          } else await rota.fulfill({ response: resposta });
          entregue();
        },
      });
    });
  });
  return {
    pedidas: () => presas.length,
    /** A conferência de número `n`, contando do um, já respondida pelo serviço. */
    async numero(n: number) {
      await expect.poll(() => presas.length).toBeGreaterThanOrEqual(n);
      return (await presas[n - 1]) as Awaited<(typeof presas)[number]>;
    },
  };
}

/** Deixa a aba processar o que acabou de chegar, antes de afirmar que nada mudou. */
const assentar = (page: Page) => page.waitForTimeout(300);

test("a confirmação pedida antes de a aba se esconder não descobre nada", async ({
  page,
  baseURL,
}) => {
  const pessoa = await noPainel(page);
  const conferencias = await prenderConferencias(page);
  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");
  const antiga = await conferencias.numero(1);
  await mudarVisibilidade(page, "hidden");
  await sairPorFora(page, pessoa, baseURL as string);
  await mudarVisibilidade(page, "visible");
  const atual = await conferencias.numero(2);

  await antiga.soltar();
  await assentar(page);
  await expect(painel(page)).toBeHidden();

  await atual.soltar();
  await expect(aviso(page)).toBeVisible();
  await expect(painel(page)).toBeHidden();
});

test("a ordem inversa: a antiga chega depois e não desfaz a atual", async ({ page }) => {
  await noPainel(page);
  const conferencias = await prenderConferencias(page);
  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");
  const antiga = await conferencias.numero(1);
  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");
  const atual = await conferencias.numero(2);

  await atual.soltar("sem_resposta");
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
  await antiga.soltar();
  await assentar(page);

  await expect(painel(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
});

test("a falha antiga não pede nova tentativa sobre a confirmação atual", async ({ page }) => {
  await noPainel(page);
  const conferencias = await prenderConferencias(page);
  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");
  const antiga = await conferencias.numero(1);
  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");

  await (await conferencias.numero(2)).soltar();
  await expect(painel(page)).toBeVisible();
  await antiga.soltar("sem_resposta");
  await assentar(page);

  await expect(page.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
});

test("três idas e voltas: só a última descobre", async ({ page }) => {
  await noPainel(page);
  const conferencias = await prenderConferencias(page);
  for (let volta = 1; volta <= 3; volta += 1) {
    await mudarVisibilidade(page, "hidden");
    await mudarVisibilidade(page, "visible");
    await conferencias.numero(volta);
  }

  for (const volta of [1, 2]) {
    await (await conferencias.numero(volta)).soltar();
    await assentar(page);
    await expect(painel(page)).toBeHidden();
  }
  await (await conferencias.numero(3)).soltar();
  await expect(painel(page)).toBeVisible();
});

test("com o JavaScript atrasado, a volta à aba ainda é conferida", async ({ page }) => {
  // O Painel chega pronto do serviço, e o vigia só existe quando o navegador o liga.
  await page.route("**/_next/static/**/*.js", async (rota) => {
    await new Promise((pronto) => setTimeout(pronto, 1_000));
    await rota.continue();
  });
  await noPainel(page);
  const conferencias = await prenderConferencias(page);

  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");

  await (await conferencias.numero(1)).soltar();
  await expect(painel(page)).toBeVisible();
});

/**
 * A ida para o endereço não se completa: a página de onde se sai continua no navegador. O
 * navegador ignora uma resposta sem conteúdo.
 */
async function reter(page: Page, caminho: string) {
  const idas: string[] = [];
  await page.route(
    (endereco) => endereco.pathname === caminho,
    async (rota) => {
      if (rota.request().resourceType() !== "document") return rota.continue();
      idas.push(rota.request().url());
      await rota.fulfill({ status: 204 });
    },
  );
  return idas;
}

const irEVoltar = async (page: Page) => {
  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");
};

const coberta = (page: Page) =>
  expect(page.locator("[data-com-conta]")).toHaveAttribute("data-sessao-por-conferir", "");

/** Painel com o foco num botão, a ida para a entrada retida e duas conferências no ar. */
async function descartado(
  page: Page,
  context: BrowserContext,
  gatilho: "o aviso de outra aba" | "Sair desta página",
) {
  const pessoa = await noPainel(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().focus();
  const outra = await context.newPage();
  await outra.goto("/privacidade");
  const idas = await reter(page, "/entrar");
  const conferencias = await prenderConferencias(page);
  await irEVoltar(page);
  const antiga = await conferencias.numero(1);
  await irEVoltar(page);
  const atual = await conferencias.numero(2);

  if (gatilho === "Sair desta página") {
    await antiga.soltar("sem_sessao");
    await page.getByRole("button", { name: gatilho }).click();
  } else {
    await outra.evaluate(
      (conta) => new BroadcastChannel("saida").postMessage(conta),
      pessoa.titular,
    );
  }
  await expect.poll(() => idas.length).toBeGreaterThan(0);
  return { atual, conferencias, idas };
}

for (const gatilho of ["o aviso de outra aba", "Sair desta página"] as const) {
  test.describe(`página descartada por ${gatilho}`, () => {
    test("a confirmação atrasada não a descobre nem devolve o foco", async ({ page, context }) => {
      const { atual } = await descartado(page, context, gatilho);

      await atual.soltar();
      await assentar(page);

      await coberta(page);
      await expect(painel(page)).toBeHidden();
      // Onde o motor cancela o pedido ao navegar, a resposta vira falha: nem assim há aviso.
      await expect(page.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BUTTON");
    });

    test("a falha atrasada não mostra o aviso de sem resposta", async ({ page, context }) => {
      const { atual } = await descartado(page, context, gatilho);

      await atual.soltar("sem_resposta");
      await assentar(page);

      await coberta(page);
      await expect(page.getByRole("button", { name: "Tentar de novo" })).toHaveCount(0);
    });

    test("volta pelo histórico: vai de novo para a entrada, sem consultar", async ({
      page,
      context,
    }) => {
      const { conferencias, idas } = await descartado(page, context, gatilho);
      // A primeira ida precisa ter acabado, senão o navegador a junta com a seguinte.
      await assentar(page);
      const [antes, pedidas] = [idas.length, conferencias.pedidas()];

      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      await irEVoltar(page);
      await assentar(page);

      await expect.poll(() => idas.length).toBeGreaterThan(antes);
      expect(conferencias.pedidas()).toBe(pedidas);
      await coberta(page);
    });

    test("desmontado o Painel, continua coberta", async ({ page, context }) => {
      await descartado(page, context, gatilho);

      // Navegação dentro do mesmo documento: o vigia sai, a página fica.
      await page.evaluate(() => {
        const { next } = window as unknown as { next: { router: { push(c: string): void } } };
        next.router.push("/termos");
      });
      await expect(page.locator("h1", { hasText: "Termos de uso" })).toBeAttached();
      await assentar(page);
      // O que era da conta saiu junto; voltando a ela, renasce coberto e assim fica.
      await expect(page.locator("[data-com-conta]")).toHaveCount(0);
      await page.evaluate(() => window.history.back());
      await expect(page.locator("[data-com-conta]")).toBeAttached();
      await assentar(page);

      await coberta(page);
    });
  });
}

test("a aba que sai é coberta, vai para / e só para lá", async ({ page }) => {
  await entrarSemAceite(page, await criarConta(undefined, { semAceite: true }));
  const entradas = await reter(page, "/entrar");
  const inicio = await reter(page, ENDERECOS.painel);

  await page.getByRole("button", { name: "Sair" }).click();
  await expect.poll(() => inicio.length).toBeGreaterThan(0);
  await assentar(page);

  // A tela do aceite não nasce coberta: quem sai cobre a raiz.
  await expect(page.locator("html")).toHaveAttribute("data-sessao-por-conferir", "");
  await expect(page.getByRole("button", { name: "Aceitar e continuar" })).toBeHidden();
  expect(entradas).toEqual([]);
});

test("a sessão acaba e outra conta entra sem aviso: a aba que volta não mostra nada", async ({
  page,
  context,
  baseURL,
}) => {
  const pessoa = await noPainel(page);
  await mudarVisibilidade(page, "hidden");
  await sairPorFora(page, pessoa, baseURL as string);
  const outra = await context.newPage();
  await entrar(outra, await criarConta());
  await reter(page, "/entrar");

  const resposta = page.waitForResponse("**/api/v1/consultas/minhaConta");
  await mudarVisibilidade(page, "visible");

  // O cookie agora é da outra, e o pedido leva a conta desta tela.
  expect((await resposta).status()).toBe(401);
  await assentar(page);
  await coberta(page);
  await expect(painel(page)).toBeHidden();
});

const SEGREDO = "Consulta marcada de A";

const item = (page: Page) => page.locator(".tarefas-de-hoje").locator("li", { hasText: SEGREDO });
const itemSeuDia = (page: Page) => page.locator(".seu-dia").locator("li", { hasText: SEGREDO });
const campo = (page: Page) => page.getByLabel("O que você precisa fazer?");

/** Painel de A com uma tarefa escrita, para haver o que não pode aparecer. */
async function noPainelComTarefa(page: Page) {
  const pessoa = await noPainel(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill(SEGREDO);
  await janela.getByLabel("Prazo").selectOption("hoje");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(item(page)).toBeVisible();
  return pessoa;
}

/** Segura todo script que vem de arquivo: a página fica como o serviço a escreveu. */
async function reterScripts(page: Page) {
  let soltar = () => {};
  const solta = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  await page.route("**/_next/static/**/*.js", async (rota) => {
    await solta;
    await rota.continue();
  });
  return soltar;
}

/** Anota, quadro a quadro, se o texto chega a ficar à vista. */
const vigiarTexto = (page: Page) =>
  page.evaluate((texto) => {
    const anotado = window as unknown as { apareceu: boolean };
    anotado.apareceu = false;
    const olhar = () => {
      for (const no of document.querySelectorAll("li, li *")) {
        if (no.textContent?.includes(texto) && getComputedStyle(no).visibility !== "hidden") {
          anotado.apareceu = true;
        }
      }
      requestAnimationFrame(olhar);
    };
    olhar();
  }, SEGREDO);

const apareceu = (page: Page) =>
  page.evaluate(() => (window as unknown as { apareceu: boolean }).apareceu);

test("antes de o vigia ligar: esconder, trocar de conta e voltar não mostra nada", async ({
  page,
  context,
  baseURL,
}) => {
  const pessoa = await noPainelComTarefa(page);
  const soltar = await reterScripts(page);
  await page.reload({ waitUntil: "commit" });
  await expect(item(page)).toBeVisible();
  await expect(page.locator("html[data-vigia]")).toHaveCount(0);

  await mudarVisibilidade(page, "hidden");
  await vigiarTexto(page);
  await sairPorFora(page, pessoa, baseURL as string);
  const outra = await context.newPage();
  await entrar(outra, await criarConta());
  await reter(page, "/entrar");
  await mudarVisibilidade(page, "visible");
  await assentar(page);
  await coberta(page);

  const recusa = page.waitForResponse("**/api/v1/consultas/minhaConta");
  soltar();
  expect((await recusa).status()).toBe(401);
  await assentar(page);

  await coberta(page);
  expect(await apareceu(page)).toBe(false);
});

test("antes de o vigia ligar: sem troca nenhuma, a volta confere e mostra", async ({ page }) => {
  await noPainelComTarefa(page);
  const soltar = await reterScripts(page);
  await page.reload({ waitUntil: "commit" });
  await expect(item(page)).toBeVisible();

  await mudarVisibilidade(page, "hidden");
  await mudarVisibilidade(page, "visible");
  await expect(item(page)).toBeHidden();
  await expect(itemSeuDia(page)).toBeHidden();
  soltar();

  await expect(item(page)).toBeVisible();
});

const recusar = (page: Page, caminho: string) =>
  page.route(caminho, (rota) =>
    rota.fulfill({
      status: 401,
      json: { error: { code: "sem_sessao", message: "Entre de novo para continuar." } },
    }),
  );

test("um 401 na consulta de um bloco pausa a tela, sem sair dela", async ({ page }) => {
  await noPainelComTarefa(page);
  const idas = await reter(page, "/entrar");
  // A releitura de depois de salvar já acabou: senão o pedido seguinte se junta a ela.
  await assentar(page);
  await recusar(page, "**/api/v1/consultas/tarefasDeHoje");

  // Só o bloco relê: o vigia escuta o documento, e este aviso é da janela.
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));

  await expect(aviso(page)).toBeVisible();
  await assentar(page);
  await coberta(page);
  await expect(item(page)).toBeHidden();
  await expect(itemSeuDia(page)).toBeHidden();
  expect(idas).toEqual([]);
});

/** Janela de tarefa nova com texto por salvar, e a sessão de quem escreveu já encerrada. */
async function rascunhoComSessaoVencida(page: Page, origem: string) {
  const pessoa = await noPainelComTarefa(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await campo(page).fill("Rascunho de A");
  await mudarVisibilidade(page, "hidden");
  await sairPorFora(page, pessoa, origem);
  await mudarVisibilidade(page, "visible");
  await expect(aviso(page)).toBeVisible();
  return pessoa;
}

/** Nada de A à vista, nem na árvore que o leitor de tela recebe. */
async function nadaLegivel(page: Page) {
  await expect(item(page)).toBeHidden();
  await expect(itemSeuDia(page)).toBeHidden();
  await expect(campo(page)).toBeHidden();
  const arvore = await page.locator("body").ariaSnapshot();
  expect(arvore).not.toContain(SEGREDO);
  expect(arvore).not.toContain("Rascunho de A");
}

test.describe("sessão vencida com um rascunho aberto", () => {
  test("nada fica legível, e a tecla Escape não fecha nada", async ({ page, baseURL }) => {
    await rascunhoComSessaoVencida(page, baseURL as string);

    await nadaLegivel(page);
    for (let vez = 0; vez < 3; vez += 1) await page.keyboard.press("Escape");
    await assentar(page);

    await expect(aviso(page)).toBeVisible();
    await nadaLegivel(page);
    await expect(campo(page)).toHaveValue("Rascunho de A");
  });

  test("a mesma conta entra em outra aba: o texto e o foco estão lá", async ({
    page,
    context,
    baseURL,
  }) => {
    const pessoa = await rascunhoComSessaoVencida(page, baseURL as string);
    const aberta = context.waitForEvent("page");
    await aviso(page).getByRole("button", { name: "Entrar" }).click();
    const outra = await aberta;
    await expect(outra).toHaveURL(/\/entrar$/);
    await entrar(outra, pessoa);

    await irEVoltar(page);

    await expect(campo(page)).toHaveValue("Rascunho de A");
    await expect(campo(page)).toBeFocused();
    await expect(item(page)).toBeVisible();
    await expect(aviso(page)).toHaveCount(0);
  });

  test("outra conta entra: nada de A aparece", async ({ page, context, baseURL }) => {
    await rascunhoComSessaoVencida(page, baseURL as string);
    await vigiarTexto(page);
    const outra = await context.newPage();
    await entrar(outra, await criarConta());

    const resposta = page.waitForResponse("**/api/v1/consultas/minhaConta");
    await irEVoltar(page);
    expect((await resposta).status()).toBe(401);
    await assentar(page);

    await expect(aviso(page)).toBeVisible();
    await nadaLegivel(page);
    expect(await apareceu(page)).toBe(false);
  });

  test("salvar sem sessão pausa, sem perder o texto", async ({ page, context, baseURL }) => {
    const pedidos = acompanharPedidosDaApi(page);
    const pessoa = await noPainel(page);
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    await campo(page).fill("Rascunho de A");
    await pedidos.aguardar();
    pedidos.encerrar();
    await expect(aviso(page)).toHaveCount(0);
    await sairPorFora(page, pessoa, baseURL as string);

    await page.getByRole("button", { name: "Salvar tarefa" }).click();

    await expect(aviso(page)).toBeVisible();
    await expect(campo(page)).toBeHidden();
    await entrar(await context.newPage(), pessoa);
    await irEVoltar(page);
    await expect(campo(page)).toHaveValue("Rascunho de A");
  });
});

/** Só a conta sintética desta prova perde os aceites, no banco local descartável. */
async function pedirNovoAceite(pessoa: Acesso) {
  await prepararBancoDoRoteiro(
    process.env.BANCO_SERVICO_URL ?? "",
    "DELETE FROM policy_acceptances WHERE owner_id = $1",
    [pessoa.titular],
  );
}

async function leituraRecusada(page: Page) {
  const resposta = page.waitForResponse(
    (r) => r.url().includes("/api/v1/consultas/") && r.status() === 403,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await resposta;
}

test("leitura com texto espera, descarte leva ao aceite", async ({ page }) => {
  const pessoa = await noPainel(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await campo(page).fill("Texto que precisa continuar");
  await pedirNovoAceite(pessoa);
  await leituraRecusada(page);
  await expect(campo(page)).toHaveValue("Texto que precisa continuar");
  await expect(page).not.toHaveURL(/\/aceite/);
  await page
    .getByRole("dialog", { name: "Nova tarefa" })
    .getByRole("button", { name: "Cancelar" })
    .click();
  await expect(page).toHaveURL(/\/aceite$/);
});

test("sem texto a leitura leva imediatamente ao aceite", async ({ page }) => {
  const pessoa = await noPainel(page);
  await pedirNovoAceite(pessoa);
  await leituraRecusada(page);
  await expect(page).toHaveURL(/\/aceite$/);
});

test("aceitar em outra aba conserva o texto e repete a mesma operação", async ({
  page,
  context,
}) => {
  const pessoa = await noPainel(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await campo(page).fill("Texto sintético para aceitar");
  // Termos em dia, só a política de privacidade ainda está na versão anterior.
  await prepararBancoDoRoteiro(
    process.env.BANCO_SERVICO_URL ?? "",
    "UPDATE policy_acceptances SET text_version = 2 WHERE owner_id = $1 AND document = 'privacidade'",
    [pessoa.titular],
  );
  await leituraRecusada(page);
  const enviados: string[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().endsWith("/api/v1/comandos") && pedido.method() === "POST")
      enviados.push(pedido.postDataJSON().operation_id);
  });
  const recusado = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/comandos") && r.status() === 403,
  );
  await page
    .getByRole("dialog", { name: "Nova tarefa" })
    .getByRole("button", { name: "Salvar tarefa" })
    .click();
  await recusado;
  const abrir = context.waitForEvent("page");
  await page.getByRole("link", { name: "Ler e aceitar os textos" }).click();
  const outra = await abrir;
  await expect(outra).toHaveURL(/\/aceite$/);
  await expect(
    outra.getByRole("link", { name: /Política de privacidade, versão 3/ }),
  ).toBeVisible();
  await expect(outra.locator('input[name="termos"]')).toHaveCount(0);
  await marcar(outra).check();
  await aceitar(outra);
  await expect(painel(outra)).toBeVisible();
  await irEVoltar(page);
  await expect(campo(page)).toHaveValue("Texto sintético para aceitar");
  await page
    .getByRole("dialog", { name: "Nova tarefa" })
    .getByRole("button", { name: "Salvar tarefa" })
    .click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva" })).toBeVisible();
  expect(enviados).toHaveLength(2);
  expect(enviados[1]).toBe(enviados[0]);
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(
    page
      .locator(".tarefas-de-hoje")
      .getByRole("checkbox", { name: "Texto sintético para aceitar" }),
  ).toHaveCount(1);
});

for (const mesma of [true, false]) {
  test(`sessão pausada: Voltar preserva o rascunho e ${mesma ? "a mesma conta o retoma" : "outra conta não o vê"}`, async ({
    page,
    context,
    baseURL,
  }) => {
    const pessoa = await rascunhoComSessaoVencida(page, baseURL as string);
    await page.goBack();
    await expect(aviso(page)).toBeVisible();
    await expect(campo(page)).toHaveValue("Rascunho de A");
    const outra = await context.newPage();
    await entrar(outra, mesma ? pessoa : await criarConta());
    await irEVoltar(page);
    if (mesma) {
      await expect(campo(page)).toHaveValue("Rascunho de A");
      await expect(campo(page)).toBeVisible();
    } else {
      await expect(aviso(page)).toBeVisible();
      await nadaLegivel(page);
    }
  });
}

test("primeiro acesso mantém o texto quando a leitura pede aceite", async ({ page }) => {
  const pessoa = await noPainel(page);
  await page.goto("/primeiro-acesso");
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  const titulo = page.getByLabel("Título da tarefa");
  await titulo.fill("Primeiro texto sintético");
  await pedirNovoAceite(pessoa);
  await leituraRecusada(page);
  await expect(titulo).toHaveValue("Primeiro texto sintético");
  await expect(page).not.toHaveURL(/\/aceite/);
  await page.getByRole("button", { name: "Fazer depois" }).click();
  await expect(page).toHaveURL(/\/aceite$/);
});

test("sessão vencida tem prioridade sobre aceite pendente com texto", async ({
  page,
  context,
  baseURL,
}) => {
  const pessoa = await noPainel(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await campo(page).fill("Texto preservado nas duas recusas");
  await pedirNovoAceite(pessoa);
  await leituraRecusada(page);
  await sairPorFora(page, pessoa, baseURL as string);
  await irEVoltar(page);
  await expect(aviso(page)).toBeVisible();
  await expect(campo(page)).toBeHidden();
  await page.goBack();
  await expect(aviso(page)).toBeVisible();
  await expect(campo(page)).toHaveValue("Texto preservado nas duas recusas");
  const outra = await context.newPage();
  await entrarSemAceite(outra, pessoa);
  await marcar(outra).check();
  await aceitar(outra);
  await expect(painel(outra)).toBeVisible();
  await irEVoltar(page);
  await expect(campo(page)).toHaveValue("Texto preservado nas duas recusas");
  await expect(campo(page)).toBeVisible();
});
