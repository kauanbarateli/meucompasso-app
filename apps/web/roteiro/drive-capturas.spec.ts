// capturas: COR-TB02-02
import type { ConsultaDoDrive, ItemDoDrive } from "@app/arquivos/contrato";
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

const larguras = [1440, 768, 420, 320] as const;
const temas = ["claro", "grafite"] as const;
const armazenamento = "https://arquivos-drive.exemplo.invalid";
const data = "2026-03-16T12:40:00Z";
const excluidoEm = "2026-03-16T13:00:00Z";
const venceEm = "2026-04-15T13:00:00Z";

function id(numero: number) {
  return `00000000-0000-4000-8000-${numero.toString().padStart(12, "0")}`;
}

function item(
  numero: number,
  name: string,
  kind: ItemDoDrive["kind"],
  parent_id: string | null = null,
  naLixeira = false,
): ItemDoDrive {
  return {
    id: id(numero),
    name,
    kind,
    parent_id,
    version: 1,
    origin: kind === "file" ? "upload" : null,
    media_type: kind === "file" ? (name.endsWith(".png") ? "image/png" : "application/pdf") : null,
    status: "ready",
    modified_at: data,
    trash_id: naLixeira ? id(parent_id === null ? numero + 80 : 90) : null,
    deleted_at: naLixeira ? excluidoEm : null,
    expires_at: naLixeira ? venceEm : null,
  };
}

function dadosDoDrive(): ConsultaDoDrive {
  return {
    total_bytes: 1_250_100,
    trash_bytes: 125_000,
    uploads_available: true,
    items: [
      item(1, "Aurora", "folder"),
      item(2, "Estúdio Norte", "folder"),
      item(3, "Pós em Design", "folder"),
      item(4, "Reuniões", "folder", id(1)),
      item(5, "Ata de alinhamento.pdf", "file", id(4)),
      item(6, "Plano de ensino.pdf", "file"),
      item(7, "Proposta de identidade.pdf", "file"),
      item(8, "Quadro de referências.png", "file"),
      item(9, "Material anterior.pdf", "file", null, true),
      item(10, "Rascunhos", "folder", null, true),
      item(13, "Plano arquivado.pdf", "file", id(10), true),
    ],
  };
}

