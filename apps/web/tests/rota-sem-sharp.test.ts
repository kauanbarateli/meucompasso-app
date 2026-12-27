import { cruise, type ICruiseResult } from "dependency-cruiser";
import { expect, it } from "vitest";

it("as rotas que não tratam imagens não incluem sharp no grafo de dependências", async () => {
  const entradas = Object.keys(import.meta.glob("../app/**/route.ts"))
    .map((caminho) => caminho.replace("../app/", "apps/web/app/"))
    .filter((caminho) => !caminho.startsWith("apps/web/app/api/v1/arquivos/"));
  expect(entradas).toContain("apps/web/app/api/v1/comandos/route.ts");
  const { output } = await cruise(
    entradas,
    { baseDir: process.cwd(), doNotFollow: { path: "node_modules" }, tsPreCompilationDeps: true },
    {
      extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
      exportsFields: ["exports"],
      conditionNames: ["types", "import", "require", "node", "default"],
    },
  );
  const grafo = output as ICruiseResult;
  for (const entrada of entradas)
    expect(grafo.modules.some((modulo) => modulo.source === entrada)).toBe(true);
  const arquivos = grafo.modules.flatMap((modulo) => [
    modulo.source,
    ...modulo.dependencies.map((dependencia) => dependencia.resolved),
  ]);
  expect(arquivos.some((nome) => nome.includes("packages/servidor/lib/imagens.ts"))).toBe(false);
  expect(arquivos.some((nome) => /(^|\/)sharp(\/|$)/.test(nome))).toBe(false);
});
