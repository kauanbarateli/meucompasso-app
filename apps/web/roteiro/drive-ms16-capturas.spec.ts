// capturas: MS-16 --project=next --project=memoria
// Drive, Gmail e ClickUp no visual novo, com dados inventados e sem contato com os provedores.
import type { ConsultaDoDrive, ItemDoDrive } from "@app/arquivos/contrato";
import type { Page } from "@playwright/test";
import { ENDERECOS, ENDERECOS_DAS_SECOES } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { expect, test } from "./casca.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

/** O fluxo de capturas do GitHub junta só o que está nesta pasta. */
const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;
const armazenamento = "https://arquivos-drive.exemplo.invalid";
const data = "2026-03-16T12:40:00Z";

function id(numero: number) {
  return `00000000-0000-4000-8000-${numero.toString().padStart(12, "0")}`;
}

function item(
  numero: number,
  name: string,
  kind: ItemDoDrive["kind"],
  mudancas: Partial<ItemDoDrive> = {},
): ItemDoDrive {
  return {
    id: id(numero),
    name,
    kind,
    parent_id: null,
    version: 1,
    origin: kind === "file" ? "upload" : null,
    media_type: kind === "file" ? (name.endsWith(".png") ? "image/png" : "application/pdf") : null,
    status: "ready",
    modified_at: data,
    trash_id: null,
    deleted_at: null,
    expires_at: null,
    ...mudancas,
  };
}

const excluido = {
  deleted_at: "2026-03-16T13:00:00Z",
  expires_at: "2026-04-15T13:00:00Z",
};

function dadosDoDrive(): ConsultaDoDrive {
  return {
    total_bytes: 1_250_100,
    trash_bytes: 125_000,
    uploads_available: true,
    items: [
      item(1, "Aurora", "folder"),
      item(2, "Estúdio Norte", "folder"),
      item(3, "Pós em Design", "folder"),
      item(4, "Plano de ensino.pdf", "file"),
      item(5, "Proposta de identidade.pdf", "file"),
      item(6, "Quadro de referências.png", "file"),
      item(7, "Anexo interrompido.pdf", "file", { status: "pending" }),
      item(8, "Material anterior.pdf", "file", { ...excluido, trash_id: id(88) }),
      item(9, "Rascunhos", "folder", { ...excluido, trash_id: id(89) }),
    ],
  };
}

async function fotografar(page: Page, tela: string, estado: string) {
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      reducedMotion: "reduce",
      colorScheme: tema === "grafite" ? "dark" : "light",
    });
    for (const largura of [1440, 390] as const) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      await page.evaluate((modo) => {
        document.documentElement.setAttribute("data-mc-theme", modo);
        window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      }, tema);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
        `${tela}, ${estado}, ${largura} px`,
      ).toBeLessThanOrEqual(largura);
      await capturarParaAprovacao(
        page,
        { ticket: "MS-16", titulo: "Drive, Gmail e ClickUp", tela, estado, tema, largura },
        { fullPage: true, style: "nextjs-portal { display: none; }", diretorio: PASTA },
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function responderDrive(page: Page, dados: () => ConsultaDoDrive) {
  await page.route("**/api/v1/consultas/drive", (rota) =>
    rota.fulfill({ json: { data: dados() } }),
  );
}

const mensagem = {
  id: "mensagem-sintetica",
  assunto: "Convite para a apresentação",
  remetente: "Equipe Aurora <equipe@exemplo.invalid>",
  data: "16/03/2026, 09:40",
  anexos: [
    {
      id: "anexo-sintetico",
      nome: "Roteiro.pdf",
      tipo: "application/pdf",
      tamanho: 75_000,
      linkDoDrive: null,
    },
  ],
};

async function responderGmail(page: Page) {
  const conta = { conta: id(40), nome: "conta@exemplo.invalid", envio_autorizado: true };
  await page.route("**/api/v1/consultas/pesquisarGmail*", (rota) => {
    const listar = new URL(rota.request().url()).searchParams.get("listar") === "true";
    const mensagens = listar
      ? []
      : [
          mensagem,
          {
            id: "segunda-mensagem",
            assunto: "Ata da reunião de alinhamento",
            remetente: "Estúdio Norte <contato@exemplo.invalid>",
            data: "13/03/2026, 17:05",
            anexos: [],
          },
        ];
    return rota.fulfill({
      json: { data: { disponivel: true, resultados: [{ ...conta, falha: null, mensagens }] } },
    });
  });
  await page.route("**/api/v1/consultas/mensagemGmail*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          ...mensagem,
          documento:
            "Olá,\n\nA apresentação ficou marcada para quinta-feira. O roteiro segue em anexo.\n\nAté lá.",
          links: ["https://exemplo.invalid/apresentacao"],
          resposta: {
            conversa: "conversa-sintetica",
            messageId: "<sintetica@exemplo.invalid>",
            referencias: [],
            replyTo: [],
            from: "equipe@exemplo.invalid",
            to: ["conta@exemplo.invalid"],
            cc: [],
          },
        },
      },
    }),
  );
}

