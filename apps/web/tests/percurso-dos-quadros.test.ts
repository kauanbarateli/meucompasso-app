import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { QUADROS, TELAS_SEM_QUADRO } from "../roteiro/percurso-dos-quadros.ts";
import { ENDERECOS_REGISTRADOS } from "../telas/enderecos.ts";

const raiz = resolve(import.meta.dirname, "..");
const montagem = readFileSync(resolve(raiz, "telas/painel.ts"), "utf8");
const destinosDeAjustes = [...montagem.matchAll(/endereco:\s*"(\/ajustes\/[^"]+)"/g)].map(
  (m) => m[1],
);
const paginaRegistrada = readFileSync(resolve(raiz, "app/[...destino]/page.tsx"), "utf8");

function existe(endereco: string) {
  return (
    ENDERECOS_REGISTRADOS.includes(endereco) ||
    destinosDeAjustes.includes(endereco) ||
    (endereco === "/cofre" && paginaRegistrada.includes('enderecoInicial === "/cofre"')) ||
    existsSync(resolve(raiz, `app/${endereco.slice(1)}/page.tsx`))
  );
}

describe("percurso dos quadros", () => {
  it("reúne os 77 nós distintos e somente endereços reconhecidos pela casca", () => {
    expect(QUADROS).toHaveLength(77);
    expect(new Set(QUADROS.map((quadro) => quadro.no)).size).toBe(77);
    expect(QUADROS.filter((quadro) => !existe(quadro.endereco))).toEqual([]);
    for (const quadro of QUADROS) {
      expect(quadro.nome).not.toBe("");
      expect(quadro.no).toMatch(/^\d+-\d+$/);
      expect(quadro.ticket).not.toBe("");
      expect(quadro.passos.length).toBeGreaterThan(0);
      if (quadro.situacao === "pendente") {
        expect(quadro.motivo).toBeTruthy();
        expect(quadro.dependencia).toBeTruthy();
        expect(quadro.acao).toBe("pendente");
      } else expect(quadro.acao).not.toBe("pendente");
    }
  });

  it("conta as pendências e preserva a aprovação das telas sem desenho", () => {
    const pendentes = QUADROS.filter((quadro) => quadro.situacao === "pendente");
    console.info(
      `Quadros: ${QUADROS.length - pendentes.length} com percurso, ${pendentes.length} pendentes`,
    );
    expect(pendentes.map((quadro) => quadro.no).sort()).toEqual(
      ["22-2575", "21-6950", "21-6725", "21-6738", "21-6751", "6-199", "26-2564"].sort(),
    );
    expect(TELAS_SEM_QUADRO.filter((tela) => tela.origem === "matriz")).toHaveLength(86);
    expect(TELAS_SEM_QUADRO.filter((tela) => tela.origem === "operacao").length).toBeGreaterThan(0);
    for (const tela of TELAS_SEM_QUADRO) {
      expect(tela.ticket).not.toBe("");
      expect(tela.descricao).not.toBe("");
      expect(tela.aprovacao).toBeNull();
    }
  });
});
