import { expect, type Page } from "@playwright/test";
import { abrirDestino } from "./abrir-destino.ts";

export async function prepararCopiaGoogle(page: Page, podeBaixar = true) {
  await page.evaluate((podeBaixar) => {
    const conexao = "00000000-0000-4000-8000-000000000101";
    const item = "00000000-0000-4000-8000-000000000102";
    window.memoria.googleContas = {
      servicos: [],
      conectando: [],
      conexoes: [
        {
          id: conexao,
          version: 1,
          servico: "google",
          nome: "Google",
          descricao: "Agenda",
          rotulo: "Conta sintética",
          situacao: "conectado",
          motivo: null,
          acesso: "consultar",
          conectadaEm: "2026-03-16T14:00:00.000Z",
          atualizadaEm: null,
          permissoes: [{ id: "consultar_drive", nome: "Arquivos escolhidos", concedida: true }],
        },
      ],
    };
    window.memoria.googleArquivos = {
      conta: "Conta sintética",
      itens: [
        {
          id: item,
          nome: "Documento sintético",
          destino: "https://drive.google.com/open?id=sintetico",
          disponivel: true,
        },
      ],
      mais: false,
    };
    window.memoria.googleMetadados = {
      disponivel: true,
      nome: "Documento sintético",
      tipo: "application/vnd.google-apps.document",
      nativo: true,
      tamanho: null,
      versao: "1",
      pode_baixar: podeBaixar,
      organizacao: "desconhecida",
    };
    window.memoria.googleCopias = [];
  }, podeBaixar);
  await abrirDestino(page, "/drive");
  await page.getByLabel("Conta Google").selectOption("00000000-0000-4000-8000-000000000101");
  await page.getByRole("button", { name: "Ver permissões" }).click();
  const permissoes = page.getByRole("dialog", { name: "Permissões do Google Drive" });
  await expect(permissoes).toContainText("Conta sintética · Arquivos escolhidos");
  await permissoes.getByRole("button", { name: "Voltar" }).click();
  await page.getByRole("button", { name: "Copiar ou vincular" }).click();
  await page
    .getByRole("dialog", { name: "Adicionar arquivo" })
    .getByRole("button", { name: "Guardar uma cópia" })
    .click();
}

export async function exercitarCopiaGoogle(page: Page) {
  const janela = page.getByRole("dialog", { name: "Guardar arquivo do Google Drive" });
  await expect(janela).toContainText("Alterações no original não mudam a cópia");
  await expect(janela).toContainText("Quando não conseguimos verificar a conta");
  await expect(janela.getByRole("button", { name: "Guardar cópia" })).toBeDisabled();
  await janela.getByRole("radio", { name: "Editável" }).check();
  await janela.getByRole("checkbox", { name: /Confirmo que posso guardar/ }).check();
  await page.evaluate(() => {
    window.memoria.perderRespostas = 1;
  });
  await janela.getByRole("button", { name: "Guardar cópia" }).click();
  await expect(janela).toContainText("Não foi possível confirmar o pedido");
  await janela.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(janela).toContainText("Copiando arquivo");
  await expect.poll(() => page.evaluate(() => window.memoria.googleCopias?.length)).toBe(1);
  expect(await page.evaluate(() => window.memoria.googleCopias?.[0]?.formato)).toBe("editavel");
  expect(await page.evaluate(() => window.memoria.enviosPorNome.copiarDoGoogle)).toBe(2);
  const operacoes = await page.evaluate(() => window.memoria.operacoesDeCopia ?? []);
  expect(operacoes[0]).toEqual(operacoes[1]);
  expect(operacoes[0]?.changes).toMatchObject({
    connection_id: { next: "00000000-0000-4000-8000-000000000101" },
    item_id: { next: "00000000-0000-4000-8000-000000000102" },
    formato: { next: "editavel" },
    versao_origem: { next: "1" },
    confirmou_organizacao: { next: true },
  });
  await janela.getByRole("button", { name: "Fechar" }).click();
  const lista = page.getByRole("region", { name: "Cópias do Google Drive" });
  await expect(lista).toContainText("Copiando");
  await lista.getByRole("button", { name: "Cancelar cópia" }).click();
  await expect(lista).toContainText("A cópia foi cancelada");
  const cancelamento = await page.evaluate(() => window.memoria.operacoesDeCopia?.at(-1));
  expect(cancelamento?.command).toBe("cancelarCopiaDoGoogle");
  expect(cancelamento?.changes).toEqual({ estado: { seen: "copiando", next: "falhou" } });
}

export async function provocarAceiteDaCopia(page: Page) {
  const janela = page.getByRole("dialog", { name: "Guardar arquivo do Google Drive" });
  await janela.getByRole("checkbox", { name: /Confirmo que posso guardar/ }).check();
  await page.evaluate(() => {
    window.memoria.proximaFalhaDeEnvio = "aceite_pendente";
  });
  await janela.getByRole("button", { name: "Guardar cópia" }).click();
}

export async function exercitarAceiteDaCopia(page: Page) {
  await provocarAceiteDaCopia(page);
  await retomarCopiaDepoisDoAceite(page);
}

export async function retomarCopiaDepoisDoAceite(page: Page) {
  const janela = page.getByRole("dialog", { name: "Guardar arquivo do Google Drive" });
  await expect(janela).toContainText("Leia e aceite os textos pendentes");
  await janela.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(
    janela.getByRole("checkbox", { name: /Confirmo que posso guardar/ }),
  ).not.toBeChecked();
  await expect.poll(() => page.evaluate(() => window.memoria.consultasDeCopia?.length)).toBe(2);
}

export async function exercitarDownloadProibido(page: Page) {
  const janela = page.getByRole("dialog", { name: "Guardar arquivo do Google Drive" });
  await expect(janela).toContainText("não permite baixá-lo");
  await expect(janela.getByRole("button", { name: "Vincular arquivo" })).toBeVisible();
  await expect(janela.getByRole("button", { name: "Guardar cópia" })).toHaveCount(0);
}

/** O andamento chega pela lista de cópias: a janela mostra o fim sem ser reaberta. */
export async function exercitarDesfechoDaCopia(
  page: Page,
  estado: "pronta" | "falhou",
  texto: string,
) {
  const janela = page.getByRole("dialog", { name: "Guardar arquivo do Google Drive" });
  await janela.getByRole("checkbox", { name: /Confirmo que posso guardar/ }).check();
  await janela.getByRole("button", { name: "Guardar cópia" }).click();
  await expect(janela).toContainText("Copiando arquivo");
  await page.evaluate((estado) => {
    const copia = window.memoria.googleCopias?.[0];
    if (!copia) return;
    copia.estado = estado;
    copia.motivo = estado === "falhou" ? "exportacao_grande" : null;
  }, estado);
  await expect(janela).toContainText(texto, { timeout: 10_000 });
  await expect(janela.getByRole("button", { name: "Vincular arquivo" })).toHaveCount(
    estado === "falhou" ? 1 : 0,
  );
  if (estado === "pronta") {
    await janela.getByRole("button", { name: "Ver pasta" }).click();
    await expect(janela).toBeHidden();
  }
}
