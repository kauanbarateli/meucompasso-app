import { expect, test } from "@playwright/test";
import { caminhoDaCaptura } from "./capturas.ts";
import { QUADROS } from "./percurso-dos-quadros.ts";
import {
  corpoSintetico,
  dependenciasDoQuadro,
  executarQuadro,
  motivoDaFalha,
  referenciaDoQuadro,
  tentarFotografia,
} from "./percurso-rodar.ts";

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
