/** O que é só da casca do Mac, e por isso não está no roteiro das duas. */

import { expect, type Page, test } from "@playwright/test";
import { abrirDestino } from "../../web/roteiro/abrir-destino.ts";

const ANTERIOR = "Tarefa da conta anterior";

test("primeiro acesso oferece a criação do primeiro registro no Mac", async ({ page }) => {
  await page.goto("/primeiro-acesso");
  await expect(
    page.getByRole("heading", { name: "O que você quer organizar primeiro?" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Tarefa", exact: true })).toBeVisible();
});

test("o dia e os prazos saem do relógio do serviço, e não do Mac", async ({ page }) => {
  // O Mac atrasado uma semana.
  await page.clock.setFixedTime(new Date("2027-03-10T15:00:00Z"));
  await page.goto("/?hora=2027-03-17T15:00:00Z");

  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();

  await expect(page.locator("option[value=amanha]")).toHaveText("Amanhã, 18 de março");
});

/**
 * Espera a primeira leitura chegar: o título aparece antes dela, e a sessão derrubada com o pedido
 * ainda em voo não provoca leitura nova.
 */
const lido = (page: import("@playwright/test").Page) =>
  expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();

test("Seu dia explica quando a Agenda está sem internet", async ({ page }) => {
  await page.goto("/?agendaLenta=sim");
  await lido(page);
  // A Agenda pode chegar depois das tarefas. Com ela ainda em voo, o foco não a lê de novo.
  await expect(page.getByText("Nenhuma prioridade para hoje.")).toBeVisible();
  await page.evaluate(() => {
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage(mensagem: { type: string; name?: string }): Promise<unknown> };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    ponte.postMessage = (mensagem) =>
      mensagem.type === "consultar" && mensagem.name === "agendaDoSeuDia"
        ? Promise.resolve({
            contract: "ponte-mac/v1",
            ok: false,
            error: { code: "sem_internet", message: "Sem internet." },
          })
        : enviar(mensagem);
    window.dispatchEvent(new Event("focus"));
  });
  const bloco = page.locator("section", { has: page.getByRole("heading", { name: "Seu dia" }) });
  await expect(
    bloco.getByText("A Agenda precisa de internet para carregar os compromissos."),
  ).toBeVisible();
});

async function perderASessao(page: import("@playwright/test").Page) {
  // A próxima leitura, a de quando a janela volta à frente, já não tem sessão.
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("A sessão acabou. Entre de novo para continuar.")).toBeVisible();
}

test("vencido o prazo sem contato, a tela pede internet, e não uma entrada", async ({ page }) => {
  await page.goto("/");
  await lido(page);
  await page.evaluate(() => {
    window.ponteSimulada.semContato = true;
    window.dispatchEvent(new Event("focus"));
  });
  const coberta = page.locator(".casca-sem-sessao");
  await expect(coberta).toContainText("Conecte à internet para continuar.");
  await expect(coberta.getByRole("button", { name: "Entrar pelo navegador" })).toHaveCount(0);
  await expect(coberta.getByLabel("Senha", { exact: true })).toHaveCount(0);

  await page.evaluate(() => {
    window.ponteSimulada.semContato = false;
  });
  await coberta.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(coberta).toHaveCount(0);
});

test("sem sessão a tela fica coberta, e o que estava escrito volta com a mesma conta", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate((titulo) => window.memoria.tarefaDeOntem(titulo), ANTERIOR);
  await page.reload();
  await expect(page.locator(".tarefas-de-hoje").getByText(ANTERIOR)).toBeVisible();
  await expect(page.locator(".seu-dia").getByText(ANTERIOR)).toBeVisible();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill("Ainda por salvar");

  await perderASessao(page);
  // O aviso fica no meio da janela, e não num canto.
  const aviso = await page.locator(".casca-sem-sessao").boundingBox();
  const janela = page.viewportSize();
  expect(Math.abs((aviso?.x ?? 0) * 2 + (aviso?.width ?? 0) - (janela?.width ?? 0))).toBeLessThan(
    2,
  );
  await expect(page.locator(".tarefas-de-hoje").getByText(ANTERIOR)).toBeHidden();
  await expect(page.locator(".seu-dia").getByText(ANTERIOR)).toBeHidden();
  await expect(page.getByText(ANTERIOR).filter({ visible: true })).toHaveCount(0);
  await expect(campo).toBeHidden();
  await page.keyboard.press("Escape");

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
  await expect(campo).toBeVisible();
  await expect(campo).toHaveValue("Ainda por salvar");
});

test("sem sessão, entra com a senha ali mesmo, sem perder o que estava escrito", async ({
  page,
}) => {
  await page.goto("/");
  await lido(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill("Ainda por salvar");

  await perderASessao(page);
  const coberta = page.locator(".casca-sem-sessao");
  // O foco vai ao que aconteceu: quem digitava não escreve num campo sem ver.
  await expect(coberta.getByText("A sessão acabou.")).toBeFocused();
  await coberta.getByLabel("E-mail").fill("clara@exemplo.invalid");
  const senha = coberta.getByLabel("Senha", { exact: true });
  const entrar = coberta.getByRole("button", { name: "Entrar", exact: true });
  await senha.fill("senha sintética errada");
  await entrar.click();
  await expect(coberta.getByRole("alert")).toHaveText("E-mail ou senha incorretos.");
  await expect(senha).toHaveValue("");
  await expect(campo).toBeHidden();

  // A caminho, dá para desistir.
  await page.evaluate(() => {
    window.ponteSimulada.segurarEntrada = true;
  });
  await senha.fill("senha sintética certa");
  await entrar.click();
  await coberta.getByRole("button", { name: "Cancelar" }).click();
  await expect(coberta.getByRole("button", { name: "Cancelar" })).toHaveCount(0);
  await expect(senha).toHaveValue("");
  await expect(campo).toBeHidden();

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await senha.fill("senha sintética certa");
  await entrar.click();
  await expect(coberta).toHaveCount(0);
  await expect(campo).toHaveValue("Ainda por salvar");
});

test("coberta, Voltar e Esc não fecham a janela, e o texto está lá quando a conta volta", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => {
    window.addEventListener(
      "popstate",
      () => {
        document.documentElement.dataset.voltou = "sim";
      },
      true,
    );
  });
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const campo = janela.getByLabel("O que você precisa fazer?");
  await campo.fill("Ainda por salvar");

  await perderASessao(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.goBack();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.voltou)).toBe("sim");

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
  await expect(janela).toBeVisible();
  await expect(campo).toHaveValue("Ainda por salvar");

  // Descoberta, a janela volta a fechar com Voltar, como antes.
  await page.goBack();
  await expect(janela).toHaveCount(0);
});

/**
 * Marca os Voltar que a página recebe. Entra antes de a janela abrir: o ouvinte dela, quando a
 * segura, não deixa o aviso chegar aos registrados depois.
 */
async function observarVoltas(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    window.addEventListener(
      "popstate",
      () => {
        document.documentElement.dataset.voltou = "sim";
      },
      true,
    );
  });
}

/** Um Voltar do navegador, com prova de que ele chegou. */
async function voltar(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    delete document.documentElement.dataset.voltou;
  });
  await page.goBack();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.voltou)).toBe("sim");
}

const ORDENS = [
  { nome: "aceite pendente e depois sessão recusada", primeiro: "aceite" },
  { nome: "sessão recusada e depois aceite pendente", primeiro: "sessao" },
] as const;

