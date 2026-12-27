import { fileURLToPath } from "node:url";
import type { ConsultaDoDrive, ItemDoDrive } from "@app/arquivos/contrato";
import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

const larguras = [1440, 420, 320] as const;
const temas = ["claro", "grafite"] as const;
const armazenamento = "https://arquivos-drive.exemplo.invalid";
const destino = new URL("../../../test-results/fidelidade/MC21-01/", import.meta.url);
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
    trash_id: naLixeira ? id(90) : null,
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
    ],
  };
}

async function instalarCenario(page: Page) {
  let dados = dadosDoDrive();
  let falhar = false;
  let espera: Promise<void> | undefined;
  let liberarConsulta = () => {};
  let liberarEnvios = () => {};
  const esperaEnvios = new Promise<void>((resolver) => {
    liberarEnvios = resolver;
  });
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
    if (falhar) {
      await rota.fulfill({
        status: 503,
        json: { error: { code: "indisponivel", message: "Indisponível." } },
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
      dados.items = dados.items.map((registro) =>
        registro.id === comando.entity_id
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
    await esperaEnvios;
    await rota.fulfill({ status: 503, headers }).catch(() => {});
  });

  return {
    emCurso,
    liberarEnvios,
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
    erro() {
      falhar = true;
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
  await page.evaluate((modo) => document.documentElement.setAttribute("data-mc-theme", modo), tema);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(largura);
  await page.screenshot({
    path: fileURLToPath(new URL(caminho, destino)),
    animations: "disabled",
    fullPage: true,
  });
}

test("a nova pasta segura Escape durante o envio e devolve o foco ao concluir", async ({
  app,
  page,
  casca,
  browserName,
}) => {
  test.skip(process.env.MC21_CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium");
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
  for (const tema of temas) {
    test(`novo nome e novas tentativas de envio em ${largura}, tema ${tema}`, async ({
      app,
      page,
      casca,
      browserName,
    }) => {
      test.skip(
        process.env.MC21_CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium",
      );
      await configurarTela(page, largura, tema);
      await app.abrir();
      await instalarCenario(page);
      const registros: { operation_id: string; changes: { name: { next: string } } }[] = [];
      let envios = 0;
      let confirmacoes = 0;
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
      const recusas = [
        { code: "nome_repetido", message: "Já existe um item com este nome na pasta." },
        { code: "pasta_cheia", message: "Esta pasta atingiu o limite de itens." },
        { code: "destino_invalido", message: "Esta pasta não está disponível." },
        { code: "profundidade", message: "O destino ultrapassa o limite de níveis do Drive." },
      ];
      await page.route("**/api/v1/comandos", async (rota) => {
        registros.push(rota.request().postDataJSON());
        const recusa = recusas[registros.length - 1];
        await rota.fulfill({
          json: { receipt: recusa ? { result: "rejected", ...recusa } : { result: "applied" } },
        });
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
      await page.route("**/api/v1/arquivos/finalizar", async (rota) => {
        confirmacoes++;
        if (confirmacoes === 1) {
          await rota.fulfill({
            status: 503,
            json: { error: { code: "indisponivel", message: "Tente de novo." } },
          });
        } else await rota.fulfill({ json: { data: {} } });
      });
      await page.goto(ENDERECOS.drive);
      const nome = "Plano de ensino.pdf";
      const novoNome = "Plano de ensino atualizado.pdf";
      await page.locator('input[aria-label="Adicionar arquivo"]').setInputFiles({
        name: nome,
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
      });
      const lista = page.getByRole("list", { name: "Envios" });
      await lista.getByRole("button", { name: "Escolher outro nome" }).click();
      const dialogo = page.getByRole("dialog", { name: "Escolher outro nome" });
      await dialogo.getByRole("textbox", { name: "Nome" }).fill(novoNome);
      await fotografar(page, largura, tema, `outro-nome/${largura}/${tema}.png`);
      await dialogo.getByRole("button", { name: "Escolher outro nome" }).click();
      for (const recusa of recusas.slice(1)) {
        await expect(lista.getByText(recusa.message)).toBeVisible();
        await lista.getByRole("button", { name: "Tentar de novo" }).click();
      }
      await expect(lista.getByText("Tente de novo.")).toBeVisible();
      expect(registros.map(({ changes }) => changes.name.next)).toEqual([
        nome,
        novoNome,
        novoNome,
        novoNome,
        novoNome,
      ]);
      expect(new Set(registros.map(({ operation_id }) => operation_id)).size).toBe(5);
      expect(envios).toBe(1);
      await lista.getByRole("button", { name: "Tentar de novo" }).click();
      await expect(lista).toHaveCount(0);
      expect(confirmacoes).toBe(2);
      expect(reservas).toBe(5);
      expect(envios).toBe(1);
    });

    test(`capturas do Drive em ${largura}, tema ${tema}`, async ({
      page,
      app,
      casca,
      browserName,
    }) => {
      test.skip(
        process.env.MC21_CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium",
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
      await page.getByRole("button", { name: "Renomear", exact: true }).click();
      await expect(dialogo("Renomear")).toBeVisible();
      await capturar("renomear");
      await page.keyboard.press("Escape");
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
      cenario.liberarEnvios();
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
      await page.goto(ENDERECOS.drive);
      await expect(page.getByText("Não foi possível carregar o Drive.")).toBeVisible({
        timeout: 10_000,
      });
      await capturar("erro");
    });
  }
}
