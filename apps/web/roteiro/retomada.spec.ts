/** Recarregar entre salvar e confirmar, na janela Nova tarefa. Roda nas duas cascas. */
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { type Casca, criarConta, entrar, expect, test } from "./casca.ts";
import { atrasarEnvio, COMANDOS, envios, guardado } from "./envios.ts";

const TITULO = "Enviar a proposta para a Ana";

const bloco = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Tarefas de hoje" }) });
const linhas = (page: Page) => bloco(page).getByRole("listitem");
const nova = (page: Page) => page.getByRole("dialog", { name: "Nova tarefa" });
const salva = (page: Page) => page.getByRole("dialog", { name: "Tarefa salva" });
const campo = (page: Page) => nova(page).getByLabel("O que você precisa fazer?");
const salvar = (page: Page) => nova(page).getByRole("button", { name: "Salvar tarefa" }).click();
const voltar = async (page: Page) => {
  await page.getByRole("button", { name: "Voltar ao painel" }).click();
  await expect(salva(page)).toBeHidden();
};

async function escrever(page: Page, titulo = TITULO) {
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await campo(page).fill(titulo);
}

/** O envio chega, a resposta se perde e a pessoa recarrega. */
async function perderERecarregar(page: Page, app: Casca) {
  await escrever(page);
  await app.perderProximaResposta();
  await salvar(page);
  await expect(nova(page).getByRole("alert")).toBeVisible();
  await page.reload();
}

/** O envio não chega, e a pessoa recarrega. */
async function naoChegarERecarregar(page: Page, app: Casca) {
  await escrever(page);
  const soltar = await app.segurarEnvio();
  await salvar(page);
  await soltar("sem_chegar");
  await expect(nova(page).getByRole("alert")).toBeVisible();
  await page.reload();
}

const AVISO = `Sua tarefa ‘${TITULO}’ já foi salva.`;
const aviso = (page: Page) => nova(page).getByRole("alert");

/** Do fim de "Hoje · Tarefa pessoal" ao divisor do rodapé, sem contar a animação da janela. */
const vaoAteORodape = (page: Page) =>
  nova(page).evaluate((janela) => {
    const linha = janela.querySelector<HTMLElement>(".tarefa-contexto");
    const rodape = janela.querySelector<HTMLElement>(".dialogo-rodape");
    return linha && rodape ? rodape.offsetTop - (linha.offsetTop + linha.offsetHeight) : null;
  });

/** O envio chega, a resposta se perde, e a pergunta depois de recarregar fica sem resposta. */
async function perderERecarregarSemSaber(page: Page, app: Casca) {
  await escrever(page);
  await app.perderProximaResposta();
  await salvar(page);
  await expect(nova(page).getByRole("alert")).toBeVisible();
  const responder = await app.segurarPergunta();
  await page.reload();
  return responder;
}

/** Na lista, uma linha para cada título, na ordem em que nasceram. */
async function ficam(page: Page, ...titulos: string[]) {
  await voltar(page);
  await page.reload();
  await expect(linhas(page)).toHaveCount(titulos.length);
  await expect(linhas(page)).toContainText(titulos);
}

test.describe("quem escreve antes de a tela saber do envio antigo", () => {
  test("com outro título, é avisado, e vira outra tarefa", async ({ page, app }) => {
    await app.abrir();
    const responder = await perderERecarregarSemSaber(page, app);
    await escrever(page, "Ligar para o Davi");
    const vao = await vaoAteORodape(page);
    await responder();

    await expect(aviso(page)).toHaveText(AVISO);
    // O aviso aumenta a janela: a última linha do corpo não encosta no divisor.
    expect(await vaoAteORodape(page)).toBe(vao);
    await expect(campo(page)).toHaveValue("Ligar para o Davi");
    await salvar(page);
    await expect(salva(page)).toContainText("Ligar para o Davi");
    await ficam(page, TITULO, "Ligar para o Davi");
  });

  test("com o mesmo título, sem contar as pontas, fica confirmado", async ({ page, app }) => {
    await app.abrir();
    const responder = await perderERecarregarSemSaber(page, app);
    await escrever(page, `  ${TITULO} `);
    await responder();

    await expect(salva(page)).toContainText(`${TITULO} · Hoje`);
    await ficam(page, TITULO);
  });

  test("uma letra antes da resposta não vira segunda tarefa", async ({ page, app }) => {
    await app.abrir();
    const responder = await perderERecarregarSemSaber(page, app);
    await escrever(page, "E");
    await responder();
    await expect(aviso(page)).toHaveText(AVISO);

    await campo(page).fill(TITULO);
    await salvar(page);
    await expect(salva(page)).toContainText(TITULO);
    await ficam(page, TITULO);
  });

  test("salvar antes da resposta espera por ela, e não troca texto", async ({ page, app }) => {
    await app.abrir();
    const responder = await perderERecarregarSemSaber(page, app);
    await escrever(page, "Ligar para o Davi");
    await salvar(page);
    const botao = nova(page).getByRole("button", { name: "Salvar tarefa" });
    await expect(botao).toHaveAttribute("aria-busy", "true");

    await responder();

    // Para antes de gravar: a pessoa lê o aviso e decide.
    await expect(aviso(page)).toHaveText(AVISO);
    await expect(botao).not.toHaveAttribute("aria-busy");
    await salvar(page);
    await expect(salva(page)).toContainText("Ligar para o Davi");
    await ficam(page, TITULO, "Ligar para o Davi");
  });

  test("salvar o mesmo título antes da resposta deixa uma", async ({ page, app }) => {
    await app.abrir();
    const responder = await perderERecarregarSemSaber(page, app);
    await escrever(page);
    await salvar(page);
    await responder();

    await expect(salva(page)).toContainText(TITULO);
    await ficam(page, TITULO);
  });
});