for (const { nome, primeiro } of ORDENS) {
  test(`${nome}: a trava só solta sem as duas coberturas`, async ({ page }) => {
    await page.goto("/?acesso=conectado");
    await lido(page);
    await observarVoltas(page);
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const campo = page.getByLabel("O que você precisa fazer?");
    await campo.fill("Escrito antes das duas");
    const textoNovo = page.getByRole("heading", { name: "Há um texto novo para aceitar" });

    if (primeiro === "aceite") {
      await page.evaluate(() => {
        window.ponteSimulada.pedirAceite();
        window.dispatchEvent(new Event("focus"));
      });
      await expect(textoNovo).toBeVisible();
      await voltar(page);
      await perderASessao(page);
    } else {
      await perderASessao(page);
      await page.evaluate(() => window.ponteSimulada.pedirAceite());
    }
    await voltar(page);
    await expect(campo).toBeHidden();

    // A sessão volta e o aceite segue pendente: passa de uma cobertura à outra.
    await page.evaluate(() => {
      window.ponteSimulada.semSessao = false;
    });
    await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
    await page.evaluate(() => window.ponteSimulada.acessar({ status: "conectado" }));
    await expect(textoNovo).toBeVisible();
    await voltar(page);
    await expect(campo).toBeHidden();
    await expect(campo).toHaveValue("Escrito antes das duas");

    await page.getByRole("button", { name: "Abrir o aceite no navegador" }).click();
    // A pessoa aceita no navegador: abrir a página do aceite, sozinho, não aceita.
    await page.evaluate(() => window.ponteSimulada.aceitar());
    await page.getByRole("button", { name: "Já aceitei" }).click();
    await expect(campo).toBeVisible();
    await expect(campo).toHaveValue("Escrito antes das duas");
    // Descoberta, a janela volta a fechar com Voltar.
    await page.goBack();
    await expect(campo).toHaveCount(0);
  });
}

test("Voltar entre a resposta de Entrar de novo e a retirada da cobertura não fecha a janela", async ({
  page,
}) => {
  await page.goto("/");
  await lido(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill("Ainda por salvar");
  await perderASessao(page);

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
    type Ponte = { postMessage(mensagem: unknown): Promise<unknown> };
    const { ponte } = (window as unknown as { webkit: { messageHandlers: { ponte: Ponte } } })
      .webkit.messageHandlers;
    const pedir = ponte.postMessage;
    ponte.postMessage = async (mensagem) => {
      if ((mensagem as { type?: string }).type !== "consultar") return pedir(mensagem);
      ponte.postMessage = pedir;
      const resposta = (await pedir(mensagem)) as { data: unknown };
      const dados = resposta.data;
      // A casca lê este campo logo depois de saber que a resposta passou, e antes de qualquer
      // redesenho: é o instante do meio, sem depender de quantas microtarefas cabem nele.
      Object.defineProperty(resposta, "data", {
        get() {
          const ainda = document.querySelector(".casca-conteudo[data-coberta]") !== null;
          document.documentElement.dataset.aindaCoberta = String(ainda);
          history.replaceState(null, "");
          window.dispatchEvent(new PopStateEvent("popstate"));
          return dados;
        },
      });
      return resposta;
    };
  });
  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();

  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.aindaCoberta))
    .toBe("true");
  await expect(campo).toBeVisible();
  await expect(campo).toHaveValue("Ainda por salvar");
});

test("coberta e sem janela aberta, Voltar não troca a tela por baixo do aviso", async ({
  page,
}) => {
  await page.goto("/");
  await lido(page);
  await observarVoltas(page);
  await page.getByRole("link", { name: /Minha conta/ }).click();
  await expect(page).toHaveURL(/\/ajustes/);
  await perderASessao(page);

  await voltar(page);
  await expect(page).toHaveURL(/\/ajustes/);

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
  await expect(page.getByRole("heading", { name: "Ajustes" }).first()).toBeVisible();
  // Descoberta, Voltar anda como antes.
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

/** A leitura que o nome pede responde depois das outras. */
async function atrasarLeitura(page: import("@playwright/test").Page, nome: string) {
  await page.evaluate((atrasada) => {
    type Ponte = { postMessage(mensagem: { name?: string }): Promise<unknown> };
    const { ponte } = (window as unknown as { webkit: { messageHandlers: { ponte: Ponte } } })
      .webkit.messageHandlers;
    const pedir = ponte.postMessage;
    ponte.postMessage = async (mensagem) => {
      const resposta = await pedir(mensagem);
      if (mensagem.name === atrasada) await new Promise((depois) => setTimeout(depois, 300));
      return resposta;
    };
  }, nome);
}

/**
 * O perfil vale por um minuto: passado ele, a volta à frente relê também a conta, junto com o
 * resto, e a sessão já não vale.
 */
async function perderASessaoComOPerfilVencido(page: import("@playwright/test").Page) {
  await page.evaluate(() => window.ponteSimulada.acessar({ status: "pausado" }));
  await page.clock.fastForward("01:05");
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.ponteSimulada.pedidos.length = 0;
    window.dispatchEvent(new Event("focus"));
  });
  // Deixa todas as respostas chegarem, e o que viesse depois delas.
  await page.waitForTimeout(800);
}

for (const atrasada of ["minhaConta", "tarefasDeHoje"]) {
  test(`perfil vencido e sessão recusada com tarefa em edição, ${atrasada} por último: cobre, e o texto fica`, async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto("/?acesso=conectado");
    await lido(page);
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const campo = page.getByLabel("O que você precisa fazer?");
    await campo.fill("Rascunho sintético");
    await atrasarLeitura(page, atrasada);

    await perderASessaoComOPerfilVencido(page);

    await expect(campo).toHaveValue("Rascunho sintético");
    await expect(campo).toBeHidden();
    await expect(page.getByText("A sessão acabou. Entre de novo para continuar.")).toBeVisible();
  });
}

test("texto protegido numa tela, sem janela aberta, também segura a ida à entrada", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/?acesso=conectado&telaDeTexto");
  await lido(page);
  await abrirDestino(page, "/texto", "Texto de prova");
  const campo = page.getByLabel("Texto sintético");
  await campo.fill("Escrito na tela");

  await perderASessaoComOPerfilVencido(page);

  await expect(campo).toHaveValue("Escrito na tela");
  await expect(campo).toBeHidden();
  await expect(page.getByText("A sessão acabou. Entre de novo para continuar.")).toBeVisible();
});

test("sem texto por salvar, a sessão recusada abre a entrada, com janela aberta ou não", async ({
  page,
}) => {
  await page.clock.install();
  await page.goto("/?acesso=conectado");
  await lido(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();

  await perderASessaoComOPerfilVencido(page);

  await expect(page.getByRole("heading", { name: "Pausado até entrar de novo" })).toBeVisible();
});

const ONDE_ESTA_O_TEXTO = [
  {
    onde: "numa janela aberta",
    endereco: "/?acesso=conectado",
    rotulo: "O que você precisa fazer?",
  },
  {
    onde: "numa tela sem janela",
    endereco: "/?acesso=conectado&telaDeTexto",
    rotulo: "Texto sintético",
  },
] as const;

/** Escreve, perde a sessão e pede para entrar de novo: o navegador abre, a página fica. */
async function pedirDeNovo(
  page: import("@playwright/test").Page,
  { endereco, rotulo }: (typeof ONDE_ESTA_O_TEXTO)[number],
) {
  await page.goto(endereco);
  await lido(page);
  if (rotulo === "Texto sintético") {
    await abrirDestino(page, "/texto", "Texto de prova");
  } else await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel(rotulo);
  await campo.fill("Escrito antes de a sessão acabar");
  // Quem recarregasse a página perderia esta marca.
  await page.evaluate(() => {
    document.documentElement.dataset.mesmaPagina = "sim";
    window.ponteSimulada.acessar({ status: "pausado" });
  });
  await perderASessao(page);
  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
  await expect(page.getByText("Continue no navegador. Esta tela espera a entrada.")).toBeVisible();
  await expect(campo).toBeHidden();
  return campo;
}

const mesmaPagina = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.dataset.mesmaPagina === "sim");

