import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ui = fileURLToPath(new URL("..", import.meta.url));
const web = fileURLToPath(new URL("../../../apps/web", import.meta.url));
const cofre = fileURLToPath(new URL("../../../modules/cofre", import.meta.url));
const registro = readFileSync(join(ui, "LICENCAS.txt"), "utf8");
type Manifesto = { name: string; version: string; dependencies?: Record<string, string> };
const manifesto = (caminho: string): Manifesto => JSON.parse(readFileSync(caminho, "utf8"));

function pacote(nome: string, raiz: string) {
  const caminho = realpathSync(join(raiz, "node_modules", nome, "package.json"));
  return { manifesto: manifesto(caminho), pasta: dirname(caminho) };
}

describe("licenças das dependências da interface", () => {
  it("registra o aviso distribuído de cada dependência usada pelas cascas", () => {
    const dependencias = [
      ...Object.keys(manifesto(join(ui, "package.json")).dependencies ?? {}).map((nome) =>
        pacote(nome, ui),
      ),
      ...[web, cofre].flatMap((raiz) =>
        Object.keys(manifesto(join(raiz, "package.json")).dependencies ?? {})
          .filter((nome) => !nome.startsWith("@app/"))
          .map((nome) => pacote(nome, raiz)),
      ),
    ];
    const reactDom = dependencias.find((item) => item.manifesto.name === "react-dom");
    expect(reactDom).toBeDefined();
    if (!reactDom) return;
    const resolver = createRequire(join(reactDom.pasta, "package.json"));
    for (const nome of Object.keys(reactDom.manifesto.dependencies ?? {})) {
      const caminho = resolver.resolve(`${nome}/package.json`);
      dependencias.push({ manifesto: manifesto(caminho), pasta: dirname(caminho) });
    }
    for (const item of dependencias) {
      const nome = item.manifesto.name;
      const arquivo = nome === "next" ? "license.md" : "LICENSE";
      const aviso = readFileSync(join(item.pasta, arquivo), "utf8").trim();
      expect(registro, `entrada de ${nome}`).toContain(`Pacote: ${nome}@${item.manifesto.version}`);
      expect(registro, `aviso de ${nome}`).toContain(aviso);
    }
    expect(registro).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });
});

it("usa Lucide compatível com a versão instalada do React", () => {
  const lucide = pacote("lucide-react", ui).manifesto as Manifesto & {
    peerDependencies: Record<string, string>;
  };
  const react = pacote("react", web).manifesto;
  expect(lucide.version).toBe("1.96.0");
  expect(react.version).toMatch(/^19\.\d+\.\d+$/);
  expect(lucide.peerDependencies.react?.split(/\s*\|\|\s*/) ?? []).toContain("^19.0.0");
});
