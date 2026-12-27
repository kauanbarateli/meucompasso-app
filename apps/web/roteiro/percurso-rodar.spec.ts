import { expect, test } from "@playwright/test";
import { caminhoDaCaptura } from "./capturas.ts";
import { QUADROS } from "./percurso-dos-quadros.ts";
import { limparDiagnostico, observarPagina } from "./percurso-observacao.ts";
import {
  corpoSintetico,
  dependenciasDoQuadro,
  diaDoServico,
  executarQuadro,
  motivoDaFalha,
  referenciaDoQuadro,
  tentarFotografia,
} from "./percurso-rodar.ts";

test("as datas do percurso acompanham o dia do serviço e atravessam o mês", () => {
  expect(diaDoServico({ data: { hoje: "2026-12-27" } })).toBe("2026-12-27");
  expect(diaDoServico({ data: { hoje: "2026-12-27" } }, -7)).toBe("2026-12-20");
  expect(diaDoServico({ data: { hoje: "2026-12-27" } }, 20)).toBe("2027-01-16");
  expect(() => diaDoServico({ data: { hoje: "não é um dia" } })).toThrow();
});

test("o relatório limita o motivo e remove endereço e e-mail", () => {
  expect(
    motivoDaFalha(
      new Error("falhou https://exemplo.invalid/caminho pessoa@exemplo.invalid\nsegundo detalhe"),
    ),
  ).toBe("falhou [endereço] [e-mail]");
  expect(motivoDaFalha(new Error("x".repeat(300)))).toHaveLength(200);
});

test("o relatório inclui o localizador sem perder o limite", () => {
  expect(
    motivoDaFalha(
      new Error("espera esgotada\nLocator: getByRole('button', { name: 'Abrir' })\nCall log:"),
    ),
  ).toBe("espera esgotada · Locator: getByRole('button', { name: 'Abrir' })");
  expect(
    motivoDaFalha(new Error(`${"x".repeat(180)}\n  - waiting for getByText('teste')`)),
  ).toContain("waiting for getByText('teste')");
  expect(
    motivoDaFalha(new Error(`${"x".repeat(180)}\n  - waiting for getByText('teste')`)),
  ).toMatch(/^.{1,200}$/);
});

test("o percurso identifica as preparações necessárias por quadro", () => {
  const quadro = (no: string) => {
    const achado = QUADROS.find((item) => item.no === no);
    if (!achado) throw new Error("Quadro ausente");
    return achado;
  };
  expect(dependenciasDoQuadro(quadro("21-6725"))).toContain("pareamento e transcrição");
  expect(dependenciasDoQuadro(quadro("21-6621"))).toContain("Cofre");
  expect(dependenciasDoQuadro(quadro("21-2138"))).toContain("vínculo com curso");
  expect(dependenciasDoQuadro(quadro("21-6664"))).toEqual(["conta"]);
  expect(dependenciasDoQuadro(quadro("11-87"))).toContain("primeira tarefa");
  expect(dependenciasDoQuadro(quadro("26-2564"))).toContain("fonte de tarefas para IA");
  expect(quadro("11-87").acao).toBe("resumo-tarefas");
  expect(quadro("21-6792").acao).toBe("nota-rapida");
  expect(dependenciasDoQuadro(quadro("21-4171"))).toContain("tarefas");
  expect(dependenciasDoQuadro(quadro("21-4505"))).toContain("pareamento e transcrição");
});

test("o nome da captura identifica quadro, tema e largura", () => {
  expect(
    caminhoDaCaptura({
      ticket: "MC15-03",
      titulo: "Sessão",
      tela: "quadro-21-6950",
      estado: "percurso",
      tema: "grafite",
      largura: 320,
    }),
  ).toBe("MC15-03/quadro-21-6950-percurso-grafite-320.png");
});

test("a referência identifica o quadro no Figma", () => {
  expect(referenciaDoQuadro("21-6950")).toEqual({
    no: "21-6950",
    figma: "https://www.figma.com/design/Xhio8PBMG0erbVpOVwTI1d/?node-id=21-6950",
  });
});