for (const alvo of ONDE_ESTA_O_TEXTO) {
  test(`entrar de novo com a mesma conta, texto ${alvo.onde}: volta tudo como estava`, async ({
    page,
  }) => {
    const campo = await pedirDeNovo(page, alvo);

    await page.evaluate(() => {
      window.ponteSimulada.semSessao = false;
      window.ponteSimulada.acessar({ status: "conectado" });
    });

    await expect(campo).toBeVisible();
    await expect(campo).toHaveValue("Escrito antes de a sessão acabar");
    await expect(campo).toBeFocused();
    expect(await mesmaPagina(page)).toBe(true);
    if (alvo.rotulo === "Texto sintético") return;
    await page.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(page.getByText("Tarefa salva")).toBeVisible();
    const envios = await page.evaluate(
      () => window.ponteSimulada.pedidos.filter((tipo) => tipo === "enviar").length,
    );
    expect(envios).toBe(1);
  });

  test(`entrar de novo com outra conta, texto ${alvo.onde}: a página anterior é largada`, async ({
    page,
  }) => {
    await pedirDeNovo(page, alvo);

    // O que o app faz com a janela web está provado em Swift; aqui a ponte simulada a imita.
    await page.evaluate(() => {
      window.ponteSimulada.entrouOutraConta = true;
    });

    await expect.poll(() => mesmaPagina(page)).toBe(false);
    await lido(page);
    await expect(page.getByLabel(alvo.rotulo)).toHaveCount(0);
  });

  test(`entrar de novo e cancelar, texto ${alvo.onde}: a cobertura fica com o motivo`, async ({
    page,
  }) => {
    const campo = await pedirDeNovo(page, alvo);

    await page.getByRole("button", { name: "Cancelar" }).click();

    await expect(page.getByText("Você cancelou a entrada.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Entrar pelo navegador" })).toBeVisible();
    await expect(campo).toBeHidden();
    await expect(campo).toHaveValue("Escrito antes de a sessão acabar");
    expect(await mesmaPagina(page)).toBe(true);
  });

  for (const [caso, aviso, frase] of [
    ["falhar", "falhou", "Não foi possível entrar. Tente de novo."],
    ["ficar sem internet", "sem_internet", "Sem internet. Confira a conexão e tente de novo."],
  ] as const) {
    test(`entrar de novo e ${caso}, texto ${alvo.onde}: a cobertura fica com o motivo`, async ({
      page,
    }) => {
      const campo = await pedirDeNovo(page, alvo);

      await page.evaluate(
        (notice) => window.ponteSimulada.acessar({ status: "pausado", notice }),
        aviso,
      );

      await expect(page.getByText(frase)).toBeVisible();
      await expect(page.getByRole("button", { name: "Entrar pelo navegador" })).toBeVisible();
      await expect(campo).toBeHidden();
      await expect(campo).toHaveValue("Escrito antes de a sessão acabar");
      expect(await mesmaPagina(page)).toBe(true);
    });
  }
}

test("entrar de novo e cancelar com a entrada já concluída: vale a entrada, sem aviso", async ({
  page,
}) => {
  const campo = await pedirDeNovo(page, ONDE_ESTA_O_TEXTO[0]);
  // O aviso não pode aparecer nem por um instante.
  await page.evaluate(() => {
    // A confirmação leva tempo, como no app: respondida na hora, a cobertura sairia antes de o
    // aviso chegar a ser desenhado.
    const { ponte } = (
      window as unknown as {
        webkit: {
          messageHandlers: { ponte: { postMessage(m: { type: string }): Promise<unknown> } };
        };
      }
    ).webkit.messageHandlers;
    const responder = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (mensagem) => {
      if (mensagem.type === "consultar") await new Promise((ok) => setTimeout(ok, 500));
      return responder(mensagem);
    };
    new MutationObserver(() => {
      if (document.body.textContent?.includes("Você cancelou a entrada.")) {
        document.documentElement.dataset.avisou = "sim";
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
    // Terminada no navegador, com a janela ainda sem perguntar: o clique vem na mesma volta.
    window.ponteSimulada.semSessao = false;
    window.ponteSimulada.acessar({ status: "conectado" });
    // O botão da cobertura: a janela da tarefa, por baixo dela, tem outro com o mesmo nome.
    const cancelar = [...document.querySelectorAll(".casca-sem-sessao button")].find(
      (b) => b.textContent === "Cancelar",
    );
    (cancelar as HTMLButtonElement).click();
  });

  await expect(campo).toBeVisible();
  await expect(campo).toHaveValue("Escrito antes de a sessão acabar");
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).toContain("cancelarEntrada");
  expect(await page.evaluate(() => document.documentElement.dataset.avisou ?? "não")).toBe("não");
});

test("aceite confirmado tira o aviso da Nova tarefa e põe o foco em Salvar tarefa", async ({
  page,
}) => {
  await page.goto("/");
  await lido(page);
  const campo = await escreverNovaTarefa(page, "Escrito antes do texto novo");
  const salvar = page.getByRole("button", { name: "Salvar tarefa" });
  const link = page.getByRole("link", { name: "Ler e aceitar os textos" });
  const enviados = () =>
    page.evaluate(() => window.ponteSimulada.pedidos.filter((p) => p === "enviar").length);
  await page.evaluate(() => window.ponteSimulada.pedirAceite());
  await salvar.click();
  await expect(page.locator(".casca-aceite")).toBeVisible();
  // Coberta, a janela some das buscas por papel: o aviso é achado pela estrutura.
  const aviso = page.locator('dialog [role="alert"] a[href="/aceite"]');
  await expect(aviso).toHaveCount(1);
  expect(await enviados()).toBe(1);

  await page.evaluate(() => window.ponteSimulada.aceitar());
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await expect(salvar).toBeFocused();
  await expect(link).toHaveCount(0);
  await expect(page.locator('dialog [role="alert"]')).toHaveCount(0);
  await expect(campo).toHaveValue("Escrito antes do texto novo");
  // Nada é salvo sozinho.
  expect(await enviados()).toBe(1);

  await salvar.click();
  await expect(campo).toHaveCount(0);
  await expect(
    page.locator(".tarefas-de-hoje").getByRole("checkbox", { name: "Escrito antes do texto novo" }),
  ).toHaveCount(1);
  expect(await enviados()).toBe(2);
});

test("aceite confirmado tira o aviso de Registrar leitura e põe o foco em Salvar leitura", async ({
  page,
}) => {
  await page.goto("/");
  await lido(page);
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page
    .locator("#menu-destinos")
    .getByRole("link", { name: "Biblioteca", exact: true })
    .click();
  await page.getByRole("button", { name: "Adicionar livro" }).first().click();
  const cadastro = page.getByRole("dialog", { name: "Adicionar livro" });
  await cadastro.getByLabel("Título").fill("Livro sintético");
  await cadastro.getByLabel("Página atual").fill("84");
  await cadastro.getByLabel("Total de páginas").fill("240");
  await cadastro.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(cadastro).toBeHidden();

  await page.getByRole("button", { name: "Registrar leitura" }).first().click();
  const minutos = page.getByLabel("Minutos lidos");
  await minutos.fill("20");
  const salvar = page.getByRole("button", { name: "Salvar leitura" });
  await page.evaluate(() => window.ponteSimulada.pedirAceite());
  await salvar.click();
  await expect(page.locator(".casca-aceite")).toBeVisible();
  const aviso = page.locator('dialog [role="alert"] a[href="/aceite"]');
  await expect(aviso).toHaveCount(1);

  await page.evaluate(() => window.ponteSimulada.aceitar());
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await expect(salvar).toBeFocused();
  await expect(page.locator('dialog [role="alert"]')).toHaveCount(0);
  await expect(minutos).toHaveValue("20");
});

test("o link dos textos abre o aceite por cima da janela, e o rascunho fica", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await lido(page);
  const campo = await escreverNovaTarefa(page, "Escrito antes do texto novo");
  // O link que outra janela deixa, como a de Registrar leitura: aqui, posto pelo roteiro.
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "/aceite";
    link.target = "_blank";
    link.textContent = "Ler e aceitar os textos";
    document.querySelector("dialog")?.append(link);
  });
  const link = page.getByRole("link", { name: "Ler e aceitar os textos" });
  const aceite = page.locator(".casca-aceite");
  const endereco = page.url();
  const intacto = async () => {
    await expect(aceite).toHaveCount(0);
    await expect(campo).toHaveValue("Escrito antes do texto novo");
    // Fechada a tela, o foco volta a quem a abriu.
    await expect(link).toBeFocused();
  };
  const abrir = async () => {
    await link.click();
    await expect(aceite).toBeVisible();
    // No app não há segunda janela nem troca de documento.
    expect(context.pages()).toHaveLength(1);
    expect(page.url()).toBe(endereco);
  };

  await abrir();
  const guardado = await page.evaluate(() =>
    JSON.stringify([location.href, history.state, { ...localStorage }, { ...sessionStorage }]),
  );
  expect(guardado).not.toContain("Escrito antes do texto novo");
  await page.keyboard.press("Escape");
  await intacto();

  await abrir();
  await page.goBack();
  await intacto();

  await abrir();
  await aceite.getByRole("button", { name: "Cancelar" }).click();
  await intacto();

  await abrir();
  await aceite.getByRole("button", { name: "Abrir o aceite no navegador" }).click();
  await aceite.getByRole("button", { name: "Já aceitei" }).click();
  await intacto();
});