async function instalarCenario(page: Page) {
  let dados = dadosDoDrive();
  let falha: "indisponivel" | "sem_permissao" | undefined;
  let espera: Promise<void> | undefined;
  let liberarConsulta = () => {};
  let enviosEmEspera = Promise.withResolvers<void>();
  const emCurso: string[] = [];
  let proximoEnvio = 100;

  await page.addInitScript(() => {
    const envios = new Map<string, XMLHttpRequest>();
    const enviar = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (corpo) {
      if (corpo instanceof File) {
        envios.set(corpo.name, this);
        // O navegador pode dar a carga por enviada antes de o simulador responder.
        this.upload.addEventListener(
          "progress",
          (evento) => {
            if (evento.isTrusted) evento.stopImmediatePropagation();
          },
          { capture: true },
        );
      }
      enviar.call(this, corpo);
    };
    Object.assign(window, {
      progressoSintetico: (nome: string, percentual: number) => {
        envios.get(nome)?.upload.dispatchEvent(
          new ProgressEvent("progress", {
            lengthComputable: true,
            loaded: percentual,
            total: 100,
          }),
        );
      },
    });
  });

  await page.route("**/api/v1/consultas/drive", async (rota) => {
    await espera;
    if (falha) {
      await rota.fulfill({
        status: falha === "sem_permissao" ? 403 : 503,
        json: { error: { code: falha, message: "Consulta recusada." } },
      });
    } else {
      await rota.fulfill({ json: { data: dados } });
    }
  });

  await page.route("**/api/v1/comandos", async (rota) => {
    const comando = rota.request().postDataJSON();
    if (comando.command === "excluirItemDoDrive") {
      dados.items = dados.items.map((registro) =>
        registro.id === comando.entity_id
          ? {
              ...registro,
              version: registro.version + 1,
              trash_id: id(91),
              deleted_at: excluidoEm,
              expires_at: venceEm,
            }
          : registro,
      );
      dados.trash_bytes += 75_000;
    }
    if (comando.command === "editarItemDoDrive" && comando.changes.trashed?.next === false) {
      const itemRestaurado = dados.items.find((registro) => registro.id === comando.entity_id);
      dados.items = dados.items.map((registro) =>
        itemRestaurado?.trash_id && registro.trash_id === itemRestaurado.trash_id
          ? {
              ...registro,
              version: registro.version + 1,
              trash_id: null,
              deleted_at: null,
              expires_at: null,
            }
          : registro,
      );
      dados.trash_bytes -= 75_000;
    }
    if (comando.command === "esvaziarLixeiraDoDrive") {
      dados.items = dados.items.filter((registro) => registro.trash_id === null);
      dados.total_bytes -= dados.trash_bytes;
      dados.trash_bytes = 0;
    }
    await rota.fulfill({ json: { receipt: { result: "applied" } } });
  });

  await page.route("**/api/v1/arquivos/pedir", async (rota) => {
    const arquivo = rota.request().postDataJSON() as { name: string };
    const arquivoId = id(proximoEnvio++);
    await rota.fulfill({
      json: {
        data: {
          id: arquivoId,
          version_id: id(proximoEnvio++),
          upload_url: `${armazenamento}/envio/${encodeURIComponent(arquivo.name)}`,
        },
      },
    });
  });

  await page.route(`${armazenamento}/envio/**`, async (rota) => {
    const origem = rota.request().headers().origin ?? "*";
    const headers = {
      "access-control-allow-origin": origem,
      "access-control-allow-methods": "PUT",
      "access-control-allow-headers": "content-type",
    };
    if (rota.request().method() === "OPTIONS") {
      await rota.fulfill({ status: 204, headers });
      return;
    }
    const nome = new URL(rota.request().url()).pathname.split("/").at(-1) ?? "";
    emCurso.push(decodeURIComponent(nome));
    await enviosEmEspera.promise;
    await rota.fulfill({ status: 503, headers }).catch(() => {});
  });

  return {
    emCurso,
    segurarEnvios() {
      enviosEmEspera = Promise.withResolvers<void>();
    },
    liberarEnvios() {
      enviosEmEspera.resolve();
    },
    segurarConsulta() {
      espera = new Promise<void>((resolver) => {
        liberarConsulta = resolver;
      });
    },
    liberarConsulta() {
      liberarConsulta();
      espera = undefined;
    },
    vazio() {
      dados = { items: [], total_bytes: 0, trash_bytes: 0, uploads_available: true };
    },
    erro(codigo: "indisponivel" | "sem_permissao" = "indisponivel") {
      falha = codigo;
    },
    nomeComprido() {
      dados = dadosDoDrive();
      dados.items.push(
        item(
          11,
          "Documentação complementar de métodos, referências bibliográficas e materiais de apoio do semestre",
          "folder",
        ),
        item(
          12,
          "Relatório complementar de planejamento, revisão e consolidação de materiais para apresentação final.pdf",
          "file",
        ),
      );
    },
  };
}

async function configurarTela(page: Page, largura: number, tema: string) {
  await page.setViewportSize({ width: largura, height: largura === 320 ? 740 : 900 });
  await page.emulateMedia({
    reducedMotion: "reduce",
    colorScheme: tema === "grafite" ? "dark" : "light",
  });
}

