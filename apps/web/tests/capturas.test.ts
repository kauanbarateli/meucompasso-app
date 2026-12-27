import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { caminhoDaCaptura, capturarParaAprovacao } from "../roteiro/capturas.ts";

const dados = {
  ticket: "MC06-01",
  titulo: "Detalhe da tarefa",
  tela: "Detalhe da tarefa",
  estado: "Sem permissão",
  tema: "grafite",
  largura: 320,
} as const;

afterEach(() => vi.unstubAllEnvs());

describe("nomes das capturas de aprovação", () => {
  it("forma um caminho previsível e sem caracteres acentuados", () => {
    expect(caminhoDaCaptura(dados)).toBe("MC06-01/detalhe-da-tarefa-sem-permissao-grafite-320.png");
  });

  it("recusa um ticket que tente sair da pasta e largura inválida", () => {
    expect(() => caminhoDaCaptura({ ...dados, ticket: "../outro" })).toThrow();
    expect(() => caminhoDaCaptura({ ...dados, largura: 0 })).toThrow();
  });

  it("não fotografa nem precisa de diretório sem CAPTURAS=1", async () => {
    vi.stubEnv("CAPTURAS", "0");
    const screenshot = vi.fn();
    await capturarParaAprovacao({ screenshot } as unknown as Page, dados);
    expect(screenshot).not.toHaveBeenCalled();
  });

  it("registra todas as imagens concorrentes sem duplicar uma repetição", async () => {
    vi.stubEnv("CAPTURAS", "1");
    const diretorio = await mkdtemp(join(tmpdir(), "capturas-sinteticas-"));
    try {
      const screenshot = async ({ path }: { path: string }) => {
        await writeFile(path, "png sintético");
      };
      const pagina = { screenshot, context() {} } as unknown as Page;
      await Promise.all(
        [320, 768, 1440, 320].map((largura) =>
          capturarParaAprovacao(pagina, { ...dados, largura }, { diretorio }),
        ),
      );
      const indice = JSON.parse(await readFile(join(diretorio, "indice.json"), "utf8"));
      expect(indice).toHaveLength(3);
      expect(indice).toContainEqual({ ...dados, arquivo: caminhoDaCaptura(dados) });
      for (const item of indice)
        expect(await readFile(join(diretorio, item.arquivo), "utf8")).toBe("png sintético");
    } finally {
      await rm(diretorio, { recursive: true, force: true });
    }
  });
});