/**
 * O que a casca Swift faz em ⌘R, Ir > Painel e Encerrar: pergunta à página, e `false` é a página
 * segurando o pedido. A escolha chega depois, no evento que a casca espera.
 */
const pedirParaLargar = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const casca = window as unknown as { escolha?: boolean };
    delete casca.escolha;
    window.addEventListener(
      "casca:decidido",
      (evento) => {
        casca.escolha = (evento as CustomEvent<boolean>).detail;
      },
      { once: true },
    );
    return window.dispatchEvent(new Event("casca:largar", { cancelable: true }));
  });
const escolha = (page: import("@playwright/test").Page) =>
  page.evaluate(() => (window as unknown as { escolha?: boolean }).escolha);

async function escreverNovaTarefa(page: import("@playwright/test").Page, texto: string) {
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill(texto);
  return campo;
}

test("sem texto por salvar, o pedido da casca segue sem pergunta", async ({ page }) => {
  await page.goto("/");
  await lido(page);
  expect(await pedirParaLargar(page)).toBe(true);
  await expect(page.locator(".casca-descarte")).toHaveCount(0);
});

test("com texto por salvar, o pedido da casca pergunta e diz o que foi escolhido", async ({
  page,
}) => {
  await page.goto("/");
  await lido(page);
  const campo = await escreverNovaTarefa(page, "Ainda por salvar");
  const pergunta = page.locator(".casca-descarte");
  const intacto = async () => {
    await expect(pergunta).toHaveCount(0);
    expect(await escolha(page)).toBe(false);
    await expect(campo).toHaveValue("Ainda por salvar");
    await expect(campo).toBeFocused();
  };
  const perguntar = async () => {
    expect(await pedirParaLargar(page)).toBe(false);
    await expect(pergunta.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    expect(await escolha(page)).toBeUndefined();
  };

  await perguntar();
  await pergunta.getByRole("button", { name: "Continuar editando" }).click();
  await intacto();

  await perguntar();
  await page.keyboard.press("Escape");
  await intacto();

  // Com a pergunta aberta, Voltar não fecha a janela de baixo.
  await observarVoltas(page);
  await perguntar();
  await page.evaluate(() => history.back());
  await expect(campo).toHaveValue("Ainda por salvar");
  await pergunta.getByRole("button", { name: "Continuar editando" }).click();
  await intacto();

  await perguntar();
  await pergunta.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(pergunta).toHaveCount(0);
  expect(await escolha(page)).toBe(true);
});

test("sair da página com texto por salvar pergunta antes", async ({ page }) => {
  await page.goto("/");
  await lido(page);
  const campo = await escreverNovaTarefa(page, "Ainda por salvar");
  await perderASessao(page);
  const sair = page.getByRole("button", { name: "Sair desta página" });
  const pergunta = page.locator(".casca-descarte");

  await sair.click();
  await pergunta.getByRole("button", { name: "Continuar editando" }).click();
  await expect(pergunta).toHaveCount(0);
  await expect(page.locator(".casca-sem-sessao")).toBeVisible();
  await expect(campo).toHaveValue("Ainda por salvar");

  await sair.click();
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await pergunta.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(campo).toHaveCount(0);
  await lido(page);
});

test("sair da página coberta não deixa nada da conta anterior", async ({ page }) => {
  await page.goto("/");
  await page.evaluate((titulo) => window.memoria.tarefaDeOntem(titulo), ANTERIOR);
  await page.reload();
  await expect(page.locator(".tarefas-de-hoje").getByText(ANTERIOR)).toBeVisible();
  await expect(page.locator(".seu-dia").getByText(ANTERIOR)).toBeVisible();

  await perderASessao(page);
  // A memória sintética guarda no navegador: a conta seguinte começa sem a tarefa.
  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  await page.getByRole("button", { name: "Sair desta página" }).click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await expect(page.locator(".tarefas-de-hoje").getByText(ANTERIOR)).toHaveCount(0);
  await expect(page.locator(".seu-dia").getByText(ANTERIOR)).toHaveCount(0);
  await expect(page.getByText(ANTERIOR)).toHaveCount(0);
});

test("pela entrada, sem sessão e com tarefa em edição a tela não sai, e o texto fica", async ({
  page,
}) => {
  await page.goto("/?acesso=conectado");
  await lido(page);
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  // Coberta, a janela some das buscas por papel: os campos são achados pelo rótulo.
  const campo = page.getByLabel("O que você precisa fazer?");
  const prazo = page.getByLabel("Prazo");
  await campo.fill("Rascunho sintético");
  await prazo.selectOption("sem_data");

  await page.evaluate(() => window.ponteSimulada.acessar({ status: "pausado" }));
  await perderASessao(page);

  await expect(campo).toHaveValue("Rascunho sintético");
  await expect(prazo).toHaveValue("sem_data");
  await expect(page.getByRole("heading", { name: "Pausado até entrar de novo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sair desta página" }).click();
  await page.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pausado até entrar de novo" })).toBeVisible();
});

const titulo = (nome: string) => ({ name: nome, exact: true });

test("entra pelo navegador, e no meio do caminho oferece tentar de novo", async ({ page }) => {
  await page.goto("/?acesso=entrada");
  await expect(page.getByRole("heading", titulo("Entrar"))).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toHaveCount(0);

  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();

  await expect(page.getByRole("heading", titulo("Continue no navegador"))).toBeVisible();
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("heading", titulo("Entrar"))).toBeVisible();

  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
  await expect(page.getByRole("heading", titulo("Continue no navegador"))).toBeVisible();
  // O navegador voltou: a janela descobre sozinha.
  await page.evaluate(() => window.ponteSimulada.acessar({ status: "conectado" }));
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

for (const [aviso, frase] of [
  ["recusada", "Você não autorizou o acesso."],
  ["vencida", "O pedido de entrada venceu."],
  ["sem_internet", "Sem internet."],
  ["falhou", "Não foi possível entrar."],
] as const) {
  test(`a entrada diz por que não deu: ${aviso}`, async ({ page }) => {
    await page.goto(`/?acesso=entrada&aviso=${aviso}`);

    await expect(page.getByText(frase)).toBeVisible();
    await expect(page.getByRole("button", { name: "Entrar pelo navegador" })).toBeVisible();
  });
}

test("acesso que não abriu diz por que a entrada seguinte não deu", async ({ page }) => {
  await page.goto("/?acesso=trancado&aviso=recusada");

  await expect(page.getByRole("heading", titulo("O acesso guardado não abriu"))).toBeVisible();
  await expect(page.getByText("Você não autorizou o acesso.")).toBeVisible();
  // Nada acontece antes de a pessoa agir: o diálogo do macOS vem deste botão.
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).toEqual(["acesso"]);
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page.getByRole("heading", titulo("Continue no navegador"))).toBeVisible();
});

test("acesso encerrado no meio do uso pausa, sem confundir com falta de rede", async ({ page }) => {
  await page.goto("/?acesso=conectado");
  await lido(page);

  await page.evaluate(() => {
    window.ponteSimulada.acessar({ status: "pausado" });
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });

  await expect(page.getByRole("heading", titulo("Pausado até entrar de novo"))).toBeVisible();
  await expect(page.getByText("Nada foi apagado.")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/reuso|erro de segurança/i);
  await expect(page.getByText("Sem internet")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
});

test("recusa com o acesso guardado cobre a tela, sem ir à entrada", async ({ page }) => {
  await page.goto("/?acesso=conectado");
  await lido(page);
  const aviso = page.getByText("A sessão acabou. Entre de novo para continuar.");

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toBeVisible();
  await expect(page.getByRole("button", { name: "Entrar pelo navegador" })).toBeVisible();

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toHaveCount(0);
});

test("texto novo para aceitar para o app e leva ao aceite no navegador", async ({ page }) => {
  await page.goto("/?acesso=conectado&aceite=pendente");

  await expect(page.getByRole("heading", titulo("Há um texto novo para aceitar"))).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toHaveCount(0);
  // O navegador só abre quando a pessoa pede.
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).not.toContain("abrirAceite");
  await page.getByRole("button", { name: "Abrir o aceite no navegador" }).click();
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).toContain("abrirAceite");

  await page.evaluate(() => window.ponteSimulada.aceitar());
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("texto novo no meio de uma tarefa cobre a tela, e o que estava escrito volta depois do aceite", async ({
  page,
}) => {
  await page.goto("/?acesso=conectado");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const campo = page.getByLabel("O que você precisa fazer?");
  await campo.fill("Escrito antes do texto novo");

  await page.evaluate(() => window.ponteSimulada.pedirAceite());
  await page.getByRole("button", { name: "Salvar tarefa" }).click();

  const texto = page.getByRole("heading", titulo("Há um texto novo para aceitar"));
  await expect(texto).toBeFocused();
  await expect(campo).toBeHidden();
  // Escape não fecha a cobertura nem a janela de baixo.
  await page.keyboard.press("Escape");
  await expect(texto).toBeVisible();

  // Sem ter aceitado, "Já aceitei" não libera. A conferência sai no lote, um instante depois do
  // clique, e a recusa não muda a tela: aceitar antes de ela chegar liberaria no primeiro clique.
  const conferencias = () =>
    page.evaluate(
      () => window.ponteSimulada.consultas.filter((nome) => nome === "tarefasDeHoje").length,
    );
  const antes = await conferencias();
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await expect.poll(conferencias).toBeGreaterThan(antes);
  await expect(campo).toBeHidden();

  await page.evaluate(() => window.ponteSimulada.aceitar());
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await expect(campo).toBeVisible();
  await expect(campo).toHaveValue("Escrito antes do texto novo");
  await page.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByText("Tarefa salva")).toBeVisible();
});

test("sem serviço publicado, diz isso e não mostra botão", async ({ page }) => {
  await page.goto("/?acesso=indisponivel");

  await expect(page.getByRole("heading", titulo("Entrada ainda não disponível"))).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
});

test.describe("versão nova", () => {
  const achada = () => {
    window.ponteSimulada.atualizacao.versao = "0.2.0";
    window.dispatchEvent(new Event("casca:atualizacao"));
  };

  test("o aviso oferece Atualizar e Depois, e Depois o tira da frente", async ({ page }) => {
    await page.goto("/");
    await lido(page);
    await expect(page.getByRole("button", { name: "Atualizar" })).toHaveCount(0);

    await page.evaluate(achada);
    await expect(page.getByText("A versão 0.2.0 está disponível.")).toBeVisible();
    const menu = await page.locator(".menu:has(.navegador)").boundingBox();
    const aviso = await page.locator(".casca-atualizacao").boundingBox();
    expect(aviso?.x).toBeGreaterThanOrEqual((menu?.x ?? 0) + (menu?.width ?? 0));
    await page.getByRole("button", { name: "Depois" }).click();
    await expect(page.getByRole("button", { name: "Atualizar" })).toHaveCount(0);
  });

  test("com um impedimento, diz qual e não abre o pacote", async ({ page }) => {
    await page.goto("/");
    await lido(page);
    await page.evaluate(() => {
      window.ponteSimulada.atualizacao.impedimento = "Há um envio em andamento.";
    });
    await page.evaluate(achada);
    await page.getByRole("button", { name: "Atualizar" }).click();

    // As pilhas de aviso do painel deixam montada a sua região de alerta, vazia.
    const aviso = page.getByRole("region", { name: "Atualização do app" });
    await expect(aviso.getByRole("alert")).toHaveText("Há um envio em andamento.");
    expect(await page.evaluate(() => window.ponteSimulada.atualizacao.abertas)).toBe(0);
  });

  test("com o app antigo demais, explica, oferece atualizar e não tem Depois", async ({ page }) => {
    await page.goto("/");
    await lido(page);
    await page.evaluate(achada);
    await page.evaluate(() => {
      window.ponteSimulada.appAntigo = true;
      window.dispatchEvent(new Event("focus"));
    });

    await expect(page.getByRole("heading", titulo("Atualize o app"))).toBeVisible();
    await expect(page.getByText("continua guardado neste Mac")).toBeVisible();
    await expect(page.getByRole("button", { name: "Depois" })).toHaveCount(0);
    await page.getByRole("button", { name: "Atualizar" }).click();
    expect(await page.evaluate(() => window.ponteSimulada.atualizacao.abertas)).toBe(1);
  });
});

test.describe("sair da conta", () => {
  const pedirSaida = () => {
    return window.dispatchEvent(new Event("casca:sair", { cancelable: true }));
  };

  test("com mudanças sem enviar, diz quantas são e só descarta depois de confirmar", async ({
    page,
  }) => {
    await page.goto("/");
    // Sem a tela montada ninguém escuta o pedido, e quem pergunta é o app.
    await lido(page);
    await page.evaluate(() => {
      window.ponteSimulada.pendencias = 2;
    });
    // A página assume o pedido do menu: o app não pergunta por fora.
    expect(await page.evaluate(pedirSaida)).toBe(false);
    const saida = page.locator(".casca-saida");
    await expect(saida.getByRole("heading")).toHaveText("2 mudanças ainda não foram enviadas");
    await expect(saida).toHaveAccessibleName("Sair da conta");
    const caixa = await saida.boundingBox();
    expect(
      Math.abs((caixa?.x ?? 0) * 2 + (caixa?.width ?? 0) - (page.viewportSize()?.width ?? 0)),
    ).toBeLessThan(2);
    await expect(saida.getByRole("heading")).toBeFocused();

    await saida.getByRole("button", { name: "Descartar e sair" }).click();
    await expect(saida.getByRole("heading")).toHaveText("Descartar 2 mudanças e sair?");
    await expect(saida).toContainText("Descartar é definitivo");
    expect(await page.evaluate(() => window.ponteSimulada.saidas)).toEqual([]);

    await saida.getByRole("button", { name: "Voltar" }).click();
    await saida.getByRole("button", { name: "Continuar na conta" }).click();
    await expect(saida).toHaveCount(0);
    expect(await page.evaluate(() => window.ponteSimulada.saidas)).toEqual([]);
  });

  test("Escape não esconde a saída que já começou", async ({ page }) => {
    await page.goto("/");
    await lido(page);
    // O app demora a responder, como numa rede lenta.
    await page.evaluate(() => {
      type Pedido = { type: string; action?: string };
      const canal = (
        window as unknown as {
          webkit: { messageHandlers: { ponte: { postMessage(p: Pedido): Promise<unknown> } } };
        }
      ).webkit.messageHandlers.ponte;
      const original = canal.postMessage.bind(canal);
      canal.postMessage = (pedido) =>
        pedido.type === "saida" && pedido.action === "sair"
          ? new Promise(() => {})
          : original(pedido);
    });
    await page.evaluate(pedirSaida);
    const saida = page.locator(".casca-saida");
    await saida.getByRole("button", { name: "Sair", exact: true }).click();
    await expect(saida.getByRole("heading")).toHaveText("Saindo da conta");

    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await expect(saida.getByRole("heading")).toHaveText("Saindo da conta");
  });

  test("o número que muda entre a escolha e o pedido volta a ser perguntado", async ({ page }) => {
    await page.goto("/");
    await lido(page);
    await page.evaluate(() => {
      window.ponteSimulada.pendencias = 1;
    });
    await page.evaluate(pedirSaida);
    const saida = page.locator(".casca-saida");
    await saida.getByRole("button", { name: "Descartar e sair" }).click();
    await page.evaluate(() => {
      window.ponteSimulada.pendencias = 3;
    });
    await saida.getByRole("button", { name: "Descartar e sair" }).click();
    await expect(saida.getByRole("heading")).toHaveText("3 mudanças ainda não foram enviadas");
    await expect(saida.getByRole("status")).toContainText("O número mudou");
    expect(await page.evaluate(() => window.ponteSimulada.saidas)).toEqual([]);
  });

  test("sem nada pendente, pede uma confirmação e sai", async ({ page }) => {
    await page.goto("/");
    await lido(page);
    await page.evaluate(pedirSaida);
    const saida = page.locator(".casca-saida");
    await expect(saida.getByRole("heading")).toHaveText("Sair da conta neste Mac?");
    await saida.getByRole("button", { name: "Sair", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.ponteSimulada.saidas)).toEqual([0]);
  });
});

test("o pedido do menu altera a transparência da conta fora dos Ajustes", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Clara Sintética — Minha conta" })).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new CustomEvent("app:transparencia-da-janela", { detail: false })),
  );
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.hasAttribute("data-mc-sem-transparencia")),
    )
    .toBe(true);
  await page.getByRole("link", { name: "Clara Sintética — Minha conta" }).click();
  await expect(page.getByRole("combobox", { name: "Transparência" })).toHaveValue("desligada");
});

