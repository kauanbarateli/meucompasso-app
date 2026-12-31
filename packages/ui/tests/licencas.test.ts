import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ui = fileURLToPath(new URL("..", import.meta.url));
const web = fileURLToPath(new URL("../../../apps/web", import.meta.url));
const cofre = fileURLToPath(new URL("../../../modules/cofre", import.meta.url));
const notas = fileURLToPath(new URL("../../../modules/notas", import.meta.url));
const registro = readFileSync(join(ui, "LICENCAS.txt"), "utf8");
type Manifesto = { name: string; version: string; dependencies?: Record<string, string> };
const manifesto = (caminho: string): Manifesto => JSON.parse(readFileSync(caminho, "utf8"));

function pacote(nome: string, raiz: string) {
  const caminho = realpathSync(join(raiz, "node_modules", nome, "package.json"));
  return { manifesto: manifesto(caminho), pasta: dirname(caminho) };
}

describe("licenças das dependências da interface", () => {
  it("distribui os dois pesos locais da IBM Plex Sans Condensed com o aviso da IBM", () => {
    expect(registro).toContain("IBM Plex Sans Condensed (Medium 500, Bold 700)");
    expect(registro).toContain('Copyright © 2017 IBM Corp. with Reserved Font Name "Plex"');
    expect(registro).toContain("Copyright 2019 IBM Corp. All rights reserved.");
    const css = readFileSync(join(ui, "tokens.css"), "utf8");
    for (const peso of [500, 700]) {
      const arquivo = `ibm-plex-sans-condensed-${peso}.woff2`;
      expect(readFileSync(join(ui, arquivo)).toString("ascii", 0, 4)).toBe("wOF2");
      expect(css).toContain(arquivo);
    }
  });

  it("registra o aviso distribuído de cada dependência usada pelas cascas", () => {
    const dependencias = [
      ...Object.keys(manifesto(join(ui, "package.json")).dependencies ?? {}).map((nome) =>
        pacote(nome, ui),
      ),
      ...[web, cofre, notas].flatMap((raiz) =>
        Object.keys(manifesto(join(raiz, "package.json")).dependencies ?? {})
          // Notas declara banco e editor no mesmo manifesto; Kysely só entra pela porta de servidor.
          .filter((nome) => !nome.startsWith("@app/") && !(raiz === notas && nome === "kysely"))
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
    // O editor de notas puxa outros pacotes, que vão junto para o navegador.
    const vistos = new Set<string>();
    const doEditor = dependencias.filter((item) => item.manifesto.name.startsWith("prosemirror-"));
    for (const item of doEditor) {
      for (const nome of Object.keys(item.manifesto.dependencies ?? {})) {
        if (vistos.has(nome)) continue;
        vistos.add(nome);
        // No pnpm, o que um pacote pede fica ao lado dele.
        const caminho = realpathSync(join(dirname(item.pasta), nome, "package.json"));
        const pedido = { manifesto: manifesto(caminho), pasta: dirname(caminho) };
        dependencias.push(pedido);
        doEditor.push(pedido);
      }
    }
    expect(vistos).toContain("orderedmap");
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