/** Na casca em memória: o relógio fixo do serviço de capturas impede a entrada na casca web. */
async function abrirDriveEmMemoria(page: Page, dados: ConsultaDoDrive) {
  await page.evaluate(
    ({ drive, destino }) => {
      window.memoria.drive = drive;
      history.pushState(null, "", destino);
      window.dispatchEvent(new PopStateEvent("popstate"));
    },
    { drive: dados, destino: ENDERECOS.drive },
  );
}

test("o Drive em memória com pastas, arquivos e a Lixeira", async ({ app, page, casca }) => {
  test.skip(casca !== "memoria");
  await app.abrir();
  await abrirDriveEmMemoria(page, dadosDoDrive());
  await expect(page.getByRole("link", { name: "Aurora" })).toBeVisible();
  await fotografar(page, "drive", "pastas-e-arquivos");
  await page.getByRole("link", { name: "Lixeira", exact: true }).click();
  await expect(page.getByRole("button", { name: "Restaurar Rascunhos" })).toBeVisible();
  await fotografar(page, "lixeira", "com-itens");
});

test("o Drive em memória vazio e a Lixeira vazia", async ({ app, page, casca }) => {
  test.skip(casca !== "memoria");
  await app.abrir();
  await abrirDriveEmMemoria(page, {
    items: [],
    total_bytes: 0,
    trash_bytes: 0,
    uploads_available: true,
  });
  await expect(page.getByText("Esta pasta está vazia.")).toBeVisible();
  await fotografar(page, "drive", "vazio");
  await page.getByRole("link", { name: "Lixeira", exact: true }).click();
  await expect(page.getByText("A lixeira está vazia.")).toBeVisible();
  await fotografar(page, "lixeira", "vazia");
});

