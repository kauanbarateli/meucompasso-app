// capturas: mc30-01ms104reg --project=memoria --project=safari --data-de-hoje
/** A própria janela, com a porta de cópia em memória e disco e pasta de teste. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

test.use({
  locale: "pt-BR",
  timezoneId: "America/Fortaleza",
  trace: "off",
  video: "off",
  screenshot: "off",
});
const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    plugins: [
      {
        name: "copia-em-memoria",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/pagina/principal.tsx")) return;
          return (
            'import { copiaEmMemoria } from "../tela/tests/copia-memoria.tsx";\n' +
            code.replace("copia={copiaDoMac()}", "copia={copiaEmMemoria()}")
          );
        },
      },
    ],
    build: { write: false },
    logLevel: "error",
  });
  for (const parte of Array.isArray(pacote) ? pacote : [pacote]) {
    if (!("output" in parte)) continue;
    for (const item of parte.output)
      arquivos.set(
        `/${item.fileName}`,
        item.type === "chunk" ? item.code : Buffer.from(item.source),
      );
  }
});

const botao = (p: Page | Locator, name: string) => p.getByRole("button", { name, exact: true });
const link = (p: Page, name: string) => p.getByRole("link", { name, exact: true });
const erros: string[] = [];

async function abrir(
  page: Page,
  tema: "claro" | "grafite" = "claro",
  disponivel: boolean | "aguardar" = true,
) {
  erros.length = 0;
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.clock.setFixedTime(new Date("2027-01-13T12:00:00Z"));
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", () => erros.push("Falha inesperada na página"));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const body = arquivos.get(url.pathname);
    if (url.origin !== origem || !body) {
      erros.push(url.pathname);
      return route.abort();
    }
    const contentType = url.pathname.endsWith(".html")
      ? "text/html; charset=utf-8"
      : url.pathname.endsWith(".css")
        ? "text/css"
        : url.pathname.endsWith(".svg")
          ? "image/svg+xml"
          : "application/javascript";
    return route.fulfill({ body, contentType });
  });
  await page.exposeFunction(
    "pedido",
    async (mensagem: {
      type: string;
      caminho?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    }) => {
      const contract = "ponte-mac/v1";
      if (mensagem.type === "fotos" && mensagem.action === "ler")
        return { contract, ok: true, data: null };
      if (mensagem.type === "notas") {
        if (mensagem.action === "parar") return { contract, ok: true, data: null };
        return ponte.canal.postMessage(mensagem);
      }
      if (mensagem.action === "motorLer")
        return { contract, ok: true, data: { ...(await disco.porta.carregar()), proxima: null } };
      if (mensagem.action !== "motorGravar") {
        erros.push(mensagem.action);
        throw new Error(mensagem.action);
      }
      const revisao = await disco.porta.gravar(mensagem.revisao, mensagem.mudancas);
      return { contract, ok: true, data: { revisao } };
    },
  );
  await page.addInitScript(() => {
    const ponte = { postMessage: (message: unknown) => Reflect.get(window, "pedido")(message) };
    Object.assign(window, { webkit: { messageHandlers: { ponte } } });
  });
  await page.goto(
    `${origem}/index.html${disponivel === "aguardar" ? "?aguardar" : disponivel ? "" : "?sem-porta"}`,
  );
  if (disponivel) await page.getByRole("button", { name: "Pular configuração" }).click();
  await expect(page.locator(".tarefas-vazia")).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await page.context().setOffline(true);
}

test.afterEach(() => expect(erros).toEqual([]));

const preparar = (p: Page, modo: string, valor = "") =>
  p.evaluate(
    ([acao, dado]) => {
      Reflect.get(window, "simuladorDaCopia").preparar(acao, dado);
    },
    [modo, valor],
  );
const digitar = (p: Page, certa = true) =>
  p.evaluate((ok) => {
    Reflect.get(window, "simuladorDaCopia").digitar(ok);
  }, certa);
const chamadas = (p: Page, acao: string) =>
  p.evaluate(
    (nome): number =>
      Reflect.get(window, "simuladorDaCopia").chamadas.filter((m: string) => m === nome).length,
    acao,
  );
const sigilo = (p: Page) =>
  p.evaluate((): boolean => Reflect.get(window, "simuladorDaCopia").sigilo());
const visivel = (p: Page) =>
  p.evaluate((): boolean => Reflect.get(window, "simuladorDaCopia").visivel());
const caixa = (p: Page) => p.locator(".copia-dialogo[open]");
const campo = (p: Page) => p.locator("#entrada-recuperacao");
const vazio = (p: Page) => campo(p).evaluate((el) => (el as HTMLInputElement).value.length === 0);

async function foto(p: Page, nome: string) {
  await p.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (img) => img.decode()));
  });
  expect(
    await p.evaluate(() =>
      [...document.querySelectorAll("main, .menu, body, dialog[open], .dialogo-corpo")].every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  if (process.env.CAPTURAS)
    await p.screenshot({
      path: `../../test-results/fidelidade/moldura/${test.info().project.name}-${nome}.png`,
      animations: "disabled",
      scale: "css",
      mask: [p.locator("dialog code:visible")],
      maskColor: "#777980",
    });
}

const abrirAjustes = async (p: Page) => {
  await link(p, "Ajustes").click();
  await expect(p.locator("#ajustes h1")).toBeFocused();
};
const abrirCopias = async (p: Page) => {
  await botao(p, "Cópia de segurança").click();
  await expect(p.locator(".copias h1")).toBeFocused();
};
async function configurada(p: Page, tema: "claro" | "grafite") {
  await abrir(p, tema);
  await preparar(p, "historico");
  await abrirAjustes(p);
  await abrirCopias(p);
  await expect(botao(p, "Copiar agora")).toBeEnabled();
}
async function conferir(p: Page) {
  await expect(campo(p)).toBeFocused();
  await digitar(p);
  await botao(p, "Escolher arquivo…").click();
}

test("Sem o motor de cópias, a janela mantém os ajustes anteriores", async ({ page }) => {
  await abrir(page, "claro", false);
  await abrirAjustes(page);
  await expect(botao(page, "Cópia de segurança")).toHaveCount(0);
  await expect(link(page, "Ajustes")).not.toHaveAttribute("aria-description", /.+/);
  await expect(page.locator("#nome-local")).toBeVisible();
});

for (const tema of ["claro", "grafite"] as const) {
  test(`${tema} · carregamento, recusa da chave e saída pelo teclado`, async ({ page: p }) => {
    await abrir(p, tema, "aguardar");
    await abrirAjustes(p);
    await expect(p.locator("#copia-situacao")).toHaveText("Consultando…");
    await foto(p, `${tema}-consultando-ajustes`);
    await abrirCopias(p);
    await expect(p.getByText("Consultando as cópias…")).toBeVisible();
    await expect(botao(p, "Restaurar cópia…")).toBeDisabled();
    await foto(p, `${tema}-carregando`);
    await preparar(p, "historico");
    await preparar(p, "seguir");
    await expect(botao(p, "Mostrar chave")).toBeEnabled();
    await preparar(p, "falhar", "sem_permissao");
    await botao(p, "Mostrar chave").click();
    await expect(caixa(p).getByRole("alert")).toContainText("gravar");
    await expect(botao(p, "Já anotei")).toHaveCount(0);
    expect(await sigilo(p)).toBe(true);
    await foto(p, `${tema}-sem-chave`);
    await p.keyboard.press("Escape");
    await expect(botao(p, "Mostrar chave")).toBeFocused();
    await botao(p, "Confirmar chave").click();
    await expect(campo(p)).toBeFocused();
    await digitar(p);
    await p.keyboard.press("Escape");
    await expect(botao(p, "Confirmar chave")).toBeFocused();
    await botao(p, "Confirmar chave").click();
    await expect(campo(p)).toBeFocused();
    expect(await vazio(p)).toBe(true);
    expect(await chamadas(p, "confirmarChave")).toBe(0);
  });

  test(`${tema} · primeira cópia, listagem e mudança de pasta`, async ({ page: p }) => {
    const imagem = (vista: string) => foto(p, `${tema}-${vista}`);
    await abrir(p, tema);
    await expect(link(p, "Ajustes")).toHaveAttribute("aria-description", /Ainda/);
    await expect(p.getByRole("dialog")).toHaveCount(0);
    await abrirAjustes(p);
    await imagem("ajustes");
    await abrirCopias(p);
    await expect(botao(p, "Mostrar chave")).toHaveCount(0);
    await imagem("inicio");
    await preparar(p, "cancelar", "escolherPasta");
    await botao(p, "Escolher pasta…").click();
    await expect(botao(p, "Escolher pasta…")).toBeEnabled();
    await preparar(p, "pausar", "escolherPasta");
    await botao(p, "Escolher pasta…").click();
    await expect(botao(p, "Restaurar cópia…")).toBeDisabled();
    await imagem("escolhendo");
    await preparar(p, "seguir");
    await expect(botao(p, "Copiar agora")).toBeEnabled();
    await imagem("pasta");
    await botao(p, "Ver cópias").click();
    await expect(p.getByText("Nenhuma cópia encontrada nesta pasta.")).toBeVisible();
    await imagem("vazia");
    await preparar(p, "pausar", "copiarAgora");
    await botao(p, "Copiar agora").click();
    await expect(botao(p, "Mostrar chave")).toBeDisabled();
    await expect(botao(p, "Trocar pasta…")).toBeDisabled();
    await imagem("copiando");
    await preparar(p, "seguir");
    await expect(p.getByText("Cópia salva e conferida.")).toBeVisible();
    await expect(link(p, "Ajustes")).not.toHaveAttribute("aria-description", /.+/);
    await imagem("sucesso");
    await preparar(p, "historico");
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(p.locator(".copia-linha").filter({ hasText: "Última cópia" })).toContainText(
      "18:15",
    );
    await preparar(p, "pausar", "listar");
    await botao(p, "Ver cópias").click();
    await expect(botao(p, "Copiar agora")).toBeDisabled();
    await imagem("listando");
    await preparar(p, "seguir");
    await botao(p, "Atualizar lista").click();
    await expect(p.locator(".copias li")).toHaveCount(4);
    await expect(p.locator(".copias li").first()).toContainText("18:15");
    await expect(p.locator(".copias li").last()).toContainText("Sem pasta de notas");
    await imagem("lista");
    await p.setViewportSize({ width: 900, height: 600 });
    await imagem("compacta");
    await expect(p.getByText(/as cópias antigas ficam no disco anterior/)).toBeVisible();
    await botao(p, "Trocar pasta…").click();
    await expect(p.getByText("Maré", { exact: true })).toBeVisible();
    await expect(p.locator(".copia-retorno")).toHaveText(
      "As cópias antigas continuam no disco anterior.",
    );
    await expect(p.locator(".copias li")).toHaveCount(0);
    await botao(p, "Ajustes").click();
    await expect(botao(p, "Cópia de segurança")).toBeFocused();
    expect(await chamadas(p, "mostrarChave")).toBe(0);
    expect(await chamadas(p, "copiarAgora")).toBe(1);
  });

  test(`${tema} · só revela a pedido, apaga ao sair e ignora a resposta tardia`, async ({
    page: p,
  }) => {
    const imagem = (vista: string) => foto(p, `${tema}-${vista}`);
    await configurada(p, tema);
    expect(await chamadas(p, "mostrarChave")).toBe(0);
    await preparar(p, "pausar", "mostrarChave");
    await botao(p, "Mostrar chave").click();
    await expect(botao(p, "Já anotei")).toBeDisabled();
    await imagem("consultando");
    await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expect(caixa(p)).toHaveCount(0);
    await preparar(p, "seguir");
    expect(await sigilo(p)).toBe(true);
    await botao(p, "Mostrar chave").press("Enter");
    await expect.poll(() => visivel(p)).toBe(true);
    await imagem("anotar");
    await p.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await expect(caixa(p)).toHaveCount(0);
    expect(await sigilo(p)).toBe(true);
    await botao(p, "Mostrar chave").click();
    await botao(p, "Já anotei").click();
    await expect(campo(p)).toBeFocused();
    await expect(campo(p)).toHaveAttribute("type", "password");
    await expect(campo(p)).toHaveAttribute("autocomplete", "off");
    expect(await sigilo(p)).toBe(true);
    await imagem("confirmar");
    await digitar(p);
    await p.evaluate(() => window.dispatchEvent(new Event("blur")));
    expect(await vazio(p)).toBe(true);
    await digitar(p, false);
    await campo(p).press("Enter");
    await expect(caixa(p).getByRole("alert")).toContainText("chave digitada");
    expect(await vazio(p)).toBe(true);
    expect(await sigilo(p)).toBe(true);
    await imagem("chave_invalida");
    await digitar(p);
    await preparar(p, "pausar", "confirmarChave");
    await botao(p, "Confirmar").click();
    await expect(botao(p, "Confirmar")).toBeDisabled();
    expect(await vazio(p)).toBe(true);
    await imagem("confirmando");
    await preparar(p, "seguir");
    await expect(p.getByText("Anotação confirmada")).toBeVisible();
    await expect(caixa(p)).toHaveCount(0);
    await imagem("confirmada");
    await link(p, "Tarefas").click();
    await abrirAjustes(p);
    await abrirCopias(p);
    expect(await sigilo(p)).toBe(true);
    expect(await chamadas(p, "mostrarChave")).toBe(3);
  });

  test(`${tema} · conferir, cancelar, pedir o sim e restaurar uma única vez`, async ({
    page: p,
  }) => {
    const imagem = (vista: string) => foto(p, `${tema}-${vista}`);
    await configurada(p, tema);
    await botao(p, "Restaurar cópia…").click();
    await expect(campo(p)).toBeFocused();
    await imagem("restaurar");
    await preparar(p, "cancelar", "conferir");
    await conferir(p);
    await expect(caixa(p)).toHaveCount(0);
    await botao(p, "Restaurar cópia…").click();
    await preparar(p, "pausar", "conferir");
    await conferir(p);
    await expect(botao(p, "Escolher arquivo…")).toBeDisabled();
    expect(await vazio(p)).toBe(true);
    await imagem("conferindo");
    await preparar(p, "seguir");
    await expect(botao(p, "Cancelar")).toBeFocused();
    await expect(caixa(p).locator("dd")).toHaveText(["4.612", "128", "17", "94", "121", "6"]);
    await expect(caixa(p)).toContainText("18:15");
    await expect(caixa(p)).toContainText("Formato 2");
    await expect(caixa(p)).toContainText("pasta ao lado");
    await expect(caixa(p)).toContainText("reabra o app");
    await imagem("previa");
    await p.keyboard.press("Escape");
    await expect(botao(p, "Restaurar cópia…")).toBeFocused();
    expect(await chamadas(p, "restaurar")).toBe(0);
    await botao(p, "Restaurar cópia…").click();
    await conferir(p);
    await preparar(p, "cancelar", "restaurar");
    await botao(p, "Sim, restaurar").click();
    await expect(caixa(p)).toHaveCount(0);
    await botao(p, "Restaurar cópia…").click();
    await conferir(p);
    await preparar(p, "pausar", "restaurar");
    await botao(p, "Sim, restaurar").click();
    await p.keyboard.press("Escape");
    await expect(botao(p, "Sim, restaurar")).toBeDisabled();
    await imagem("restaurando");
    await preparar(p, "seguir");
    await expect(p.getByText("Cópia restaurada", { exact: true })).toBeFocused();
    await expect(p.locator(".copia-fim")).toContainText("Dados anteriores 13-01");
    await expect(p.locator(".copia-fim")).toContainText("Notas recuperadas");
    expect(await chamadas(p, "restaurar")).toBe(2);
    expect(await sigilo(p)).toBe(true);
    await imagem("restaurada");
  });

  test(`${tema} · Mac sem pasta configurada, arquivo sem notas`, async ({ page: p }) => {
    await abrir(p, tema);
    await preparar(p, "novo");
    await abrirAjustes(p);
    await abrirCopias(p);
    await botao(p, "Restaurar cópia…").click();
    await conferir(p);
    await expect(caixa(p)).toContainText("não inclui a pasta");
    await expect(caixa(p)).toContainText("próximas cópias");
    await foto(p, `${tema}-sem-notas`);
    await botao(p, "Sim, restaurar").click();
    await expect(p.locator(".copia-fim")).toContainText("reabra");
    await expect(p.locator(".copia-fim strong")).toHaveCount(0);
    await foto(p, `${tema}-novo`);
  });

  test(`${tema} · resposta perdida após o sim não leva a outra troca`, async ({ page: p }) => {
    await configurada(p, tema);
    await botao(p, "Restaurar cópia…").click();
    await conferir(p);
    await preparar(p, "falhar", "sem_resposta");
    await botao(p, "Sim, restaurar").click();
    await expect(p.locator(".copia-fim")).toContainText("conferir quais dados");
    await expect(p.getByRole("button")).toHaveCount(0);
    expect(await chamadas(p, "restaurar")).toBe(1);
    await foto(p, `${tema}-incerta`);
  });

  test(`${tema} · erros ao ler o arquivo e autorização de uso único`, async ({ page: p }) => {
    await configurada(p, tema);
    await botao(p, "Restaurar cópia…").click();
    for (const [codigo, trecho] of [
      ["copia_invalida", "outro"],
      ["copia_incompleta", "inteira"],
      ["versao_mais_nova", "Atualize"],
    ] as const) {
      await preparar(p, "falhar", codigo);
      await conferir(p);
      await expect(caixa(p).getByRole("alert")).toContainText(trecho);
      expect(await vazio(p)).toBe(true);
      expect(await sigilo(p)).toBe(true);
      await foto(p, `${tema}-${codigo}`);
    }
    await conferir(p);
    await preparar(p, "falhar", "confirmacao_invalida");
    await botao(p, "Sim, restaurar").click();
    await expect(caixa(p).getByRole("alert")).toContainText("validade");
    await expect(botao(p, "Sim, restaurar")).toHaveCount(0);
    await foto(p, `${tema}-confirmacao_invalida`);
    await conferir(p);
    await preparar(p, "falhar", "reabrir_app");
    await botao(p, "Sim, restaurar").click();
    await expect(p.locator(".copia-fim h1")).toHaveText("Reabra o app");
    await foto(p, `${tema}-reabrir_app`);
  });

  test(`${tema} · avisos da diária, retomada e cada falha do destino`, async ({ page: p }) => {
    await configurada(p, tema);
    await preparar(p, "ocupado", "sim");
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(botao(p, "Copiar agora")).toBeDisabled();
    await foto(p, `${tema}-ocupada`);
    await preparar(p, "ocupado", "nao");
    await preparar(p, "retomar");
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(p.getByText("Dados anteriores 12-01")).toBeVisible();
    await foto(p, `${tema}-reaberta`);
    for (const [codigo, trecho] of [
      ["sem_pasta", "Escolha"],
      ["disco_ausente", "Conecte"],
      ["sem_permissao", "gravar"],
      ["sem_espaco", "Libere espaço"],
      ["pasta_invalida", "fora"],
      ["notas_indisponiveis", "anexos"],
      ["origem_mudou", "edição"],
      ["banco_ilegivel", "dados locais"],
      ["em_andamento", "Aguarde"],
      ["sem_resposta", "Atualize"],
    ] as const) {
      await preparar(p, "falhar", codigo);
      await botao(p, "Copiar agora").click();
      await expect(p.locator(".copia-problema")).toContainText(trecho);
      expect(await sigilo(p)).toBe(true);
      await foto(p, `${tema}-${codigo}`);
    }
    await botao(p, "Ajustes").click();
    await expect(link(p, "Ajustes")).toHaveAttribute("aria-description", /Confira/);
    await foto(p, `${tema}-falhou`);
    await abrirCopias(p);
    await botao(p, "Copiar agora").click();
    await expect(p.getByText("Cópia salva e conferida.")).toBeVisible();
    await preparar(p, "falhar", "estado:sem_resposta");
    await p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(botao(p, "Restaurar cópia…")).toBeDisabled();
    await foto(p, `${tema}-indisponivel`);
    await botao(p, "Atualizar").click();
    await expect(botao(p, "Copiar agora")).toBeEnabled();
  });
}