test("o que chegou antes de recarregar é confirmado, e fica uma tarefa", async ({ page, app }) => {
  await app.abrir();
  await perderERecarregar(page, app);

  await expect(salva(page)).toContainText(`${TITULO} · Hoje`);
  expect(await guardado(page)).toBeNull();
  await voltar(page);
  await expect(linhas(page)).toHaveCount(1);
  await page.reload();
  await expect(linhas(page)).toHaveCount(1);
  await expect(salva(page)).toBeHidden();
});

test("o que não chegou fica só em identificadores, e salvar de novo deixa uma", async ({
  page,
  app,
  casca,
}) => {
  await app.abrir();
  const enviados = envios(page);
  await naoChegarERecarregar(page, app);

  const noNavegador = JSON.parse((await guardado(page)) ?? "null");
  expect(Object.keys(noNavegador)).toEqual(["tarefa"]);
  expect(JSON.stringify(noNavegador)).not.toContain("proposta");
  await expect(bloco(page)).toContainText("Nenhuma tarefa para hoje.");

  await escrever(page);
  await salvar(page);
  await expect(salva(page)).toBeVisible();
  expect(await guardado(page)).toBeNull();
  await voltar(page);
  await expect(linhas(page)).toHaveCount(1);
  if (casca === "next") {
    expect(enviados).toHaveLength(2);
    expect(enviados[1]?.entity_id).toBe(enviados[0]?.entity_id);
  }
});

test("fechar a janela por Cancelar não deixa nada guardado", async ({ page, app }) => {
  await app.abrir();
  await escrever(page);
  await app.perderProximaResposta();
  await salvar(page);
  await expect(nova(page).getByRole("alert")).toBeVisible();
  expect(await guardado(page)).not.toBeNull();

  await nova(page).getByRole("button", { name: "Cancelar" }).click();

  // O evento de fechar chega um instante depois de a janela sumir.
  await expect.poll(() => guardado(page)).toBeNull();
});

