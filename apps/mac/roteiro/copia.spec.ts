import { expect, type Page, test } from "@playwright/test";

test("O Mac lê a cópia de Hoje e da Lista durante a queda e volta ao serviço", async ({ page }) => {
  await page.goto("/?semInternet=sim&hora=2026-03-16T14:00:00.000Z");
  await expect(
    page.locator(".tarefas-de-hoje").getByText("Tarefa guardada neste Mac"),
  ).toBeVisible();
  await expect(page.locator(".seu-dia").getByText("Tarefa guardada neste Mac")).toBeVisible();
  await expect(
    page.getByText(
      /Dados de .*Você pode consultar as tarefas\. Para criar ou editar, conecte-se à internet/,
    ),
  ).toBeVisible();
  await expect(page.getByText("Disponível sem internet", { exact: true })).toBeVisible();
  const adicionar = page.getByRole("button", { name: "Adicionar tarefa", exact: true }).first();
  await expect(adicionar).toBeDisabled();
  await expect(adicionar).toHaveAccessibleDescription("É preciso internet para salvar.");
  await page.locator('#menu-destinos a[href="/tarefas"]').click();
  await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeVisible();
  const nova = page.getByRole("button", { name: "Nova tarefa", exact: true });
  await expect(nova).toBeDisabled();
  await expect(nova).toHaveAccessibleDescription("É preciso internet para salvar.");
  await page.getByRole("button", { name: "Tarefa guardada neste Mac", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Detalhes da tarefa", exact: true }),
  ).toBeVisible();
  const salvar = page.getByRole("button", { name: "Salvar", exact: true });
  await expect(salvar).toBeDisabled();
  await expect(salvar).toHaveAccessibleDescription("É preciso internet para salvar.");
  await page.getByRole("button", { name: "Fechar", exact: true }).click();

  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("Tarefa guardada neste Mac")).toHaveCount(0);
  await expect(page.getByText(/Dados de /)).toHaveCount(0);
});

