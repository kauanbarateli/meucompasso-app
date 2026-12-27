import { cruise, type ICruiseResult, type IModule } from "dependency-cruiser";
import { CODIGO } from "./arquivos.ts";
import { REGRAS_DE_IMPORT } from "./regras.ts";

export async function analisarImports(raiz: string, arquivos: string[]) {
  const codigo = arquivos.filter((arquivo) => CODIGO.test(arquivo));
  if (codigo.length === 0) return { modulos: [] as IModule[], violacoes: [] };

  const { output } = await cruise(
    codigo,
    {
      baseDir: raiz,
      validate: true,
      ruleSet: { forbidden: REGRAS_DE_IMPORT },
      doNotFollow: { path: "node_modules" },
      tsPreCompilationDeps: true,
    },
    {
      extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
      exportsFields: ["exports"],
      conditionNames: ["types", "import", "require", "node", "default"],
    },
  );
  const resultado = output as ICruiseResult;

  // Sem um compilador que ele entenda, o verificador pula .ts em silêncio.
  const lidos = new Set(resultado.modules.map((modulo) => modulo.source));
  const ignorados = codigo.filter((arquivo) => !lidos.has(arquivo));
  if (ignorados.length) {
    throw new Error(`O verificador de imports não leu: ${ignorados.join(", ")}`);
  }

  const porArquivo = new Map(resultado.modules.map((modulo) => [modulo.source, modulo]));
  const violacoes = resultado.summary.violations.flatMap(({ rule, from, to }) => {
    // Em regra de alcance o resumo repete a origem; o que foi alcançado está no módulo.
    const alcancados =
      from === to
        ? (porArquivo.get(from)?.reaches ?? [])
            .filter((alcance) => alcance.asDefinedInRule === rule.name)
            .flatMap((alcance) => alcance.modules.map((modulo) => modulo.source))
        : [];
    const alvos = alcancados.length ? alcancados : [to];
    return alvos.map((alvo) => ({ regra: rule.name, arquivo: from, alvo }));
  });
  return { modulos: resultado.modules, violacoes };
}