test.describe("só no Next: conta, aba duplicada e envio atrasado", () => {
  test.skip(({ casca }) => casca !== "next", "Precisa do serviço.");

  test("entrar com outra conta na mesma aba apaga os identificadores", async ({ page, app }) => {
    await app.abrir();
    await naoChegarERecarregar(page, app);
    expect(await guardado(page)).not.toBeNull();

    await entrar(page, await criarConta());

    await expect.poll(() => guardado(page)).toBeNull();
    await expect(salva(page)).toBeHidden();
  });

  test("o que fica no navegador não diz de quem é", async ({ page, app }) => {
    const pessoa = await criarConta();
    await entrar(page, pessoa);
    await naoChegarERecarregar(page, app);

    const tudo = await page.evaluate(() =>
      JSON.stringify([{ ...sessionStorage }, { ...localStorage }, location.href, history.state]),
    );
    expect(tudo).toContain("tarefa");
    expect(tudo).not.toContain(pessoa.titular);
  });

  test("o guardado no formato antigo, com a conta, é apagado ao ser lido", async ({ page }) => {
    const pessoa = await criarConta();
    await entrar(page, pessoa);
    await page.evaluate((conta) => {
      const tarefa = "019cf6f2-4b00-7654-b222-000000000001";
      sessionStorage.setItem("tarefas.envio", JSON.stringify({ conta, tarefa }));
    }, pessoa.titular);

    await page.reload();

    await expect.poll(() => guardado(page)).toBeNull();
  });

  for (const caminho of ["/entrar", "/criar-conta"]) {
    test(`a página ${caminho} apaga o que houver`, async ({ page }) => {
      await page.goto("/termos");
      await page.evaluate(() => {
        const tarefa = "019cf6f2-4b00-7654-b222-000000000002";
        sessionStorage.setItem("tarefas.envio", JSON.stringify({ tarefa }));
      });

      await page.goto(caminho);

      await expect.poll(() => guardado(page)).toBeNull();
    });
  }

  test("outra conta que entra por outra aba não vê nada, e a tarefa dela é só dela", async ({
    page,
    app,
    context,
  }) => {
    const [a, b] = [await criarConta(), await criarConta()];
    await entrar(page, a);
    await naoChegarERecarregar(page, app);
    const doEnvio = await guardado(page);
    await page.request.post("/api/sair", {
      headers: { origin: new URL(page.url()).origin },
      form: { conta: a.titular },
    });
    await entrar(await context.newPage(), b);

    await page.reload();

    await expect(bloco(page)).toContainText("Nenhuma tarefa para hoje.");
    await expect(salva(page)).toBeHidden();
    // O envio de A ainda pode chegar, e o identificador é o que evita a tarefa em dobro.
    expect(await guardado(page)).toBe(doEnvio);
    await escrever(page, "Escrita por B");
    await salvar(page);
    await expect(salva(page)).toBeVisible();
    await voltar(page);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page)).toContainText("Escrita por B");
  });

  test("duas abas com o mesmo armazém não transformam duas tarefas em uma", async ({
    page,
    app,
    context,
  }) => {
    await app.abrir();
    await escrever(page, "Da primeira aba");
    await page.route(COMANDOS, (rota) => rota.abort("connectionfailed"), { times: 1 });
    await salvar(page);
    await expect(nova(page).getByRole("alert")).toBeVisible();
    const copiado = await guardado(page);
    expect(copiado).not.toBeNull();

    // Duplicar a aba copia o armazém dela.
    const copia = await context.newPage();
    await copia.addInitScript((valor) => {
      if (!sessionStorage.getItem("copiado")) {
        sessionStorage.setItem("copiado", "sim");
        sessionStorage.setItem("tarefas.envio", valor);
      }
    }, copiado ?? "");
    await copia.goto(ENDERECOS.painel);
    await expect.poll(() => guardado(copia)).toBeNull();
    await escrever(copia, "Da aba duplicada");
    await salvar(copia);
    await expect(salva(copia)).toBeVisible();

    await salvar(page);
    await expect(salva(page)).toBeVisible();
    await page.reload();

    await expect(linhas(page)).toContainText(["Da primeira aba", "Da aba duplicada"], {
      useInnerText: true,
    });
    await expect(linhas(page)).toHaveCount(2);
  });

  test("o envio antigo que chega depois do novo não troca o texto", async ({ page, app }) => {
    await app.abrir();
    await escrever(page, "Texto velho");
    const chegar = await atrasarEnvio(page);
    await salvar(page);
    await expect(nova(page).getByRole("alert")).toBeVisible();
    await page.reload();
    await escrever(page, "Texto novo");
    await salvar(page);
    await expect(salva(page)).toBeVisible();

    expect(await chegar()).toBe("rejected");
    await page.reload();

    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page)).toContainText("Texto novo");
  });

  /** A tela pergunta, não acha, e o envio antigo chega antes de a pessoa salvar. */
  async function antigoChegaDepoisDaPergunta(page: Page, app: Casca, depois: string) {
    await app.abrir();
    await escrever(page, "Texto velho");
    const chegar = await atrasarEnvio(page);
    await salvar(page);
    await expect(nova(page).getByRole("alert")).toBeVisible();
    await page.reload();
    // A janela abre e o texto é escrito antes de o envio antigo chegar.
    await escrever(page, depois);
    expect(await chegar()).toBe("applied");
    await salvar(page);
    return chegar;
  }

  test("o antigo que chega antes do novo não é trocado sem aviso", async ({ page, app }) => {
    const enviados = envios(page);
    const chegar = await antigoChegaDepoisDaPergunta(page, app, "Texto novo");

    await expect(nova(page).getByRole("alert")).toHaveText(
      "Sua tarefa ‘Texto velho’ já foi salva.",
    );
    await expect(campo(page)).toHaveValue("Texto novo");
    await salvar(page);
    await expect(salva(page)).toContainText("Texto novo");
    // Repetido, o antigo devolve o mesmo recibo e não grava nada.
    expect(await chegar()).toBe("applied");
    await ficam(page, "Texto velho", "Texto novo");
    expect(enviados.map((envio) => envio.command)).toEqual(Array(3).fill("criarTarefa"));
    expect(new Set(enviados.map((envio) => envio.entity_id)).size).toBe(2);
  });

  test("o antigo com o mesmo título, chegando antes do novo, fica confirmado", async ({
    page,
    app,
  }) => {
    await antigoChegaDepoisDaPergunta(page, app, "Texto velho");

    await expect(salva(page)).toContainText("Texto velho");
    await ficam(page, "Texto velho");
  });
});