test("o Mac lê a cópia com a hora do serviço e retira o horário na volta da rede", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-03-16T23:50:00Z"));
  await page.goto("/?semInternet=sim&hora=2026-03-16T21:00:00.000Z");
  const bloco = page.locator(".bloco-registrado").filter({ hasText: "Tarefas de hoje" });
  await expect(bloco.getByText("Dados de 18:00", { exact: true })).toBeVisible();
  await expect(bloco.getByText(/Atualizado às/)).toHaveCount(0);

  await page.clock.setFixedTime(new Date("2026-03-17T01:05:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(bloco.getByText("Dados de 18:00", { exact: true })).toBeVisible();
  await expect(bloco.getByText(/Atualizado às/)).toHaveCount(0);

  await page.evaluate(() => {
    window.ponteSimulada.horaDoServico = "2026-03-16T22:10:00.000Z";
    window.ponteSimulada.semInternet = false;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(bloco.getByText("Tarefa guardada neste Mac")).toHaveCount(0);
  await expect(bloco.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await expect(bloco.getByText(/Atualizado às/)).toHaveCount(0);
  await expect(bloco.getByText(/Dados de /)).toHaveCount(0);
});

test("o Mac só lê a cópia depois de o serviço confirmar o aceite", async ({ page }) => {
  await page.goto("/?acesso=conectado&aceite=pendente");
  const aceite = page.getByRole("heading", { name: "Há um texto novo para aceitar" });
  const conferir = page.getByRole("button", { name: "Já aceitei" });
  await expect(aceite).toBeVisible();

  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
  });
  await conferir.click();
  await expect(page.getByText("É preciso internet para conferir o aceite.")).toBeVisible();
  await expect(aceite).toBeVisible();
  await expect(
    page.locator(".tarefas-de-hoje").getByText("Tarefa guardada neste Mac"),
  ).toBeHidden();
  await expect(page.locator(".seu-dia").getByText("Tarefa guardada neste Mac")).toBeHidden();
  await expect(page.getByText("Tarefa guardada neste Mac").filter({ visible: true })).toHaveCount(
    0,
  );

  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
    window.ponteSimulada.aceitar();
  });
  await conferir.click();
  await expect(aceite).toBeHidden();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

async function segurarRecusaDoAceite(page: Page, quantidade = 1) {
  await page.goto("/?acesso=conectado&consumo=sim&aceite=pendente");
  await expect(page.getByRole("heading", { name: "Há um texto novo para aceitar" })).toBeVisible();
  const controle = await page.evaluateHandle((quantidade) => {
    const { webkit } = window as unknown as {
      webkit: { messageHandlers: { ponte: { postMessage(pedido: unknown): Promise<unknown> } } };
    };
    const ponte = webkit.messageHandlers.ponte;
    const original = ponte.postMessage;
    const esperas = Array.from({ length: quantidade }, () => Promise.withResolvers<void>());
    const respostas: boolean[] = [];
    const contagem = { consultas: 0, emCurso: 0, maximo: 0 };
    ponte.postMessage = async (pedido) => {
      const mensagem = pedido as { type: string; name?: string };
      if (mensagem.type !== "consultar" || mensagem.name !== "tarefasDeHoje")
        return original(pedido);
      const indice = contagem.consultas++;
      contagem.maximo = Math.max(contagem.maximo, ++contagem.emCurso);
      // A resposta já está decidida. Só a entrega ao app fica na espera.
      const resposta = await original(pedido);
      respostas[indice] = (resposta as { ok: boolean }).ok;
      if (esperas[indice]) await esperas[indice].promise;
      contagem.emCurso--;
      return resposta;
    };
    return { contagem, respostas, liberar: (indice = 0) => esperas[indice]?.resolve() };
  }, quantidade);
  await page.getByRole("button", { name: "Já aceitei" }).click();
  await expect.poll(() => controle.evaluate(({ respostas }) => respostas)).toEqual([false]);
  return controle;
}

test("o Mac lê a cópia só após reconferir o aceite ao voltar durante uma recusa", async ({
  page,
}) => {
  const controle = await segurarRecusaDoAceite(page);
  await page.evaluate(() => {
    window.ponteSimulada.aceitar();
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.locator(".casca-conteudo[data-coberta]")).toHaveCount(1);
  await controle.evaluate(({ liberar }) => liberar());
  await expect(page.locator(".casca-conteudo[data-coberta]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("o Mac não lê a cópia ao reconferir o aceite sem rede e reúne os pedidos numa só volta", async ({
  page,
}) => {
  const controle = await segurarRecusaDoAceite(page);
  // O foco, coberto acima, também atualiza o contador de Hoje no menu. Para contar só
  // as conferências, use a reconexão e dois cliques enquanto a primeira resposta espera.
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
    window.dispatchEvent(new Event("online"));
  });
  const conferir = page.getByRole("button", { name: "Já aceitei" });
  await conferir.click();
  await conferir.click();
  await controle.evaluate(({ liberar }) => liberar());
  await expect(page.getByText("É preciso internet para conferir o aceite.")).toBeVisible();
  await expect(page.locator(".casca-conteudo[data-coberta]")).toHaveCount(1);
  await expect(page.getByText("Tarefa guardada neste Mac")).toBeHidden();
  expect(await controle.evaluate(({ contagem }) => contagem)).toEqual({
    consultas: 2,
    emCurso: 0,
    maximo: 1,
  });
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).not.toContain("enviar");
});

test("o Mac lê a cópia só após reconferir o aceite se uma recusa do menu chega atrasada", async ({
  page,
}) => {
  const controle = await segurarRecusaDoAceite(page, 4);
  const respostas = () => controle.evaluate(({ respostas }) => respostas);
  const coberta = page.locator(".casca-conteudo[data-coberta]");
  // A volta pede outra conferência e atualiza o contador do menu em paralelo.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(respostas).toEqual([false, false]);
  await controle.evaluate(({ liberar }) => {
    window.ponteSimulada.aceitar();
    liberar(0);
  });
  await expect.poll(respostas).toEqual([false, false, true]);
  // Entregue a recusa do menu durante a segunda conferência. A resposta positiva
  // dessa conferência não basta para liberar a fila.
  await controle.evaluate(({ liberar }) => liberar(1));
  await expect(coberta).toHaveCount(1);
  await controle.evaluate(({ liberar }) => liberar(2));
  await expect.poll(respostas).toEqual([false, false, true, true]);
  await expect(coberta).toHaveCount(1);
  expect(await page.evaluate(() => window.ponteSimulada.pedidos)).not.toContain("enviar");
  await controle.evaluate(({ liberar }) => liberar(3));
  await expect(coberta).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
});

test("o Mac não lê a cópia nem descobre a sessão com recibo de envio anterior à recusa", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  await page.getByLabel("O que você precisa fazer?").fill("Tarefa com recibo atrasado");
  await page.evaluate(() => window.ponteSimulada.segurarProximoEnvio());
  await page.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.temEnvioSegurado())).toBe(true);

  await page.evaluate(() => {
    window.ponteSimulada.semSessao = true;
    window.dispatchEvent(new Event("focus"));
  });
  const sessao = page.getByText("A sessão acabou. Entre de novo para continuar.");
  await expect(sessao).toBeVisible();
  await page.evaluate(async () => {
    window.ponteSimulada.entregarEnvio();
    await new Promise<void>((passou) =>
      requestAnimationFrame(() => requestAnimationFrame(() => passou())),
    );
  });

  await expect(sessao).toBeVisible();
  await expect(
    page.locator(".tarefas-de-hoje").getByText("Tarefa com recibo atrasado", { exact: true }),
  ).toBeHidden();
  await expect(
    page.locator(".seu-dia").getByText("Tarefa com recibo atrasado", { exact: true }),
  ).toBeHidden();
  await expect(
    page.getByText("Tarefa com recibo atrasado", { exact: true }).filter({ visible: true }),
  ).toHaveCount(0);
  await page.evaluate(() => {
    window.ponteSimulada.semSessao = false;
  });
  await page.getByRole("button", { name: "Entrar pelo navegador" }).click();
  await expect(sessao).toBeHidden();
});

