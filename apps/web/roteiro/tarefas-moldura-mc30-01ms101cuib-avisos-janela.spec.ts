// capturas: mc30-01ms101cuib --project=memoria --project=safari --data-de-hoje
/** A própria janela, com ponte de teste e banco local ou avisos do sistema simulados, sem rede. */
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { build } from "vite";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";

const origem = "https://moldura.invalid";
const arquivos = new Map<string, string | Buffer>();
test.beforeAll(async () => {
  const pacote = await build({
    configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
    plugins: [
      {
        name: "avisos-sinteticos",
        enforce: "pre",
        transform(code, id) {
          if (!id.endsWith("/local/tela/avisos.tsx")) return;
          return (
            'import { criarOperacao } from "@app/cliente/dados";\n' +
            code.replace(
              "const { dados } = useCliente();",
              `
            const { dados, ids, relogio } = useCliente();
            const send = async (command,entity_id,observed_version,changes) => {
              const receipt = await dados.enviar(criarOperacao({command,entity_id,observed_version,changes},{ids,relogio}));
              if (receipt.result!=="applied") throw Error("comando recusado "+command);
              return entity_id;
            };
            window.noticeProof = {send, list:()=>dados.consultar("proximasNotificacoes"),
              create:(name,fields)=>send(name,ids.novo(),null,Object.fromEntries(Object.entries(fields).map(([key,next])=>[key,{next}]))),
            };`,
            )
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

const erros: string[] = [];

async function abrir(page: Page, tema: "claro" | "grafite" = "claro", mode = "on") {
  erros.length = 0;
  const disco = armazemDoMac();
  const pasta = pastaEmMemoria();
  pasta.situar("disponivel");
  pasta.porFora.escrever("Roteiro.md", "Levar o mapa e as aquarelas.");
  const ponte = ponteEmMemoria(pasta, new EventTarget());
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.emulateMedia({
    colorScheme: tema === "grafite" ? "dark" : "light",
    reducedMotion: "reduce",
  });
  page.on("pageerror", (e) => erros.push(e.message));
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
      if (mensagem.type === "copiaLocal" && mensagem.action === "estado")
        return {
          contract,
          ok: true,
          data: {
            pasta: null,
            ultima: null,
            chaveConfirmada: false,
            emAndamento: false,
            erro: null,
          },
        };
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
  const commands: string[] = [];
  let state = "off";
  let pending: Entry[] = [];
  await page.exposeFunction("nativeRequest", (command: string) => {
    commands.push(command);
    if (command === "ready") return "ready";
    if (command === "enable") state = mode;
    if (command === "disable") state = "off";
    if (command.startsWith("[") && state === "on") pending = JSON.parse(command);
    if (state !== "on") pending = [];
    return state;
  });
  await page.addInitScript(() => {
    const channel = (fn: string) => ({ postMessage: (m: unknown) => Reflect.get(window, fn)(m) });
    Object.assign(window, {
      webkit: {
        messageHandlers: { ponte: channel("pedido"), localNotifications: channel("nativeRequest") },
      },
    });
  });
  await page.clock.setFixedTime(new Date("2027-01-16T14:00:00Z"));
  await page.goto(`${origem}/index.html`);
  // Antes e depois da junção com a primeira abertura, comece sem modelo.
  const skip = botao(page, "Pular configuração");
  const empty = page.locator(".tarefas-vazia");
  await expect(skip.or(empty)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await expect(empty).toBeVisible();
  await expect(page.locator(".menu-assinatura")).toBeVisible();
  await expect.poll(() => commands.includes("[]")).toBe(true);
  await page.context().setOffline(true);
  return { commands, rows: () => pending };
}

test.use({ locale: "pt-BR", timezoneId: "America/Fortaleza" });
test.afterEach(() => expect(erros).toEqual([]));
type Entry = { id: string; item: string; tipo: string; titulo: string; disparo: string };
const bell = (page: Page) => page.locator(".notice-button");
const modal = (page: Page) => page.locator("dialog[open]").last();

async function shot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("body,main,dialog[open],.notice-settings,.avisos-lista")].every(
        (el) => el.scrollWidth <= el.clientWidth + 2,
      ),
    ),
  ).toBe(true);
  if (process.env.CAPTURAS)
    await page.screenshot({
      path: `../../test-results/fidelidade/avisos/${test.info().project.name}-${name}.png`,
      animations: "disabled",
    });
}

async function seed(page: Page) {
  await page.evaluate(async () => {
    const { create, send } = Reflect.get(window, "noticeProof");
    const id = await create("criarTarefa", {
      title: "Revisar as pranchas",
      description: "",
      due_on: "2027-01-17",
      due_time: "15:00",
    });
    await send("marcarAviso", id, null, {
      item_type: { next: "tarefa" },
      lead: { next: "na_hora" },
      hour: { next: null },
    });
    await create("criarContaAPagar", {
      name: "Papel R$ 480,00",
      amount_cents: 12345,
      due_on: "2027-01-17",
      alert_time: "11:00",
    });
    await create("criarEvento", {
      title: "Visita ao ateliê",
      category: "work",
      location: "",
      description: "",
      quando: {
        schedule: {
          date: "2027-01-17",
          time: "09:30",
          time_zone: "America/Fortaleza",
          duration_minutes: 30,
        },
        recurrence: null,
      },
    });
  });
  await bell(page).click();
  await expect(page.locator(".avisos-linha")).toHaveCount(3);
}

async function settings(page: Page) {
  await botao(page, "Preferências").click();
  await expect(page.locator(".notice-settings")).toBeFocused();
  await expect(page.locator("#notice-status")).toContainText("pede permissão");
  await expect(page.locator(".notice-settings")).not.toContainText("e-mail");
}

for (const theme of ["claro", "grafite"] as const) {
  test(`Avisos · teclado e central sem permissão · ${theme}`, async ({ page }) => {
    const { commands, rows } = await abrir(page, theme, "denied");
    await bell(page).press("Enter");
    await expect(modal(page)).toContainText("Nenhum aviso marcado.");
    await shot(page, `${theme}-vazia`);
    await page.keyboard.press("Escape");
    await expect(bell(page)).toBeFocused();
    await seed(page);
    const sheet = await page.locator(".avisos-janela").evaluate((dialog) => ({
      end: getComputedStyle(dialog.querySelector(".dialogo-corpo") ?? dialog).backgroundImage,
      surface: getComputedStyle(dialog).backgroundColor,
    }));
    expect(sheet.end).toContain(sheet.surface);
    await shot(page, `${theme}-central`);
    await settings(page);
    await shot(page, `${theme}-ajustes`);
    expect(commands).not.toContain("enable");
    await botao(page, "Ligar avisos no Mac").press("Enter");
    await expect(page.locator("#notice-status")).toContainText("bloqueou");
    expect(commands.filter((x) => x === "enable")).toHaveLength(1);
    expect(rows()).toEqual([]);
    await page.setViewportSize({ width: 390, height: 680 });
    await page.locator("#notice-status").scrollIntoViewIfNeeded();
    await expect(page.locator(".menu-local nav a").last()).toBeInViewport({ ratio: 0.99 });
    await shot(page, `${theme}-negada`);
    await bell(page).click();
    await expect(page.locator(".avisos-linha")).toHaveCount(3);
    await shot(page, `${theme}-estreita`);
    await page.locator(".avisos-linha").filter({ hasText: "Revisar as pranchas" }).click();
    await botao(page, "Abrir tarefa").click();
    await expect(modal(page).locator('textarea[id$="-titulo"]')).toHaveValue("Revisar as pranchas");
  });
  test(`Avisos · preferência por origem, privacidade e antecedência · ${theme}`, async ({
    page,
  }) => {
    const { rows } = await abrir(page, theme);
    await seed(page);
    await settings(page);
    await botao(page, "Ligar avisos no Mac").click();
    await expect.poll(() => rows().length).toBe(3);
    await page.getByLabel("Avisos de tarefas", { exact: true }).uncheck();
    await expect.poll(() => rows().length).toBe(2);
    await page.getByLabel("Avisos de tarefas", { exact: true }).check();
    await expect.poll(() => rows().length).toBe(3);
    await page.evaluate(async () =>
      Reflect.get(window, "noticeProof").send(
        "mudarValoresOcultos",
        "00000000-0000-7000-8000-000000000001",
        1,
        { hidden: { seen: false, next: true } },
      ),
    );
    await expect
      .poll(() => rows().find((r) => r.tipo === "contaapagar")?.titulo)
      .toBe("Conta a pagar");
    await bell(page).click();
    await expect(modal(page)).toContainText("Conta a pagar");
    await expect(modal(page)).not.toContainText(/480|123,45/);
    await shot(page, `${theme}-ocultos`);
    await page.locator(".avisos-linha").filter({ hasText: "Revisar as pranchas" }).click();
    await botao(page, "Abrir tarefa").click();
    await botao(page, "Aviso").click();
    await modal(page).getByLabel("Avisar", { exact: true }).selectOption("1_hora");
    await shot(page, `${theme}-tarefa`);
    await botao(modal(page), "Salvar").click();
    await expect
      .poll(() => rows().find((r) => r.tipo === "tarefa")?.disparo)
      .toBe("2027-01-17T17:00:00.000Z");
  });
}
test("Avisos · horário passado, histórico e adiar", async ({ page }) => {
  const { rows } = await abrir(page);
  await seed(page);
  await settings(page);
  await botao(page, "Ligar avisos no Mac").click();
  await expect.poll(() => rows().length).toBe(3);
  await page.clock.setFixedTime(new Date("2027-01-17T18:02:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("casca:avisos")));
  await expect.poll(() => rows().length).toBe(0);
  await bell(page).click();
  await botao(page, "Histórico").click();
  await page.locator(".avisos-linha").filter({ hasText: "Revisar as pranchas" }).click();
  await shot(page, "historico");
  await botao(page, "Adiar 10 minutos").click();
  await expect.poll(() => rows().map((r) => r.disparo)).toEqual(["2027-01-17T18:12:00.000Z"]);
});

test("Avisos · o histórico abre o compromisso certo entre dois com o mesmo nome", async ({
  page,
}) => {
  await abrir(page);
  await page.evaluate(async () => {
    const { create } = Reflect.get(window, "noticeProof");
    for (const [time, location] of [
      ["09:00", "Sala azul"],
      ["10:00", "Sala verde"],
    ]) {
      await create("criarEvento", {
        title: "Oficina",
        category: "work",
        location,
        description: "",
        quando: {
          schedule: {
            date: "2027-01-17",
            time,
            time_zone: "America/Fortaleza",
            duration_minutes: 30,
          },
          recurrence: null,
        },
      });
    }
  });
  await page.clock.setFixedTime(new Date("2027-01-17T15:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("casca:avisos")));
  await expect(bell(page)).toHaveAccessibleName("Avisos, 2 não vistos");
  await bell(page).click();
  await expect(botao(page, "Histórico")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".avisos-linha").filter({ hasText: "09:50" }).click();
  await botao(page, "Abrir na Agenda").click();
  await expect(modal(page)).toContainText("Sala verde");
  await expect(modal(page)).toContainText("17/01/2027");
  await shot(page, "aberto-pelo-historico");
});

test("Avisos · Ajustes na janela compacta e clique com a central aberta", async ({ page }) => {
  await abrir(page);
  for (const width of [320, 390, 540, 560]) {
    await page.setViewportSize({ width, height: 600 });
    await expect
      .poll(() =>
        page
          .locator(".menu-local nav a")
          .evaluateAll(
            (items) =>
              items.length === 9 && items.every((el) => el.getBoundingClientRect().width >= 29),
          ),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.locator('a[href="#ajustes"]')).toBeInViewport({ ratio: 0.99 });
  await seed(page);
  await settings(page);
  await expect(page.getByLabel("Avisos de tarefas", { exact: true })).toBeInViewport();
  await shot(page, "preferencias-compactas");
  await bell(page).click();
  await expect(page.locator(".avisos-linha")).toHaveCount(3);
  await page.evaluate(async () => {
    const item = (await Reflect.get(window, "noticeProof").list()).notificacoes.find(
      (r: Entry) => r.tipo === "tarefa",
    );
    window.dispatchEvent(new CustomEvent("casca:abrirAviso", { detail: item }));
  });
  await expect(modal(page)).toHaveAccessibleName("Central de avisos");
  await page.keyboard.press("Escape");
  await expect(modal(page).locator('textarea[id$="-titulo"]')).toHaveValue("Revisar as pranchas");
});