test("o menu devolve a escolha e avisa quando está sem conexão", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Clara Sintética — Minha conta" })).toBeVisible();
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
    window.dispatchEvent(new CustomEvent("app:transparencia-da-janela", { detail: false }));
  });
  await expect(page.getByRole("alert").filter({ hasText: "Sem resposta" })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.hasAttribute("data-mc-sem-transparencia")),
    )
    .toBe(false);
});

test("a busca abre e focaliza a fala na transcrição do Mac", async ({ page }) => {
  const documento = "00000000-0000-4000-8000-000000000001";
  const fala = "00000000-0000-4000-8000-000000000002";
  await page.goto("/");
  await lido(page);
  await page.evaluate(
    ({ documento, fala }) => {
      type Pedido = { type: string; name?: string };
      const ponte = (
        window as unknown as {
          webkit: { messageHandlers: { ponte: { postMessage(pedido: Pedido): Promise<unknown> } } };
        }
      ).webkit.messageHandlers.ponte;
      const enviar = ponte.postMessage.bind(ponte);
      const speakers = [{ id: "s1", label: "Pessoa sintética", labelStatus: "confirmed" }];
      ponte.postMessage = (pedido) => {
        if (pedido.type !== "consultar") return enviar(pedido);
        const data =
          pedido.name === "buscar"
            ? {
                grupos: [
                  {
                    tipo: "fala_reuniao",
                    nome: "Trechos de reunião",
                    destino: { tela: "/drive", parametro: "transcricao" },
                    mais: false,
                    itens: [
                      {
                        id: fala,
                        documento,
                        titulo: [{ texto: "Reunião sintética", destaque: false }],
                        trecho: [{ texto: "custos", destaque: true }],
                        origem: "Pessoa sintética · 12:04",
                      },
                    ],
                  },
                ],
                desativados: [],
                preparando: false,
                incompleta: false,
              }
            : pedido.name === "detalheDaTranscricao"
              ? {
                  title: "Reunião sintética",
                  revision: 1,
                  startedAt: "2026-01-01T12:00:00Z",
                  durationMs: 800000,
                  speakers,
                }
              : pedido.name === "trechosDaTranscricao"
                ? {
                    revision: 1,
                    items: [
                      {
                        kind: "fala",
                        id: fala,
                        speakerId: "s1",
                        startMs: 724000,
                        endMs: 726000,
                        text: "custos lado a lado",
                        flags: [],
                        part: 0,
                        parts: 1,
                      },
                    ],
                    nextOffset: null,
                  }
                : null;
        return data
          ? Promise.resolve({ contract: "ponte-mac/v1", ok: true, data })
          : enviar(pedido);
      };
    },
    { documento, fala },
  );
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByRole("combobox", { name: "Buscar no aplicativo" }).fill("custos");
  await expect(page.getByRole("option", { name: /Reunião sintética/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Reunião sintética" })).toBeVisible();
  await expect(page.locator(`#fala-${fala}`)).toBeFocused();
});

for (const [caso, codigo, frase] of [
  [
    "o serviço responde com erro",
    "indisponivel",
    "Não foi possível concluir agora. Tente de novo.",
  ],
  ["o serviço não responde", "sem_resposta", "Serviço deste Mac parado."],
] as const) {
  test(`com o serviço neste Mac, quando ${caso}, o aviso diz o que houve`, async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(globalThis, "__servicoDesteMac", { value: true }),
    );
    await page.goto("/ajustes/aparencia");
    const tema = page.getByRole("combobox", { name: "Tema" });
    await expect(tema).toBeEnabled();
    await page.evaluate((code) => {
      const ponte = (
        window as unknown as {
          webkit: {
            messageHandlers: {
              ponte: { postMessage(mensagem: { type: string }): Promise<unknown> };
            };
          };
        }
      ).webkit.messageHandlers.ponte;
      const enviar = ponte.postMessage.bind(ponte);
      ponte.postMessage = (mensagem) =>
        mensagem.type === "enviar"
          ? Promise.resolve({
              contract: "ponte-mac/v1",
              ok: false,
              error: { code, message: "Falha sintética." },
            })
          : enviar(mensagem);
    }, codigo);

    await tema.selectOption("grafite");

    await expect(page.locator("section.conta-aparencia").getByRole("alert")).toContainText(frase);
    if (codigo === "indisponivel")
      await expect(page.getByText("Serviço deste Mac parado")).toHaveCount(0);
  });
}

/** As leituras da janela do Timbro, respondidas como o serviço. A pergunta livre não chega. */
async function comTimbroSimulado(page: Page) {
  await page.evaluate(() => {
    const ponte = (
      window as unknown as {
        webkit: {
          messageHandlers: {
            ponte: { postMessage(mensagem: { type: string; name?: string }): Promise<unknown> };
          };
        };
      }
    ).webkit.messageHandlers.ponte;
    const enviar = ponte.postMessage.bind(ponte);
    const respostas: Record<string, unknown> = {
      ajustesDeIa: {
        status: "disponivel",
        policy: null,
        provider: "Fornecedor sintético",
        retention: null,
        renews_at: null,
        timezone: "America/Sao_Paulo",
        sources: [],
      },
      respostaProntaDeHoje: {
        situacao: "encontrada",
        fonte: "Tarefas",
        total: 1,
        registros: [
          {
            id: "01900000-0000-7000-8000-000000000001",
            titulo: "Revisar o relatório sintético",
            destino: "/tarefas",
            hora: "11:00",
          },
        ],
      },
    };
    ponte.postMessage = (mensagem) => {
      const data = mensagem.type === "consultar" ? respostas[mensagem.name ?? ""] : undefined;
      if (data) return Promise.resolve({ contract: "ponte-mac/v1", ok: true, data });
      if (mensagem.name === "perguntaLivre")
        return Promise.resolve({
          contract: "ponte-mac/v1",
          ok: false,
          error: { code: "sem_internet", message: "Sem internet." },
        });
      return enviar(mensagem);
    };
  });
}

test("o Timbro abre no app e responde pelo serviço", async ({ page }) => {
  await page.goto("/tarefas");
  await comTimbroSimulado(page);

  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  await janela.getByRole("button", { name: "O que falta fazer hoje?" }).click();

  await expect(janela).toContainText("Você tem 1 tarefa em aberto.");
  await expect(janela.getByRole("link", { name: "Revisar o relatório sintético" })).toBeVisible();
});

test("com o serviço deste Mac parado, o Timbro diz isso e guarda a pergunta", async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(globalThis, "__servicoDesteMac", { value: true }),
  );
  await page.goto("/tarefas");
  await comTimbroSimulado(page);
  await page.getByRole("button", { name: "Perguntar ao Timbro" }).click();
  const janela = page.getByRole("dialog", { name: "Timbro" });
  const pergunta = janela.getByRole("textbox", { name: "Sua pergunta" });
  await pergunta.fill("O que vence amanhã?");

  await janela.getByRole("button", { name: "Perguntar", exact: true }).click();
  await expect(janela.getByRole("alert")).toContainText("Serviço deste Mac parado.");
  await janela.getByRole("button", { name: "Outra pergunta" }).click();

  await expect(pergunta).toHaveValue("O que vence amanhã?");
});