for (const caso of [
  { nome: "cópia pronta", situacao: null, titulo: "Disponível sem internet" },
  {
    nome: "recarga recusada",
    situacao: { situacao: "carregando", aviso: "copia_perdida" },
    titulo: "A cópia deste Mac foi perdida",
  },
  {
    nome: "chave bloqueada",
    situacao: { situacao: "chave_bloqueada" },
    titulo: "O macOS bloqueou a chave da cópia",
  },
  {
    nome: "disco cheio",
    situacao: { situacao: "sem_espaco" },
    titulo: "Sem espaço no Mac",
  },
]) {
  async function abrirSemRede(page: Page, consumo = false) {
    if (caso.situacao) {
      await page.addInitScript((situacao) => {
        let instalada: unknown;
        Object.defineProperty(window, "webkit", {
          configurable: true,
          get: () => instalada,
          set: (valor: {
            messageHandlers: { ponte: { postMessage: (pedido: unknown) => Promise<unknown> } };
          }) => {
            instalada = valor;
            const ponte = valor.messageHandlers.ponte;
            const original = ponte.postMessage;
            ponte.postMessage = (pedido: unknown) => {
              const mensagem = pedido as { type: string; action: string };
              if (mensagem.type === "copia" && window.ponteSimulada.semInternet) {
                if (mensagem.action === "situacao") {
                  return Promise.resolve({ contract: "ponte-mac/v1", ok: true, data: situacao });
                }
                return Promise.resolve({
                  contract: "ponte-mac/v1",
                  ok: false,
                  error: { code: "sem_internet", message: "Sem internet." },
                });
              }
              return original(pedido);
            };
          },
        });
      }, caso.situacao);
    }
    const parametros = consumo ? "&consumo=sim" : "";
    await page.goto(`/?semInternet=sim&hora=2026-03-16T14:00:00.000Z${parametros}`);
    await expect(page.getByText(caso.titulo, { exact: true })).toBeVisible();
  }

  test(`o Mac lê a cópia e percebe a rede voltar sozinho com ${caso.nome}`, async ({ page }) => {
    await page.clock.install();
    // A resposta boa pode chegar antes da sonda. Não espere os blocos aqui.
    await abrirSemRede(page);
    await page.evaluate(() => {
      window.ponteSimulada.semInternet = false;
    });

    await page.clock.runFor(4_000);

    await expect(page.getByText(caso.titulo, { exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Adicionar tarefa" }).first()).toBeEnabled();
    const consultas = () =>
      page.evaluate(
        () =>
          window.ponteSimulada.pedidos.filter(
            (tipo) => tipo === "consultar" || tipo === "consultarLote",
          ).length,
      );
    const aoVoltar = await consultas();
    await page.clock.runFor(35_000);
    expect(await consultas()).toBe(aoVoltar);
  });

  if (caso.situacao && caso.situacao.situacao !== "sem_espaco") continue;
  for (const modo of ["sonda", "foco"]) {
    test(`o Mac lê a cópia sem esconder o Painel na volta por ${modo} com ${caso.nome}`, async ({
      page,
    }) => {
      if (modo === "sonda") await page.clock.install();
      await abrirSemRede(page, true);
      const painel = page.locator(".painel:not(.painel-espera)");
      await expect(painel).toBeAttached();
      const leitura = await painel.evaluateHandle((original) => {
        let interrompida = false;
        const observar = new MutationObserver(() => {
          if (!original.isConnected || document.querySelector(".painel-espera"))
            interrompida = true;
        });
        observar.observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["class"],
        });
        window.ponteSimulada.semInternet = false;
        return () => {
          observar.disconnect();
          return original.isConnected && !interrompida;
        };
      });
      if (modo === "sonda") await page.clock.runFor(4_000);
      else await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByText(caso.titulo, { exact: true })).toBeHidden();
      await expect(painel.getByRole("button", { name: "Adicionar tarefa" }).first()).toBeEnabled();
      await expect(painel).toHaveClass(/panorama/);
      expect(await leitura.evaluate((continua) => continua())).toBe(true);
    });
  }
}