test("a falha de uma fotografia não impede a próxima", async () => {
  const falhas: string[] = [];
  const tentativas: string[] = [];
  for (const tema of ["claro", "grafite"]) {
    await tentarFotografia(
      async () => {
        tentativas.push(tema);
        if (tema === "claro") throw new Error("imagem indisponível");
      },
      (motivo) => falhas.push(motivo),
    );
  }
  expect(tentativas).toEqual(["claro", "grafite"]);
  expect(falhas).toEqual(["imagem indisponível"]);
});

test("quadro com erro é limpo e o próximo é tentado", async () => {
  const eventos: string[] = [];
  for (const nome of ["primeiro", "segundo"]) {
    await executarQuadro(
      async () => {
        eventos.push(`abrir ${nome}`);
        if (nome === "primeiro") throw new Error("falha sintética");
      },
      async () => {
        eventos.push(`limpar ${nome}`);
      },
      (fase, motivo) => eventos.push(`${fase}: ${motivo}`),
    );
  }
  expect(eventos).toEqual([
    "abrir primeiro",
    "quadro: falha sintética",
    "limpar primeiro",
    "abrir segundo",
    "limpar segundo",
  ]);
});

test("o diagnóstico de resposta oculta credenciais e preserva o erro sintético", () => {
  expect(
    corpoSintetico(
      '{"error":"invalid_request","access_token":"segredo","email":"pessoa@exemplo.invalid"}',
    ),
  ).toBe('{"error":"invalid_request","access_token":"[oculto]","email":"[oculto]"}');
  expect(corpoSintetico("<html><input value=segredo></html>")).toBe("[corpo HTML omitido]");
});

test("diagnóstico de erros não publica endereços nem credenciais", () => {
  expect(
    limparDiagnostico("falha https://exemplo.invalid/x pessoa@exemplo.invalid Bearer secreto"),
  ).toBe("falha [endereço] [e-mail] Bearer [oculto]");
});

test("aguarda pedido e indicador antes de considerar a página pronta", async ({ page }) => {
  let liberar: () => void = () => {};
  const respostaLiberada = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("https://exemplo.invalid/**", async (rota) => {
    if (new URL(rota.request().url()).pathname === "/api/prova") {
      await respostaLiberada;
      await rota.fulfill({ json: { ok: true } });
    } else
      await rota.fulfill({ contentType: "text/html", body: "<p id=indicador>Carregando…</p>" });
  });
  const avisos: string[] = [];
  const observacao = observarPagina(page, (aviso) => avisos.push(aviso));
  await page.goto("https://exemplo.invalid/");
  await page.setContent("<p id=indicador>Carregando…</p>");
  await expect(page.locator("#indicador")).toBeVisible();
  const pedido = page.waitForRequest("**/api/prova");
  await page.evaluate(() => {
    void fetch("/api/prova");
  });
  await pedido;
  let terminou = false;
  const pronta = observacao.aguardarPronta().then(() => {
    terminou = true;
  });
  try {
    await page.waitForTimeout(600);
    expect(terminou).toBe(false);
    await page.locator("#indicador").evaluate((elemento) => elemento.remove());
  } finally {
    liberar();
  }
  await pronta;
  expect(terminou).toBe(true);
  expect(avisos).toEqual([]);
});

test("o relatório conserva Expected, Received e Error inteiros sem endereço ou e-mail", () => {
  const detalhe = "detalhe ".repeat(40);
  const motivo = motivoDaFalha(
    new Error(
      `falha\nExpected: ${detalhe}\nReceived: pessoa@exemplo.invalid\nError: seletor duplicado https://exemplo.invalid/x`,
    ),
  );
  expect(motivo).toContain(`Expected: ${detalhe.trim()}`);
  expect(motivo).toContain("Received: [e-mail]");
  expect(motivo).toContain("Error: seletor duplicado [endereço]");
});