test("o Drive com pastas, arquivos, transferências e a Lixeira", async ({
  app,
  page,
  casca,
  browserName,
}) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await app.abrir();
  await responderDrive(page, dadosDoDrive);
  await responderGmail(page);
  await page.route("**/api/v1/comandos", (rota) =>
    rota.fulfill({ json: { receipt: { result: "applied" } } }),
  );
  let proximo = 100;
  await page.route("**/api/v1/arquivos/pedir", (rota) => {
    const arquivo = rota.request().postDataJSON() as { name: string };
    return rota.fulfill({
      json: {
        data: {
          id: id(proximo++),
          version_id: id(proximo++),
          upload_url: `${armazenamento}/envio/${encodeURIComponent(arquivo.name)}`,
        },
      },
    });
  });
  const segurado = Promise.withResolvers<void>();
  await page.route(`${armazenamento}/envio/**`, async (rota) => {
    const headers = {
      "access-control-allow-origin": rota.request().headers().origin ?? "*",
      "access-control-allow-methods": "PUT",
      "access-control-allow-headers": "content-type",
    };
    if (rota.request().method() === "OPTIONS") return rota.fulfill({ status: 204, headers });
    if (!rota.request().url().includes("Resumo")) await segurado.promise;
    await rota.fulfill({ status: 503, headers }).catch(() => {});
  });

  await page.goto(ENDERECOS.drive);
  await expect(page.getByRole("button", { name: "Pesquisar no Gmail" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Aurora" })).toBeVisible();
  await fotografar(page, "drive", "pastas-e-arquivos");

  try {
    await page.getByLabel("Adicionar arquivo", { exact: true }).setInputFiles(
      ["Resumo da aula.pdf", "Material de apoio.pdf"].map((name) => ({
        name,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 sintético"),
      })),
    );
    const envios = page.getByRole("list", { name: "Envios" });
    await expect(envios.getByText("Material de apoio.pdf")).toBeVisible();
    await expect(envios.getByRole("alert")).toHaveCount(1);
    await fotografar(page, "envios", "enviando-falha-e-interrompido");

    await page.getByRole("link", { name: "Lixeira", exact: true }).click();
    await expect(page.getByRole("button", { name: "Restaurar Rascunhos" })).toBeVisible();
    await fotografar(page, "lixeira", "com-itens");
  } finally {
    segurado.resolve();
  }
});

test("o Drive sem permissão, com erro, carregando e vazio", async ({
  app,
  page,
  casca,
  browserName,
}) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await app.abrir();
  let falha: "sem_permissao" | "indisponivel" | undefined = "sem_permissao";
  let espera: Promise<void> | undefined;
  await page.route("**/api/v1/consultas/drive", async (rota) => {
    await espera;
    if (falha)
      return rota.fulfill({
        status: falha === "sem_permissao" ? 403 : 503,
        json: { error: { code: falha, message: "Consulta recusada." } },
      });
    return rota.fulfill({
      json: { data: { items: [], total_bytes: 0, trash_bytes: 0, uploads_available: true } },
    });
  });

  await page.goto(ENDERECOS.drive);
  await expect(page.getByText("Este acesso não permite consultar o Drive.")).toBeVisible();
  await fotografar(page, "drive", "sem-permissao");

  falha = "indisponivel";
  await page.goto(ENDERECOS.drive);
  await expect(page.getByText("Não foi possível carregar o Drive.")).toBeVisible({
    timeout: 15_000,
  });
  await fotografar(page, "drive", "erro");

  falha = undefined;
  const liberada = Promise.withResolvers<void>();
  espera = liberada.promise;
  await page.goto(ENDERECOS.drive);
  await expect(page.getByText("Carregando arquivos…")).toBeVisible();
  await fotografar(page, "drive", "carregando");
  espera = undefined;
  liberada.resolve();

  await page.goto(ENDERECOS.drive);
  await expect(page.getByText("Esta pasta está vazia.")).toBeVisible();
  await fotografar(page, "drive", "vazio");
  await page.getByRole("link", { name: "Lixeira", exact: true }).click();
  await expect(page.getByText("A lixeira está vazia.")).toBeVisible();
  await fotografar(page, "lixeira", "vazia");
});

test("o Gmail com os resultados e a mensagem aberta", async ({ app, page, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await app.abrir();
  await responderDrive(page, dadosDoDrive);
  await responderGmail(page);
  await page.goto(ENDERECOS.drive);
  await page.getByRole("button", { name: "Pesquisar no Gmail" }).click();
  await page.getByRole("button", { name: "Pesquisar", exact: true }).click();
  const assunto = page.getByRole("button", { name: mensagem.assunto });
  await expect(assunto).toBeVisible();
  await fotografar(page, "gmail", "resultados");
  await assunto.click();
  await expect(page.getByRole("region", { name: "Mensagem" })).toBeVisible();
  await fotografar(page, "mensagem", "aberta");
});

test("o ClickUp na busca e na janela da conexão", async ({ app, page, casca, browserName }) => {
  test.skip(casca !== "next" || browserName !== "chromium");
  await app.abrir();
  const tarefa = {
    conexao: id(50),
    conta: "Conta sintética",
    workspace: "espaco-sintetico",
    id: "sintetica-1",
    titulo: "Revisar o roteiro da apresentação",
    espaco: "Estúdio Norte",
    lista: "Entregas",
    responsaveis: ["Pessoa sintética"],
    situacao: "Em revisão",
    prazo: "2026-03-20",
    url: "https://exemplo.invalid/tarefa-sintetica",
  };
  await page.route("**/api/v1/consultas/tarefasClickUp**", (rota) =>
    rota.fulfill({ json: { data: { conectado: true, tarefas: [] } } }),
  );
  await page.route("**/api/v1/consultas/procurarNoClickUp**", (rota) =>
    rota.fulfill({
      json: {
        data: {
          tarefas: [tarefa],
          continuar: null,
          parcial: false,
          esperarSegundos: null,
          paginas: 1,
          semEspacos: false,
          falhas: [],
        },
      },
    }),
  );
  await page.route("**/api/v1/consultas/tarefaNoClickUp**", (rota) =>
    rota.fulfill({ json: { data: { tarefa, esperarSegundos: null, falhas: [] } } }),
  );
  await page.goto(ENDERECOS.tarefas);
  await page.getByRole("button", { name: "Buscar no ClickUp" }).click();
  const busca = page.getByRole("dialog", { name: "Buscar no ClickUp" });
  await busca.getByLabel("Título ou identificador").fill("roteiro");
  await busca.getByRole("button", { name: "Buscar pelo título" }).click();
  const resultado = busca.getByRole("button", { name: /Revisar o roteiro/ });
  await expect(resultado).toBeVisible();
  await fotografar(page, "clickup", "busca");
  await resultado.click();
  await expect(busca.getByRole("link", { name: "Abrir no ClickUp" })).toBeVisible();
  await fotografar(page, "clickup", "tarefa");

  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({
      json: {
        data: {
          servicos: [],
          conectando: [],
          conexoes: [
            {
              servico: "clickup",
              nome: "ClickUp",
              descricao: "Tarefas atribuídas a você",
              entrada: "chave",
              id: id(50),
              version: 1,
              rotulo: "Conta sintética",
              situacao: "conectado",
              motivo: null,
              acesso: "consultar",
              permissoes: [{ id: "consultar_tarefas", nome: "Consultar tarefas", concedida: true }],
              conectadaEm: data,
              atualizadaEm: data,
            },
          ],
        },
      },
    }),
  );
  const escolha = {
    workspace_id: "espaco-sintetico",
    selected: true,
    loaded_at: null,
    version: 1,
  };
  await page.route("**/api/v1/consultas/catalogoClickUp*", (rota) =>
    rota.fulfill({
      json: {
        data: {
          itens: [
            {
              ...escolha,
              id: id(60),
              kind: "workspace",
              external_id: "espaco-sintetico",
              space_id: "",
              name: "Estúdio Norte",
              loaded_at: data,
            },
            {
              ...escolha,
              id: id(61),
              kind: "space",
              external_id: "projetos",
              space_id: "projetos",
              name: "Projetos",
            },
            {
              ...escolha,
              id: id(62),
              kind: "list",
              external_id: "entregas",
              space_id: "projetos",
              name: "Entregas",
            },
            {
              ...escolha,
              id: id(63),
              kind: "list",
              external_id: "ideias",
              space_id: "projetos",
              name: "Ideias",
              selected: false,
            },
          ],
          situacoes: [
            {
              id: id(70),
              workspace_id: "espaco-sintetico",
              original_status: "Em revisão",
              local_group: "in_progress",
              version: 1,
            },
          ],
          cargas: [],
          perdas: 0,
          descobrindo: false,
          esperando: false,
          semResposta: false,
          falhou: false,
        },
      },
    }),
  );
  await page.goto(ENDERECOS_DAS_SECOES.conexoes);
  await page.getByRole("button", { name: /ClickUp · Conta sintética/ }).click();
  await expect(page.getByRole("heading", { name: "Suas tarefas" })).toBeVisible();
  await page.getByText("Filtrar por espaço ou lista").click();
  await expect(page.getByRole("checkbox", { name: "Entregas" })).toBeChecked();
  await fotografar(page, "clickup", "conexao");
});

test("no Mac sem internet, o Drive diz o que falta", async ({ app, page }, info) => {
  test.skip(info.project.name !== "mac-chromium", "Só o pacote do Mac tem este estado.");
  await app.abrir();
  await page.getByRole("button", { name: "Abrir menu", exact: true }).click();
  await page.locator("#menu-destinos").getByRole("link", { name: "Drive", exact: true }).click();
  await expect(page).toHaveURL(/\/drive$/);
  await page.context().setOffline(true);
  await expect(page.locator(".drive-estado")).toBeVisible();
  await fotografar(page, "drive", "sem-internet");
  await page.context().setOffline(false);
});