async function fotografar(page: Page, largura: number, tema: string, caminho: string) {
  await page.evaluate((modo) => {
    document.documentElement.setAttribute("data-mc-theme", modo);
    // O Chromium inclui a área acima do viewport quando fotografa a página inteira após rolar.
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, tema);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
  const transcricao = caminho.includes("COR-TB02-02");
  const estado =
    caminho
      .replace(/^.*COR-TB02-02\//, "")
      .replace(/\.png$/, "")
      .replace(/(?:^|\/)(?:claro|grafite|\d+)(?=\/|$)/g, "")
      .replace(/^\/+|\/+$/g, "") || "normal";
  await capturarParaAprovacao(
    page,
    {
      ticket: transcricao ? "TB02-02" : "MC21-01",
      titulo: transcricao ? "Transcrição no Drive" : "Drive",
      tela: transcricao ? "transcricao" : "drive",
      estado,
      tema: tema as "claro" | "grafite",
      largura,
    },
    { fullPage: true, style: "nextjs-portal { display: none; }" },
  );
}

test("a nova pasta segura Escape durante o envio e devolve o foco ao concluir", async ({
  app,
  page,
  casca,
  browserName,
}) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium");
  await app.abrir();
  await instalarCenario(page);
  const recebido = Promise.withResolvers<void>();
  const responder = Promise.withResolvers<void>();
  await page.route("**/api/v1/comandos", async (rota) => {
    recebido.resolve();
    await responder.promise;
    await rota.fulfill({ json: { receipt: { result: "applied" } } });
  });
  await page.goto(ENDERECOS.drive);
  const abrir = page.getByRole("button", { name: "Nova pasta", exact: true });
  await abrir.click();
  const dialogo = page.getByRole("dialog", { name: "Nova pasta" });
  await dialogo.getByRole("textbox", { name: "Nome" }).fill("Pasta de prova");
  await dialogo.getByRole("button", { name: "Criar pasta" }).click();
  try {
    await recebido.promise;
    await expect(dialogo.getByRole("textbox", { name: "Nome" })).not.toBeEditable();
    await page.keyboard.press("Escape");
    await expect(dialogo).toBeVisible();
  } finally {
    responder.resolve();
  }
  await expect(dialogo).toHaveCount(0);
  await expect(abrir).toBeFocused();

  await abrir.click();
  await expect(dialogo).toBeVisible();
  await page.evaluate(() => history.back());
  await expect(dialogo).toHaveCount(0);
  await expect(abrir).toBeFocused();
});

for (const largura of larguras) {
  test(`o menu de ações do Drive cabe com cada opção em uma linha em ${largura} px`, async ({
    app,
    page,
    casca,
    browserName,
  }) => {
    test.skip(casca !== "next" || browserName !== "chromium");
    await configurarTela(page, largura, "claro");
    await app.abrir();
    await instalarCenario(page);
    await page.goto(ENDERECOS.drive);
    const acao = page.getByLabel("Ações de Plano de ensino.pdf");
    await acao.click();
    const menu = acao.locator("..");
    await expect(menu.getByRole("button")).toHaveText([
      "Abrir",
      "Projetos",
      "Mover",
      "Renomear",
      "Excluir",
    ]);
    const medidas = await menu.getByRole("button").evaluateAll((botoes) => {
      const painel = botoes[0]?.parentElement?.getBoundingClientRect();
      if (!painel) throw new Error("Não encontrou o painel de ações.");
      return {
        largura: painel.width,
        esquerda: painel.left,
        direita: painel.right,
        opcoes: botoes.map((botao) => {
          const rotulo = document.createRange();
          rotulo.selectNodeContents(botao);
          const linhas = Array.from(rotulo.getClientRects()).filter(({ width }) => width > 0);
          return {
            nome: botao.textContent?.trim(),
            largura: rotulo.getBoundingClientRect().width,
            altura: botao.getBoundingClientRect().height,
            linhas: linhas.length,
          };
        }),
      };
    });
    expect(medidas.largura).toBeGreaterThan(
      Math.max(...medidas.opcoes.map((opcao) => opcao.largura)),
    );
    expect(medidas.esquerda).toBeGreaterThanOrEqual(0);
    expect(medidas.direita).toBeLessThanOrEqual(largura);
    for (const opcao of medidas.opcoes) {
      expect(opcao.linhas, opcao.nome).toBe(1);
      expect(opcao.altura, opcao.nome).toBeLessThanOrEqual(48);
    }
  });
}

test("Mover desabilita destinos enquanto aguarda o recibo", async ({ app, page, casca }) => {
  test.skip(casca !== "next");
  await app.abrir();
  await instalarCenario(page);
  const recebido = Promise.withResolvers<void>();
  const responder = Promise.withResolvers<void>();
  await page.route("**/api/v1/comandos", async (rota) => {
    recebido.resolve();
    await responder.promise;
    await rota.fulfill({ json: { receipt: { result: "applied" } } });
  });
  await page.goto(ENDERECOS.drive);
  await page.getByLabel("Ações de Plano de ensino.pdf").click();
  await page.getByRole("button", { name: "Mover", exact: true }).click();
  const janela = page.getByRole("dialog", { name: "Mover" });
  const aurora = janela.getByRole("radio", { name: "Aurora", exact: true });
  const estudio = janela.getByRole("radio", { name: "Estúdio Norte", exact: true });
  await aurora.check();
  await janela.getByRole("button", { name: "Mover", exact: true }).click();
  try {
    await recebido.promise;
    await expect(aurora).toBeChecked();
    await expect(aurora).toBeDisabled({ timeout: 1_500 });
    await expect(estudio).toBeDisabled({ timeout: 1_500 });
  } finally {
    responder.resolve();
  }
  await expect(janela).toHaveCount(0);
});

async function escolherArquivo(page: Page, nome: string, tamanho: number, tipo: string) {
  await page.getByLabel("Adicionar arquivo", { exact: true }).evaluate(
    (elemento, arquivo) => {
      const input = elemento as HTMLInputElement;
      const arquivos = new DataTransfer();
      arquivos.items.add(
        new File([new Uint8Array(arquivo.tamanho)], arquivo.nome, { type: arquivo.tipo }),
      );
      input.files = arquivos.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { nome, tamanho, tipo },
  );
}

test("recusas definitivas do envio só permitem cancelar", async ({ app, page, casca }) => {
  test.skip(casca !== "next");
  await app.abrir();
  await instalarCenario(page);
  let pedidos = 0;
  let semConexao = false;
  let falhaDoPedido: string | undefined;
  let falhaDoRegistro: string | undefined;
  let falhaDaConferencia: string | undefined;
  const mensagem = "O serviço recusou este envio.";
  await page.route("**/api/v1/arquivos/pedir", (rota) => {
    pedidos++;
    if (semConexao) return rota.abort("internetdisconnected");
    return falhaDoPedido
      ? rota.fulfill({ status: 400, json: { error: { code: falhaDoPedido, message: mensagem } } })
      : rota.fulfill({ json: { data: { id: id(100), version_id: id(101) } } });
  });
  await page.route("**/api/v1/comandos", (rota) =>
    rota.fulfill({
      json: {
        receipt: falhaDoRegistro
          ? { result: "rejected", code: falhaDoRegistro, message: mensagem }
          : { result: "applied" },
      },
    }),
  );
  await page.route("**/api/v1/arquivos/finalizar", (rota) =>
    falhaDaConferencia
      ? rota.fulfill({
          status: 400,
          json: { error: { code: falhaDaConferencia, message: mensagem } },
        })
      : rota.fulfill({ json: { data: {} } }),
  );
  await page.goto(ENDERECOS.drive);
  const lista = page.getByRole("list", { name: "Envios" });
  const linha = (nome: string) => lista.getByRole("listitem").filter({ hasText: nome });
  const cancelar = (nome: string) =>
    linha(nome).getByRole("button", { name: "Cancelar", exact: true });

  async function soCancelar(nome: string, motivo: string) {
    await expect(linha(nome).getByRole("alert")).toHaveText(motivo);
    await expect(linha(nome).getByRole("button")).toHaveText(["Cancelar"]);
  }

  const grande = "Grande demais.pdf";
  await escolherArquivo(page, grande, 50_000_001, "application/pdf");
  const limite = "O tamanho máximo por arquivo é 50\u00a0MB.";
  await soCancelar(grande, limite);
  expect(await linha(grande).getByRole("alert").textContent()).toBe(limite);
  expect(pedidos).toBe(0);
  if (process.env.CAPTURAS === "1") {
    for (const largura of larguras) {
      for (const tema of temas) {
        await configurarTela(page, largura, tema);
        await fotografar(page, largura, tema, `recusa-definitiva/${largura}/${tema}.png`);
      }
    }
  }
  await cancelar(grande).click();
  await expect(linha(grande)).toHaveCount(0);

  await escolherArquivo(page, "Formato.txt", 1, "text/plain");
  await soCancelar("Formato.txt", "Escolha um PDF, JPEG ou PNG.");
  await cancelar("Formato.txt").click();
  const nomeLongo = `${"a".repeat(252)}.pdf`;
  await escolherArquivo(page, nomeLongo, 20, "application/pdf");
  await soCancelar(nomeLongo, "Escolha um arquivo com nome válido de até 255 caracteres.");
  await cancelar(nomeLongo).click();
  expect(pedidos).toBe(0);

  const pdf = "Arquivo de prova.pdf";
  for (const codigo of [
    "limite_excedido",
    "imagem_grande",
    "sem_permissao",
    "sem_sessao",
    "aceite_pendente",
    "nao_encontrado",
    "conflito_de_recibo",
    "app_desatualizado",
  ]) {
    falhaDoPedido = codigo;
    await escolherArquivo(page, pdf, 20, "application/pdf");
    await soCancelar(pdf, mensagem);
    await cancelar(pdf).click();
  }
  falhaDoPedido = undefined;

  for (const codigo of [
    "pasta_cheia",
    "destino_invalido",
    "profundidade",
    "envio_invalido",
    "na_lixeira",
    "ciclo",
  ]) {
    falhaDoRegistro = codigo;
    await escolherArquivo(page, pdf, 20, "application/pdf");
    await soCancelar(pdf, mensagem);
    await cancelar(pdf).click();
  }
  falhaDoRegistro = undefined;

  falhaDaConferencia = "invalido";
  await escolherArquivo(page, pdf, 20, "application/pdf");
  await soCancelar(
    pdf,
    "Confira se o arquivo tem um nome válido e é um PDF, JPEG ou PNG dentro do limite.",
  );
  await cancelar(pdf).click();

  falhaDaConferencia = "envio_cancelado";
  await escolherArquivo(page, pdf, 20, "application/pdf");
  await soCancelar(pdf, mensagem);
  await cancelar(pdf).click();

  const tentarDeNovo = linha(pdf).getByRole("button", { name: "Tentar de novo", exact: true });
  falhaDaConferencia = undefined;
  semConexao = true;
  await escolherArquivo(page, pdf, 20, "application/pdf");
  await expect(tentarDeNovo).toBeVisible();
  await cancelar(pdf).click();
  semConexao = false;

  falhaDaConferencia = "indisponivel";
  await escolherArquivo(page, pdf, 20, "application/pdf");
  await expect(tentarDeNovo).toBeVisible();
  const pedidosAntesDeRepetir = pedidos;
  falhaDaConferencia = undefined;
  await tentarDeNovo.click();
  await expect(lista).toHaveCount(0);
  expect(pedidos).toBe(pedidosAntesDeRepetir);
});

for (const largura of larguras) {
  for (const tema of temas) {
    test(`escolhe outro nome para um envio repetido em ${largura}, tema ${tema}`, async ({
      app,
      page,
      casca,
      browserName,
    }) => {
      test.skip(process.env.CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium");
      await configurarTela(page, largura, tema);
      await app.abrir();
      await instalarCenario(page);
      const registros: { operation_id: string; changes: { name: { next: string } } }[] = [];
      let envios = 0;
      let reservas = 0;
      await page.route("**/api/v1/arquivos/pedir", (rota) => {
        reservas++;
        return rota.fulfill({
          json: {
            data: {
              id: id(100),
              version_id: id(101),
              upload_url: `${armazenamento}/envio/prova.pdf`,
            },
          },
        });
      });
      await page.route("**/api/v1/comandos", async (rota) => {
        registros.push(rota.request().postDataJSON());
        const receipt =
          registros.length === 1
            ? {
                result: "rejected",
                code: "nome_repetido",
                message: "Já existe um item com este nome na pasta.",
              }
            : { result: "applied" };
        await rota.fulfill({ json: { receipt } });
      });
      await page.route(`${armazenamento}/envio/**`, async (rota) => {
        if (rota.request().method() === "PUT") envios++;
        await rota.fulfill({
          status: 204,
          headers: {
            "access-control-allow-origin": rota.request().headers().origin ?? "*",
            "access-control-allow-methods": "PUT",
            "access-control-allow-headers": "content-type",
          },
        });
      });
      await page.route("**/api/v1/arquivos/finalizar", (rota) =>
        rota.fulfill({ json: { data: {} } }),
      );
      await page.goto(ENDERECOS.drive);
      const nome = "Plano de ensino.pdf";
      const novoNome = "Plano de ensino atualizado.pdf";
      await page.locator('input[aria-label="Adicionar arquivo"]').setInputFiles({
        name: nome,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
      });
      const lista = page.getByRole("list", { name: "Envios" });
      await expect(lista.getByRole("button")).toHaveText(["Escolher outro nome", "Cancelar"]);
      await lista.getByRole("button", { name: "Escolher outro nome" }).click();
      const dialogo = page.getByRole("dialog", { name: "Escolher outro nome" });
      await dialogo.getByRole("textbox", { name: "Nome" }).fill(novoNome);
      await fotografar(page, largura, tema, `outro-nome/${largura}/${tema}.png`);
      await dialogo.getByRole("button", { name: "Escolher outro nome" }).click();
      await expect(lista).toHaveCount(0);
      expect(registros.map(({ changes }) => changes.name.next)).toEqual([nome, novoNome]);
      expect(new Set(registros.map(({ operation_id }) => operation_id)).size).toBe(2);
      expect(reservas).toBe(2);
      expect(envios).toBe(1);
    });

    test(`capturas do Drive em ${largura}, tema ${tema}`, async ({
      page,
      app,
      casca,
      browserName,
    }) => {
      test.skip(
        process.env.CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium",
        "Capturas de revisão sob demanda no Chromium.",
      );
      test.setTimeout(90_000);
      await configurarTela(page, largura, tema);
      await app.abrir();
      const cenario = await instalarCenario(page);

      function capturar(estado: string) {
        return fotografar(page, largura, tema, `${largura}/${tema}/${estado}.png`);
      }
      const acao = page.getByLabel("Ações de Plano de ensino.pdf");
      const dialogo = (name: string) => page.getByRole("dialog", { name });

      cenario.segurarConsulta();
      await page.goto(ENDERECOS.drive, { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Carregando arquivos…")).toBeVisible();
      await capturar("carregando");
      cenario.liberarConsulta();
      await expect(page.getByText("Plano de ensino.pdf")).toBeVisible();
      await capturar("pastas-e-arquivos");

      await page.getByRole("link", { name: "Aurora", exact: true }).click();
      await page.getByRole("link", { name: "Reuniões", exact: true }).click();
      await expect(page.getByRole("navigation", { name: "Caminho da pasta" })).toContainText(
        "Reuniões",
      );
      await expect(page.getByText("Ata de alinhamento.pdf")).toBeVisible();
      await capturar("dentro-da-pasta");
      await page
        .getByRole("navigation", { name: "Caminho da pasta" })
        .getByRole("link", { name: "Drive" })
        .click();

      await acao.click();
      await expect(page.getByRole("button", { name: "Renomear", exact: true })).toBeVisible();
      await capturar("menu-de-acoes");
      await page.keyboard.press("Escape");
      await page.getByLabel("Ações de Aurora", { exact: true }).click();
      await page.getByRole("button", { name: "Mover", exact: true }).click();
      const mover = dialogo("Mover");
      await expect(
        mover.getByRole("radio", { name: /Reuniões — dentro do próprio caminho/ }),
      ).toBeDisabled();
      await capturar("mover-destino-proibido");
      await page.keyboard.press("Escape");
      await acao.click();
      await page.getByRole("button", { name: "Renomear", exact: true }).click();
      await expect(dialogo("Renomear")).toBeVisible();
      await capturar("renomear");
      await dialogo("Renomear").getByRole("textbox", { name: "Nome" }).fill("Nome em edição.pdf");
      await page.keyboard.press("Escape");
      await expect(dialogo("Renomear").getByText("Descartar alterações?")).toBeVisible();
      await capturar("descartar-nome");
      await dialogo("Renomear").getByRole("button", { name: "Descartar", exact: true }).click();
      await page.getByRole("button", { name: "Nova pasta", exact: true }).click();
      await expect(dialogo("Nova pasta")).toBeVisible();
      await capturar("nova-pasta");
      await page.keyboard.press("Escape");

      const nomeUm = "Caderno em envio.pdf";
      const nomeDois = "Referências em envio.pdf";
      await page.locator('input[aria-label="Adicionar arquivo"]').setInputFiles([
        { name: nomeUm, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") },
        { name: nomeDois, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") },
      ]);
      await expect.poll(() => [...cenario.emCurso].sort()).toEqual([nomeUm, nomeDois].sort());
      await page.evaluate(
        ([primeiro, segundo]) => {
          const janela = window as typeof window & {
            progressoSintetico(nome: string, percentual: number): void;
          };
          janela.progressoSintetico(primeiro, 32);
          janela.progressoSintetico(segundo, 68);
        },
        [nomeUm, nomeDois] as const,
      );
      await expect(page.getByText("32%", { exact: true })).toBeVisible();
      await expect(page.getByText("68%", { exact: true })).toBeVisible();
      await capturar("envios-em-curso");
      const listaEnvios = page.getByRole("list", { name: "Envios" });
      const envioUm = listaEnvios.getByRole("listitem").filter({ hasText: nomeUm });
      const envioDois = listaEnvios.getByRole("listitem").filter({ hasText: nomeDois });
      await envioUm.getByRole("button", { name: "Cancelar", exact: true }).click();
      await expect(envioUm).toHaveCount(0);
      await expect(envioDois.getByRole("progressbar")).toBeVisible();
      await capturar("envio-cancelado");
      cenario.liberarEnvios();
      const tentarDeNovo = envioDois.getByRole("button", { name: "Tentar de novo", exact: true });
      await expect(tentarDeNovo).toBeVisible();
      await capturar("falha-em-envio");
      cenario.segurarEnvios();
      await tentarDeNovo.click();
      await expect.poll(() => cenario.emCurso.filter((nome) => nome === nomeDois)).toHaveLength(2);
      await expect(envioDois.getByRole("progressbar")).toBeVisible();
      await capturar("retomar-envio");
      cenario.liberarEnvios();

      await escolherArquivo(page, "Grande demais.pdf", 50_000_001, "application/pdf");
      await expect(
        listaEnvios.getByRole("alert").filter({ hasText: "O tamanho máximo por arquivo é 50 MB." }),
      ).toBeVisible();
      await capturar("arquivo-acima-de-50-mb");
      await page.goto(ENDERECOS.drive);
      await expect(acao).toBeVisible();

      await acao.click();
      await page.getByRole("button", { name: "Excluir", exact: true }).click();
      await dialogo("Excluir").getByRole("button", { name: "Excluir" }).click();
      await expect(page.getByRole("button", { name: "Desfazer" })).toBeVisible();
      await capturar("desfazer-exclusao");
      await page.getByRole("button", { name: "Desfazer" }).click();
      await expect(page.getByText("Plano de ensino.pdf")).toBeVisible();

      await page.getByRole("link", { name: "Lixeira", exact: true }).click();
      await expect(page.getByText("Material anterior.pdf")).toBeVisible();
      await capturar("lixeira-com-itens");
      await page.getByRole("button", { name: "Restaurar Rascunhos", exact: true }).click();
      await expect(page.getByText("Plano arquivado.pdf")).toHaveCount(0);
      await page.getByRole("link", { name: "Voltar ao Drive", exact: true }).click();
      await page.getByRole("link", { name: "Rascunhos", exact: true }).click();
      await expect(page.getByText("Plano arquivado.pdf")).toBeVisible();
      await capturar("arvore-restaurada");
      await page.getByRole("link", { name: "Lixeira", exact: true }).click();
      await page.getByRole("button", { name: "Esvaziar lixeira", exact: true }).click();
      await expect(dialogo("Esvaziar lixeira")).toBeVisible();
      await capturar("esvaziar-lixeira");
      await dialogo("Esvaziar lixeira").getByRole("button", { name: "Esvaziar lixeira" }).click();
      await expect(page.getByText("A lixeira está vazia.")).toBeVisible();
      await capturar("lixeira-vazia");

      cenario.vazio();
      await page.goto(ENDERECOS.drive);
      await expect(page.getByText("Esta pasta está vazia.")).toBeVisible();
      await capturar("tela-vazia");
      cenario.nomeComprido();
      await page.goto(ENDERECOS.drive);
      await expect(page.getByText(/Documentação complementar/)).toBeVisible();
      await capturar("nome-comprido");

      cenario.erro();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(page.getByText("Não foi possível atualizar o Drive.")).toBeVisible();
      await expect(page.getByText(/Documentação complementar/)).toBeVisible();
      await capturar("falha-ao-reler-com-dados");
      await page.goto(ENDERECOS.drive);
      await expect(page.getByText("Não foi possível carregar o Drive.")).toBeVisible({
        timeout: 10_000,
      });
      await capturar("erro");
      cenario.erro("sem_permissao");
      await page.goto(ENDERECOS.drive);
      await expect(page.getByText("Este acesso não permite consultar o Drive.")).toBeVisible();
      await capturar("sem-permissao");
    });
  }
}

test("transcrição no Drive indica origem e permite abrir a leitura", async ({
  app,
  browserName,
  casca,
  page,
}) => {
  const capturar = casca === "next" && browserName === "chromium";
  const combinacoes = capturar
    ? ([1440, 320] as const).flatMap((largura) => temas.map((tema) => ({ largura, tema })))
    : [{ largura: 1440, tema: "claro" }];
  const transcricao: ItemDoDrive = {
    ...item(21, "Alinhamento sintético", "file"),
    origin: "timbro",
    media_type: "application/json",
  };
  await app.abrir();
  const dados = { ...dadosDoDrive(), items: [transcricao] };
  if (casca === "memoria") {
    await page.evaluate((drive) => {
      window.memoria.drive = drive;
    }, dados);
  } else {
    await page.route("**/api/v1/consultas/drive", (rota) =>
      rota.fulfill({ json: { data: dados } }),
    );
  }
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  const linha = page.getByRole("row").filter({ hasText: transcricao.name });
  await expect(linha.getByRole("cell", { name: "Timbro", exact: true })).toBeVisible();
  await expect(linha.getByRole("button", { name: transcricao.name, exact: true })).toBeVisible();
  await linha.getByLabel(`Ações de ${transcricao.name}`).click();
  await expect(linha.getByRole("button", { name: "Abrir", exact: true })).toHaveCount(0);
  await linha.getByLabel(`Ações de ${transcricao.name}`).click();
  for (const { largura, tema } of combinacoes) {
    await configurarTela(page, largura, tema);
    if (capturar) {
      await fotografar(page, largura, tema, `../COR-TB02-02/transcricao-${tema}-${largura}.png`);
    }
  }
});