for (const fechar of [false, true]) {
  test(`o Mac lê a cópia com a fila ao ${fechar ? "fechar à força e reabrir" : "recarregar"} sem internet`, async ({
    page,
    context,
  }) => {
    const endereco = "/?consumo=sim&acesso=conectado&armazem=persistente";
    const titulo = "Criada sem rede";
    const podeSalvar = /Você pode criar, concluir e reabrir tarefas no Painel/;
    const noPainel = (aba: Page) => aba.locator(".tarefas-de-hoje li").filter({ hasText: titulo });
    const fila = (aba: Page) => aba.evaluate(() => window.ponteSimulada.tamanhoDaFila());
    await page.goto(endereco);
    const adicionar = page.getByRole("button", { name: "Adicionar tarefa", exact: true }).first();
    await expect(adicionar).toBeEnabled();
    await page.evaluate(() => {
      window.ponteSimulada.semInternet = true;
      window.dispatchEvent(new Event("focus"));
    });
    await expect(page.getByText(podeSalvar)).toBeVisible();
    await adicionar.click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    await janela.getByLabel("O que você precisa fazer?").fill(titulo);
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await page.getByRole("button", { name: "Voltar ao painel" }).click();
    await expect(noPainel(page)).toBeVisible();
    await expect.poll(() => fila(page)).toBe(1);

    if (fechar) await page.close({ runBeforeUnload: false });
    const app = fechar ? await context.newPage() : page;
    await app.goto(`${endereco}&semInternet=sim&segurarCopia`);
    // Só liberamos a resposta sem as pendências depois de a tela já conhecer a fila.
    await expect(app.getByText(podeSalvar)).toBeVisible();
    expect(await fila(app)).toBe(1);
    await app.evaluate(() => window.ponteSimulada.soltarCopia());
    const hoje = app.locator(".tarefas-de-hoje");
    await expect(hoje.getByRole("button", { name: "Adicionar tarefa" }).first()).toBeEnabled();
    await expect(hoje.locator("li")).toHaveCount(1);
    await expect(noPainel(app)).toBeVisible();

    const tarefas = app.locator('nav a[href="/tarefas"]').first();
    const item = app.getByRole("button", { name: titulo, exact: true });
    await tarefas.click();
    await expect(item).toHaveCount(1);
    await expect(item).toBeVisible();
    await app.evaluate(() => {
      window.ponteSimulada.semInternet = false;
      window.dispatchEvent(new Event("focus"));
    });
    await expect.poll(() => fila(app)).toBe(0);
    await expect(app.getByText(podeSalvar)).toHaveCount(0);
    await expect(item).toHaveCount(1);
    await expect(item).toBeVisible();
    await app.locator('nav a[href="/"]').first().click();
    await expect(noPainel(app)).toHaveCount(1);
    await expect(noPainel(app)).toBeVisible();
    expect(await app.evaluate(() => window.memoria.enviosPorNome.criarTarefa)).toBe(1);
  });
}