test("confirmar o e-mail: o app abre o navegador, diz onde está a caixa e o aviso sai ao voltar", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(globalThis, "__servicoDesteMac", { value: true }),
  );
  await page.goto("/?acesso=conectado");
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await expect(aviso.getByText("no navegador, em Meu perfil")).toBeVisible();
  await expect(aviso.getByText("caixa de e-mail desta máquina")).toBeVisible();

  await aviso.getByRole("button", { name: "Confirmar no navegador" }).click();
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).toContain(
    "abrirConfirmacaoDeEmail",
  );

  // Confirmado no navegador: a janela volta ao foco e o aviso sai sem a pessoa fazer nada.
  await page.evaluate(() => {
    type Mensagem = { type: string; name?: string };
    type Ponte = { postMessage(mensagem: Mensagem): Promise<{ data?: object }> };
    const { ponte } = (window as unknown as { webkit: { messageHandlers: { ponte: Ponte } } })
      .webkit.messageHandlers;
    const pedir = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (mensagem) => {
      const resposta = await pedir(mensagem);
      return mensagem.type === "consultar" && mensagem.name === "minhaConta"
        ? { ...resposta, data: { ...resposta.data, emailConfirmado: true } }
        : resposta;
    };
    window.dispatchEvent(new Event("focus"));
  });
  await expect(aviso).toHaveCount(0);
});

