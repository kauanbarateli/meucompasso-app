// capturas: MC30-01MS18C --project=next
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import type { Page } from "@playwright/test";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";

const directory = fileURLToPath(new URL("../../../test-results/fidelidade/", import.meta.url));

async function checkScreen(page: Page, estado: string) {
  const surfaces = page.locator(".cofre-cartao, .cofre-lista, .cofre-detalhe");
  await expect(surfaces.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => window.scrollTo(0, 0)));
  for (const tema of ["claro", "grafite"] as const) {
    await page.emulateMedia({
      colorScheme: tema === "claro" ? "light" : "dark",
      reducedMotion: "reduce",
    });
    await page.evaluate((cor) => document.documentElement.setAttribute("data-mc-theme", cor), tema);
    for (const largura of [1440, 390]) {
      await page.setViewportSize({ width: largura, height: largura === 390 ? 844 : 900 });
      const context = `${estado} · ${tema} · ${largura}`;
      expect
        .soft(await page.evaluate(() => document.documentElement.scrollWidth), context)
        .toBeLessThanOrEqual(largura);
      const transparent = await surfaces.evaluateAll((elements) =>
        elements
          .filter((element) => {
            const style = getComputedStyle(element);
            return (
              style.backgroundColor.startsWith("rgba(") ||
              style.backgroundImage !== "none" ||
              style.backdropFilter !== "none"
            );
          })
          .map((element) => element.className),
      );
      expect.soft(transparent, context).toEqual([]);
      // A foto da página inteira pode pôr a barra fixa no meio dos dados.
      // No celular, vá até o detalhe como a pessoa faria e teste os pontos de toque.
      await page.evaluate(
        (detail) => {
          window.scrollTo(0, detail ? document.documentElement.scrollHeight : 0);
        },
        largura === 390 && estado === "item",
      );
      if (largura === 390) {
        const controls = page.locator(
          estado === "item" ? ".cofre-detalhe button" : ".cofre-cartao button, .cofre-lista button",
        );
        const covered = await controls.evaluateAll((buttons) =>
          buttons
            .filter((button) => {
              const box = button.getBoundingClientRect();
              const top = document.elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2,
              );
              return box.height && !button.contains(top);
            })
            .map((button) => button.textContent?.trim()),
        );
        expect.soft(covered, context).toEqual([]);
      }
      // A chave é da conta descartável, mas nem ela deve aparecer nos PNGs públicos.
      const options = {
        diretorio: directory,
        fullPage: false,
        mask: [page.locator("output.cofre-chave")],
        maskColor: await page
          .locator(".cofre-tela")
          .evaluate((element) => getComputedStyle(element).color),
      };
      await capturarParaAprovacao(
        page,
        { ticket: "MS-18", titulo: "Cofre", tela: "cofre", estado, tema, largura },
        options,
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("o Cofre mantém superfícies sólidas da criação ao bloqueio, à troca e à perda de acesso", async ({
  browser,
  casca,
}) => {
  test.skip(casca !== "next", "Só a conta sintética liberada neste servidor tem Cofre.");
  test.setTimeout(210_000);
  const account = await criarConta();
  const service = await subirComCofre("start", account.titular);
  const context = await browser.newContext({
    baseURL: service.origem,
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  });
  try {
    const page = await context.newPage();
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const password = page.getByLabel("Senha do Cofre", { exact: true });
    const phrase = `Frase sintética de prova ☆ ${randomBytes(8).toString("hex")}`;
    await entrar(page, account);
    await page.goto("/cofre");
    await button("Configurar Cofre").first().click();
    await expect(password).toHaveAttribute("type", "password");
    await checkScreen(page, "criar");
    await password.fill(phrase);
    await page.getByRole("checkbox", { name: /ninguém recupera/ }).check();
    await button("Gerar chave").click();
    const key = page.getByLabel("Chave de recuperação", { exact: true });
    await expect(key).toBeVisible({ timeout: 30_000 });
    await expect(button("Continuar")).toBeDisabled();
    await expect(page.locator("output.cofre-chave")).toBeVisible();
    await checkScreen(page, "chave-ocultada");
    const groups = ((await key.textContent()) ?? "").split("-");
    // O clique real liga e desliga o modo isolado de impressão na mesma pilha.
    // Repita só esse atributo durante page.pdf, com um marcador sem credencial.
    const output = page.locator("output.cofre-chave code");
    const sample = groups
      .map((part, index) =>
        (index % 2 ? "TESTE" : "FICTI").repeat(part.length).slice(0, part.length),
      )
      .join("-");
    await page.evaluate(() => {
      window.print = () => {
        if (document.documentElement.hasAttribute("data-imprimir-cofre")) {
          document.documentElement.dataset.provaPapel = "sim";
        }
      };
    });
    await button("Imprimir").click();
    await expect(page.locator("html[data-prova-papel=sim]:not([data-imprimir-cofre])")).toHaveCount(
      1,
    );
    await output.evaluate((node, value) => {
      node.textContent = value;
      document.documentElement.setAttribute("data-imprimir-cofre", "");
    }, sample);
    const results: unknown[] = [];
    for (const theme of ["claro", "grafite"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-mc-theme", t), theme);
      await page.emulateMedia({
        media: "print",
        colorScheme: theme === "claro" ? "light" : "dark",
      });
      if ((await output.textContent()) !== sample)
        throw Error("O marcador de prova não foi aplicado.");
      const visibility = await output.evaluate((node) => getComputedStyle(node).visibility);
      const pdf = await page.pdf({
        format: "A4",
        printBackground: false,
        displayHeaderFooter: false,
        tagged: false,
      });
      const plain = spawnSync("pdftotext", ["-", "-"], { input: pdf, encoding: "utf8" });
      const prefix = directory + "Papel/" + theme;
      mkdirSync(directory + "Papel", { recursive: true });
      const ppm = spawnSync("pdftoppm", ["-png", "-r", "96", "-singlefile", "-", prefix], {
        input: pdf,
      });
      const render =
        ppm.status === 0
          ? "pdftoppm"
          : spawnSync(
                "gs",
                [
                  "-q",
                  "-dSAFER",
                  "-dBATCH",
                  "-dNOPAUSE",
                  "-sDEVICE=png16m",
                  "-r96",
                  "-sOutputFile=" + prefix + ".png",
                  "-",
                ],
                { input: pdf },
              ).status === 0
            ? "gs"
            : "sem raster";
      const raw = pdf.toString("latin1");
      const streams = Array.from(
        raw.matchAll(/\bstream\r?\n([\s\S]*?)\r?\n?endstream/g),
        ([, body = ""]) => {
          try {
            return inflateSync(Buffer.from(body, "latin1")).toString("latin1");
          } catch {
            return "";
          }
        },
      );
      const glyphs = new Map<number, string>();
      for (const data of streams.filter((s) => s.includes("begincmap"))) {
        for (const pair of data.matchAll(
          /<([0-9a-f]{4})>[ \t]*<([0-9a-f]{4})>(?:[ \t]+<([0-9a-f]{4})>)?[ \t]*\r?$/gim,
        )) {
          const start = parseInt(pair[1] ?? "", 16);
          const stop = pair[3] ? parseInt(pair[2] ?? "", 16) : start;
          const first = parseInt(pair[3] ?? pair[2] ?? "", 16);
          if (stop - start < 512)
            for (let i = start; i <= stop; i++)
              glyphs.set(i, String.fromCharCode(first + i - start));
        }
      }
      const decoded = streams
        .flatMap((s) =>
          Array.from(s.matchAll(/\bBT\b([\s\S]*?)\bET\b/g), ([, ops = ""]) =>
            Array.from(ops.matchAll(/<([\da-f]+)>/gi), ([, run = ""]) =>
              (run.match(/.{4}/g) ?? []).map((id) => glyphs.get(parseInt(id, 16)) ?? "?").join(""),
            ).join(""),
          ),
        )
        .join("");
      const content = (plain.status === 0 ? plain.stdout : decoded).replace(/\s/g, "");
      const paper = await output.evaluate((node) => {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        return { ink: style.color, x: box.left, y: box.top, width: box.width, height: box.height };
      });
      const record = {
        theme,
        visibility,
        paper,
        render,
        reader: plain.status === 0 ? "pdftotext" : "ToUnicode",
        bytes: pdf.length,
        pages: (raw.match(/\/Type\s*\/Page\b/g) ?? []).length,
        onlySample: content === sample,
        length: content.length,
        expected: sample.length,
      };
      results.push(record);
      expect.soft(record.visibility).toBe("visible");
      expect.soft(record.pages).toBe(1);
      expect.soft(record.onlySample).toBe(true);
    }
    await test
      .info()
      .attach("diagnosticos-das-capturas.txt", {
        body: JSON.stringify(results, null, 2),
        contentType: "text/plain",
      });
    await output.evaluate((node, value) => {
      node.textContent = value;
      document.documentElement.removeAttribute("data-imprimir-cofre");
    }, groups.join("-"));
    await page.emulateMedia({ media: "screen" });
    await page.getByRole("checkbox", { name: /Anotei a chave/ }).check();
    await button("Continuar").click();
    const requested = page.getByRole("textbox", { name: /^Grupo \d+$/ });
    await expect(requested).toHaveCount(2);
    for (const field of await requested.all()) {
      const number = await field.evaluate((input) =>
        Number((input as HTMLInputElement).labels?.[0]?.textContent?.split(" ").at(-1)),
      );
      await field.fill(groups[number - 1] ?? "");
    }
    await button("Confirmar chave").click();
    await expect(page.getByText("Chave confirmada")).toBeVisible({ timeout: 30_000 });
    await button("Desbloquear").first().click();
    await expect(password).toBeVisible();
    await checkScreen(page, "acesso");
    await button("Usar chave de recuperação").click();
    await expect(page.getByLabel("Chave de recuperação", { exact: true })).toHaveAttribute(
      "type",
      "password",
    );
    await checkScreen(page, "recuperar");
    await button("Cancelar").click();
    await button("Perdi a senha e a chave").click();
    await expect(button("Apagar o Cofre")).toBeDisabled();
    await checkScreen(page, "perda");
    await button("Voltar").click();
    await password.fill(phrase);
    await button("Desbloquear").click();
    await expect(page.getByRole("heading", { name: "Itens privados" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Carregando itens…")).toHaveCount(0);
    await checkScreen(page, "aberto");
    await button("Novo item").click();
    await page.getByLabel("Título").fill("Clube de leitura");
    await page.getByLabel("Usuário", { exact: true }).fill("leitura@exemplo.invalid");
    await page.getByLabel("Senha", { exact: true }).fill("Exemplo de teste");
    await button("Guardar").click();
    await expect(button("Clube de leitura, Login")).toBeVisible();
    await expect(page.getByText("Exemplo de teste")).toHaveCount(0);
    await expect(button("Mostrar senha")).toBeVisible();
    await button("Mostrar senha").focus();
    await page.keyboard.press("Tab");
    await expect(button("Copiar senha")).toBeFocused();
    await checkScreen(page, "item");
    await button("Trocar senha e chave").click();
    await expect(page.getByLabel("Senha atual do Cofre")).toHaveAttribute("type", "password");
    await checkScreen(page, "troca");
    await button("Cancelar").click();
    await button("Bloquear").click();
    await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(page.getByText("Clube de leitura")).toHaveCount(0);
    await checkScreen(page, "bloqueado");
  } finally {
    await context.close();
    await service.parar();
  }
});
