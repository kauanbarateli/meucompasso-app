import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { criarModulo } from "../novo.ts";

const raizDoProjeto = fileURLToPath(new URL("../../../", import.meta.url));
let temporaria = "";

function preparar() {
  temporaria = mkdtempSync(join(tmpdir(), "novo-modulo-"));
  for (const caminho of [
    "apps/web/package.json",
    "apps/web/servidor/montagem.ts",
    "apps/web/telas/painel.ts",
    "apps/mac/package.json",
    "apps/mac/pacote/painel.tsx",
    "config/fronteiras/mapa-de-modulos.json",
  ]) {
    const destino = join(temporaria, caminho);
    mkdirSync(dirname(destino), { recursive: true });
    cpSync(join(raizDoProjeto, caminho), destino);
  }
  return temporaria;
}

afterEach(() => {
  if (temporaria) rmSync(temporaria, { recursive: true, force: true });
  temporaria = "";
});

describe("criarModulo", () => {
  it("cria a área, inclui Ajustes e menu nas duas cascas e registra servidor e mapa", () => {
    const raiz = preparar();
    criarModulo("notas-pessoais", true, raiz);
    expect(existsSync(join(raiz, "modules/notas-pessoais/local.ts"))).toBe(true);
    expect(readFileSync(join(raiz, "modules/notas-pessoais/servidor.ts"), "utf8")).toContain(
      "desativacao: SO_COMANDOS_E_BLOCOS",
    );
    expect(existsSync(join(raiz, "modules/notas-pessoais/tests/modulo.test.ts"))).toBe(true);
    expect(readFileSync(join(raiz, "apps/web/telas/painel.ts"), "utf8")).toContain(
      'id: "notas-pessoais"',
    );
    expect(readFileSync(join(raiz, "apps/mac/pacote/painel.tsx"), "utf8")).toContain(
      'id: "notas-pessoais"',
    );
    for (const arquivo of ["apps/web/telas/painel.ts", "apps/mac/pacote/painel.tsx"]) {
      const painel = readFileSync(join(raiz, arquivo), "utf8");
      expect(painel).toContain('endereco: "/notas-pessoais"');
      expect(painel).toContain('endereco: "/ajustes/notas-pessoais"');
      expect(painel).toContain('from "@app/notas-pessoais/interface"');
    }
    for (const arquivo of ["apps/web/package.json", "apps/mac/package.json"]) {
      const manifesto = JSON.parse(readFileSync(join(raiz, arquivo), "utf8"));
      expect(manifesto.dependencies["@app/notas-pessoais"]).toBe("workspace:*");
    }
    expect(readFileSync(join(raiz, "apps/web/servidor/montagem.ts"), "utf8")).toContain(
      "notasPessoaisNoServidor",
    );
    expect(readFileSync(join(raiz, "apps/web/servidor/montagem.ts"), "utf8")).toContain(
      "  notasPessoaisNoServidor,",
    );
    expect(readFileSync(join(raiz, "apps/web/servidor/montagem.ts"), "utf8")).toContain(
      "// novo-modulo: areas\n  notasPessoaisNoServidor,",
    );
    expect(
      JSON.parse(readFileSync(join(raiz, "config/fronteiras/mapa-de-modulos.json"), "utf8"))[
        "notas-pessoais"
      ],
    ).toEqual([]);
  });

  it("entra igual e na mesma ordem nas duas cascas, com o assistente decidido", () => {
    const raiz = preparar();
    criarModulo("notas-pessoais", false, raiz);
    criarModulo("viagens", true, raiz);
    const [web = "", mac = ""] = ["apps/web/telas/painel.ts", "apps/mac/pacote/painel.tsx"].map(
      (arquivo) => readFileSync(join(raiz, arquivo), "utf8"),
    );
    /** O que foi escrito logo depois de cada marca, até o último módulo gerado. */
    const gerado = (painel: string, marca: string, fim: string) => {
      const depois = painel.split(`// novo-modulo: ${marca}\n`)[1] ?? "";
      return depois.slice(0, depois.lastIndexOf(fim) + fim.length);
    };
    for (const painel of [web, mac]) {
      expect(painel).toContain(
        'import { NotasPessoais } from "@app/notas-pessoais/interface";\nimport { Viagens } from "@app/viagens/interface";\n// novo-modulo: imports\n',
      );
    }
    for (const [marca, fim] of [
      ["ajustes", "Secao: NotasPessoais,"],
      ["telas", "Tela: NotasPessoais,"],
    ] as const) {
      expect(gerado(mac, marca, fim)).toBe(gerado(web, marca, fim));
      expect(gerado(mac, marca, fim)).toContain("viagens");
    }
    expect(gerado(web, "telas", "Tela: NotasPessoais,").match(/aceitaAssistente: true/g)).toEqual([
      "aceitaAssistente: true",
      "aceitaAssistente: true",
    ]);
    // A ordem do que as duas cascas têm em comum é a que a paridade compara.
    const ids = (painel: string, registro: string) => {
      const inicio = painel.indexOf(`export const ${registro}`);
      const lista = painel.slice(inicio, painel.indexOf("\n];", inicio));
      return [...lista.matchAll(/^(?: {4}| {2}\{ )id: "([^"]+)"/gm)].map(([, id]) => id);
    };
    for (const registro of ["SECOES", "TELAS"]) {
      const naWeb = ids(web, registro);
      const noMac = ids(mac, registro);
      expect(naWeb).toContain("viagens");
      expect(noMac.filter((id) => naWeb.includes(id))).toEqual(
        naWeb.filter((id) => noMac.includes(id)),
      );
    }
  });

  it("recusa acento e nome já registrado com explicação", () => {
    const raiz = preparar();
    expect(() => criarModulo("café", false, raiz)).toThrow(/sem acentos/);
    criarModulo("notas", false, raiz);
    expect(() => criarModulo("notas", false, raiz)).toThrow(/já existe/);
    expect(existsSync(join(raiz, "modules/notas/local.ts"))).toBe(false);
  });
});