test("serviço sem envio de e-mail: o aviso não manda confirmar no navegador", async ({ page }) => {
  await page.goto("/?acesso=conectado&envio=desligado");
  const aviso = page.getByRole("region", { name: "E-mail não confirmado" });
  await expect(aviso).toContainText("Ainda não enviamos e-mail.");
  await expect(aviso.getByRole("button", { name: "Confirmar no navegador" })).toHaveCount(0);
  await expect(aviso.getByText("no navegador, em Meu perfil")).toHaveCount(0);
});

const PERMISSAO_DO_CLICKUP = {
  id: "consultar_tarefas",
  nome: "Consultar tarefas atribuídas a mim",
};
const CLICKUP = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Tarefas atribuídas a mim",
  icone: "plug",
  entrada: "chave",
  permissoes: [PERMISSAO_DO_CLICKUP],
};
const CONTA_DO_CLICKUP = {
  ...CLICKUP,
  id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a41",
  version: 1,
  rotulo: "Conta sintética 1",
  situacao: "conectado",
  motivo: null,
  acesso: "consultar",
  permissoes: [{ ...PERMISSAO_DO_CLICKUP, concedida: true }],
  conectadaEm: "2026-12-27T15:00:00.000Z",
  atualizadaEm: null,
};
const item = (kind: string, id: string, external_id: string, name: string) => ({
  id: `0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a${id}`,
  workspace_id: "9001",
  kind,
  external_id,
  space_id: kind === "workspace" ? "" : "s1",
  name,
  selected: kind !== "workspace",
  loaded_at: "2026-12-27T15:00:00.000Z",
  version: 1,
});
const CATALOGO = {
  itens: [
    item("workspace", "42", "9001", "Área sintética"),
    item("space", "43", "s1", "Espaço sintético"),
    item("list", "44", "l1", "Lista sintética"),
  ],
  situacoes: [],
  cargas: [],
  perdas: 0,
  descobrindo: false,
  esperando: false,
  semResposta: false,
  falhou: false,
};

type JanelaDasContas = Window & {
  contasSinteticas: object[];
  comandosSinteticos: string[];
  mudancasSinteticas: unknown[];
  chavesSinteticas: unknown[];
  semInternetNaChave?: boolean;
};
const CHAVE_SINTETICA = "pk_0000000_SINTETICAFALSA0000000000";
const CONECTAR = "Conectar e trazer minhas tarefas";

/** O serviço deste caso: o ClickUp por chave, as contas que o teste puser e o que foi pedido. */
async function comClickUpNoServico(page: Page, catalogo: object = CATALOGO) {
  // A troca só vale depois da primeira leitura: com ela em voo, a releitura pega carona na antiga.
  if (new URL(page.url()).pathname === "/ajustes/conexoes")
    await expect(page.getByText(/é feita no navegador/).first()).toBeVisible();
  await page.evaluate(
    ({ servico, conta, catalogo }) => {
      type Mensagem = {
        type: string;
        name?: string;
        input?: unknown;
        operation?: {
          command: string;
          operation_id: string;
          entity_id: string;
          changes: unknown;
        };
      };
      type Ponte = { postMessage(mensagem: Mensagem): Promise<unknown> };
      const janela = window as unknown as JanelaDasContas & {
        webkit: { messageHandlers: { ponte: Ponte } };
      };
      janela.contasSinteticas = [];
      janela.comandosSinteticos = [];
      janela.mudancasSinteticas = [];
      janela.chavesSinteticas = [];
      const { ponte } = janela.webkit.messageHandlers;
      const pedir = ponte.postMessage.bind(ponte);
      const feito = { contract: "ponte-mac/v1", ok: true };
      ponte.postMessage = async (mensagem) => {
        if (mensagem.type === "consultar" && mensagem.name === "contasConectadas") {
          const conexoes = janela.contasSinteticas;
          return { ...feito, data: { servicos: [servico], conexoes, conectando: [] } };
        }
        if (mensagem.type === "consultar" && mensagem.name === "catalogoClickUp")
          return { ...feito, data: catalogo };
        if (mensagem.type === "conectarPorChave") {
          if (janela.semInternetNaChave)
            return {
              contract: "ponte-mac/v1",
              ok: false,
              error: { code: "sem_internet", message: "Essa ação precisa de internet." },
            };
          janela.chavesSinteticas.push(mensagem.input);
          janela.contasSinteticas = [conta];
          const data = { situacao: "conectada", conexao: conta.id, rotulo: conta.rotulo };
          return { ...feito, data };
        }
        const operacao = mensagem.operation;
        if (mensagem.type !== "enviar" || !operacao) return pedir(mensagem);
        janela.comandosSinteticos.push(operacao.command);
        janela.mudancasSinteticas.push(operacao.changes);
        const { operation_id, entity_id } = operacao;
        const receipt = { operation_id, entity_id, result: "applied", code: null, message: null };
        return { ...feito, receipt: { ...receipt, version: 2 } };
      };
      window.dispatchEvent(new Event("focus"));
    },
    { servico: CLICKUP, conta: CONTA_DO_CLICKUP, catalogo },
  );
}
const vezesQueAbriuONavegador = (page: Page) =>
  page.evaluate(
    () => window.ponteSimulada.pedidos.filter((tipo) => tipo === "abrirConexoes").length,
  );
const comandos = (page: Page) =>
  page.evaluate(() => (window as unknown as JanelaDasContas).comandosSinteticos);
const chavesEnviadas = (page: Page) =>
  page.evaluate(() => (window as unknown as JanelaDasContas).chavesSinteticas);
const ligarContaSintetica = (page: Page) =>
  page.evaluate((conta) => {
    (window as unknown as JanelaDasContas).contasSinteticas = [conta];
    window.dispatchEvent(new Event("focus"));
  }, CONTA_DO_CLICKUP);
const campoDaChave = (page: Page) =>
  page.getByRole("dialog").getByLabel("Chave do ClickUp", { exact: true });