test("com internet e a chave trancada, Ajustes mostra o serviço e oferece abrir a chave", async ({
  page,
}) => {
  const falhas = page.getByText(/Não foi possível (carregar|ler)/);
  // O serviço simulado não responde a todos os blocos. A tranca não pode acrescentar nenhum aviso.
  await page.goto("/ajustes?consumo=sim&acesso=conectado");
  await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
  await page.waitForTimeout(1_500);
  const semTranca = await falhas.allTextContents();
  for (const aviso of semTranca) expect(aviso).not.toMatch(/perfi|menu|Painel/);
  await page.goto("/ajustes?consumo=sim&acesso=conectado&chave=trancada");
  await expect(page.getByRole("heading", { name: "Ajustes", exact: true })).toBeVisible();
  const abrir = page.getByRole("button", { name: "Abrir a chave", exact: true });
  await expect(abrir).toBeVisible();
  // A ausência de um erro só vale depois de as leituras terem tido tempo de responder.
  await page.waitForTimeout(1_500);
  expect(await falhas.allTextContents()).toEqual(semTranca);
  await expect(page.getByRole("button", { name: "Tentar perfis" })).toHaveCount(0);
  await abrir.click();
  await expect(abrir).toHaveCount(0);
  await page.waitForTimeout(1_500);
  expect(await falhas.allTextContents()).toEqual(semTranca);
});

test("com internet e a chave trancada, o Menu lateral abre pela lista e pelo endereço", async ({
  page,
}) => {
  const falhas = page.getByText(/Não foi possível (carregar|ler)/);
  const formatos = page.locator("#ajustes-menu").getByRole("radio");
  const abrir = page.getByRole("button", { name: "Abrir a chave", exact: true });
  const conferir = async () => {
    // Ajustes só carrega esta seção quando ela é pedida: a leitura sai já com a chave trancada.
    await expect(formatos.first()).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(await falhas.allTextContents()).toEqual([]);
    await expect(formatos.first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Tentar perfis" })).toHaveCount(0);
  };

  await page.goto("/ajustes?consumo=sim&acesso=conectado&chave=trancada");
  await expect(abrir).toBeVisible();
  await page.locator("#abrir-ajustes-menu").click();
  await expect(page).toHaveURL(/\/ajustes\/menu/);
  await expect(abrir).toBeVisible();
  await conferir();

  await page.goto("/ajustes/menu?consumo=sim&acesso=conectado&chave=trancada");
  await expect(abrir).toBeVisible();
  await conferir();
  await abrir.click();
  await expect(abrir).toHaveCount(0);
  await conferir();
});

test("com a chave trancada e algo por enviar, salvar não sai e o texto fica até abrir", async ({
  page,
}) => {
  await page.goto("/?consumo=sim&acesso=conectado&chave=trancada-com-fila");
  await expect(page.getByText("1 alteração está guardada neste Mac")).toBeVisible();
  await page.getByRole("button", { name: "Adicionar tarefa", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const campo = janela.getByLabel("O que você precisa fazer?");
  await campo.fill("Texto que a pessoa escreveu");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  // O aviso abre por cima: o botão da chave não fica atrás do formulário.
  const impedido = page.getByRole("dialog", { name: "Não foi salvo" });
  await expect(impedido).toBeVisible();
  expect(await page.evaluate(() => window.memoria.enviosPorNome.criarTarefa ?? 0)).toBe(0);
  await impedido.getByRole("button", { name: "Abrir a chave", exact: true }).click();
  await expect(impedido).toHaveCount(0);
  await expect(campo).toHaveValue("Texto que a pessoa escreveu");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect.poll(() => page.evaluate(() => window.memoria.enviosPorNome.criarTarefa)).toBe(1);
});

test("com a chave trancada e sem resposta, a tela não afirma que não salvou", async ({ page }) => {
  await page.goto("/?consumo=sim&acesso=conectado&chave=trancada");
  await expect(page.getByRole("button", { name: "Abrir a chave", exact: true })).toBeVisible();
  // O envio sai e a resposta não volta.
  await page.evaluate(() => {
    type Ponte = { postMessage(pedido: { type: string }): Promise<unknown> };
    const ponte = (window as unknown as { webkit: { messageHandlers: { ponte: Ponte } } }).webkit
      .messageHandlers.ponte;
    const responder = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (pedido) =>
      pedido.type === "enviar"
        ? {
            contract: "ponte-mac/v1",
            ok: false,
            error: { code: "sem_resposta", message: "Sem resposta." },
          }
        : responder(pedido);
  });
  await page.getByRole("button", { name: "Adicionar tarefa", exact: true }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const campo = janela.getByLabel("O que você precisa fazer?");
  await campo.fill("Texto que a pessoa escreveu");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  const aviso = page.getByRole("dialog", { name: "Sem confirmação" });
  await expect(aviso).toContainText("Não deu para confirmar se foi salvo");
  await expect(page.getByText("Não foi salvo")).toHaveCount(0);
  await aviso.getByRole("button", { name: "Voltar ao texto", exact: true }).click();
  await expect(campo).toHaveValue("Texto que a pessoa escreveu");
});
