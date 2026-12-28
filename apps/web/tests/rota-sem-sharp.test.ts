import { cruise, type ICruiseResult } from "dependency-cruiser";
import { expect, it } from "vitest";

/**
 * O processador de imagem (ADR 0028) pesa em toda rota que o carrega ao subir. Fora de
 * `api/v1/arquivos` não há caminho estático até ele. O trabalho da cópia do Drive finaliza imagem
 * pela fila, que roda a partir de quase toda rota (ADR 0116): por isso há um carregamento sob
 * demanda, no ponto em que a imagem é tratada. A lista é fechada: entrada nova faz a prova cair,
 * porque cada uma espalha o processador por mais um caminho.
 */
const SOB_DEMANDA = [
  "packages/servidor/lib/arquivos-finalizar.ts -> packages/servidor/lib/imagens.ts",
];
const PROCESSADOR = /packages\/servidor\/lib\/imagens\.ts|(^|\/)sharp(\/|$)/;

it("fora das rotas de arquivos, nada carrega sharp ao subir", async () => {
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
  const dependencias = new Map(grafo.modules.map((m) => [m.source, m.dependencies]));
  /** Tudo o que se carrega junto com estes, só pelos imports estáticos. */
  function aoSubir(origens: readonly string[]) {
    const vistos = new Set(origens);
    for (const origem of vistos)
      for (const { resolved, dynamic } of dependencias.get(origem) ?? [])
        if (!dynamic) vistos.add(resolved);
    return [...vistos];
  }
  const chegaLa = (origem: string) => aoSubir([origem]).some((nome) => PROCESSADOR.test(nome));

  expect(aoSubir(entradas).filter((nome) => PROCESSADOR.test(nome))).toEqual([]);
  const sobDemanda = grafo.modules.flatMap(({ source, dependencies }) =>
    dependencies
      .filter(({ dynamic, resolved }) => dynamic && chegaLa(resolved))
      .map(({ resolved }) => `${source} -> ${resolved}`),
  );
  expect(sobDemanda.sort()).toEqual(SOB_DEMANDA);
});