async function abrirOCampoDaChave(page: Page) {
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ClickUp", exact: true }).click();
}

test("ClickUp no app: um campo e um botão ligam a conta, sem abrir o navegador", async ({
  page,
}) => {
  await page.goto("/ajustes/conexoes");
  await comClickUpNoServico(page);
  await expect(page.getByText(/é feita no navegador/)).toHaveCount(0);

  await abrirOCampoDaChave(page);
  await campoDaChave(page).fill(CHAVE_SINTETICA);
  await page.getByRole("dialog").getByRole("button", { name: CONECTAR, exact: true }).click();

  const janela = page.getByRole("dialog", { name: "ClickUp" });
  await expect(janela.getByRole("button", { name: "Trocar chave" })).toBeVisible();
  expect(await chavesEnviadas(page)).toEqual([
    { servico: "clickup", chave: CHAVE_SINTETICA, permissoes: ["consultar_tarefas"], trazer: true },
  ]);
  expect(await vezesQueAbriuONavegador(page)).toBe(0);
  // Depois de enviada, a chave não fica na página, no endereço nem no armazenamento dela.
  expect(await page.content()).not.toContain("SINTETICAFALSA");
  expect(page.url()).not.toContain("SINTETICAFALSA");
  expect(
    await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])),
  ).not.toContain("SINTETICAFALSA");
});

test("ClickUp no app: sem internet, diz o que conferir e deixa o que foi colado", async ({
  page,
}) => {
  await page.goto("/ajustes/conexoes");
  await comClickUpNoServico(page);
  await page.evaluate(() => {
    (window as unknown as JanelaDasContas).semInternetNaChave = true;
  });

  await abrirOCampoDaChave(page);
  await campoDaChave(page).fill(CHAVE_SINTETICA);
  await page.getByRole("dialog").getByRole("button", { name: CONECTAR, exact: true }).click();

  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("internet");
  await expect(campoDaChave(page)).toHaveValue(CHAVE_SINTETICA);
  expect(await chavesEnviadas(page)).toEqual([]);
});

test("ClickUp no app: a primeira configuração leva direto ao campo da chave", async ({ page }) => {
  await page.goto("/primeiro-acesso?configuracao=nova");
  await comClickUpNoServico(page);
  await page.getByRole("button", { name: "Vamos começar", exact: true }).click();
  await page.getByRole("button", { name: "Usar só o nome", exact: true }).click();
  await page.getByRole("button", { name: "Decidir depois", exact: true }).click();
  await page.getByRole("button", { name: /^ClickUp/ }).click();

  await expect(campoDaChave(page)).toBeVisible();
  await expect(page).toHaveURL(/\/ajustes\/conexoes$/);
  expect(await vezesQueAbriuONavegador(page)).toBe(0);
});

test("ClickUp no app: a conta ligada no site aparece ao voltar", async ({ page }) => {
  await page.goto("/ajustes/conexoes");
  await comClickUpNoServico(page);
  await expect(page.getByText("Nenhum serviço conectado.")).toBeVisible();

  await ligarContaSintetica(page);

  await expect(page.getByRole("button", { name: /ClickUp · Conta sintética 1/ })).toBeVisible();
});

test("ClickUp no app: a conta ligada é cuidada aqui, até a chave nova", async ({ page }) => {
  await page.goto("/ajustes/conexoes");
  await comClickUpNoServico(page);
  await ligarContaSintetica(page);
  await page.getByRole("button", { name: /ClickUp · Conta sintética 1/ }).click();
  const janela = page.getByRole("dialog", { name: "ClickUp" });

  await janela.getByRole("button", { name: "Atualizar agora" }).click();
  await expect.poll(() => comandos(page)).toContain("iniciarCargaClickUp");
  await janela.getByText("Filtrar por espaço ou lista").click();
  await janela.getByRole("checkbox", { name: "Lista sintética" }).click();
  await expect.poll(() => comandos(page)).toContain("escolherListaClickUp");
  await janela.getByRole("button", { name: "Trocar chave" }).click();
  await campoDaChave(page).fill(CHAVE_SINTETICA);
  await page.getByRole("dialog").getByRole("button", { name: "Trocar chave" }).click();
  // Trocar a chave não refaz a escolha: vai sem o pedido de trazer tudo.
  await expect
    .poll(() => chavesEnviadas(page))
    .toEqual([
      {
        servico: "clickup",
        chave: CHAVE_SINTETICA,
        permissoes: ["consultar_tarefas"],
        reconectar: CONTA_DO_CLICKUP.id,
      },
    ]);
  expect(await vezesQueAbriuONavegador(page)).toBe(0);
  await janela.getByRole("button", { name: "Desconectar", exact: true }).click();
  // A janela é a mesma, mas passa a se chamar pelo que pergunta.
  await page
    .getByRole("dialog", { name: "Desconectar serviço" })
    .getByRole("button", { name: "Confirmar desconexão" })
    .click();
  await expect.poll(() => comandos(page)).toContain("desconectarServico");
});

test("ClickUp no app: conta ligada sem escolha traz as tarefas com um botão", async ({ page }) => {
  await page.goto("/ajustes/conexoes");
  await comClickUpNoServico(page, { ...CATALOGO, itens: [] });
  await ligarContaSintetica(page);
  await page.getByRole("button", { name: /ClickUp · Conta sintética 1/ }).click();
  const janela = page.getByRole("dialog", { name: "ClickUp" });

  await janela.getByRole("button", { name: "Trazer minhas tarefas" }).click();

  await expect.poll(() => comandos(page)).toEqual(["descobrirClickUp"]);
  expect(
    await page.evaluate(() => (window as unknown as JanelaDasContas).mudancasSinteticas),
  ).toEqual([{ connection_id: { next: CONTA_DO_CLICKUP.id }, trazer: { next: true } }]);
});

test("busca: com o Enter antes da resposta, o endereço de fora abre no Enter seguinte", async ({
  page,
}) => {
  await page.goto("/?acesso=conectado");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const janela = page.getByRole("dialog", { name: /^Buscar no / });
  await page.evaluate(() => {
    type Mensagem = { type: string; name?: string };
    type Ponte = { postMessage(mensagem: Mensagem): Promise<unknown> };
    const janela = window as unknown as {
      webkit: { messageHandlers: { ponte: Ponte } };
      soltarBusca?: () => void;
    };
    const { ponte } = janela.webkit.messageHandlers;
    const pedir = ponte.postMessage.bind(ponte);
    const solta = new Promise<void>((pronto) => {
      janela.soltarBusca = pronto;
    });
    const achado = {
      grupos: [
        {
          tipo: "arquivo_google",
          nome: "Arquivos do Google Drive",
          destino: { tela: "/arquivos", parametro: "arquivo" },
          mais: false,
          itens: [
            {
              id: "00000000-0000-4000-8000-000000000001",
              endereco: "https://exemplo.invalid/documento",
              titulo: [{ texto: "Documento sintético", destaque: false }],
              trecho: [],
              origem: null,
            },
          ],
        },
      ],
      desativados: [],
      preparando: false,
      incompleta: false,
    };
    ponte.postMessage = async (mensagem) => {
      if (mensagem.type !== "consultar" || mensagem.name !== "buscar") return pedir(mensagem);
      await solta;
      return { contract: "ponte-mac/v1", ok: true, data: achado };
    };
  });
  const abertas: string[] = [];
  page.on("popup", (nova) => abertas.push(nova.url()));

  await page.getByRole("combobox", { name: "Buscar no aplicativo" }).fill("documento");
  await page.keyboard.press("Enter");
  await page.evaluate(() => (window as unknown as { soltarBusca(): void }).soltarBusca());

  // Nada abre sozinho: a janela fica, com o achado escolhido, e diz o que fazer.
  await expect(janela.getByRole("option", { name: /Documento sintético/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(janela.getByText("Aperte Enter de novo para abrir.").first()).toBeVisible();
  expect(abertas).toEqual([]);

  const nova = page.waitForEvent("popup");
  await page.keyboard.press("Enter");
  await nova;
  await expect(janela).toBeHidden();
});
