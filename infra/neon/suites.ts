/**
 * Roda as suítes de banco de `apps`, `modules` e `packages`, sem mudar nenhuma, contra o alvo
 * dado. Os padrões e os prazos vêm do `vitest.config.ts`; só o preparo é outro, e a senha vai
 * aos processos pela memória.
 */
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { configDefaults } from "vitest/config";
import { createVitest } from "vitest/node";
import type { BancoDasSuites } from "../../packages/testes/ambiente.ts";
import configuracao from "../../vitest.config.ts";
import type { Filtro } from "./saida.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));

interface ProjetoDeTeste {
  test?: { name?: string; include?: string[]; testTimeout?: number; hookTimeout?: number };
}

export interface Caso {
  arquivo: string;
  nome: string;
  estado: string;
  ms: number;
  erro?: string;
}

/**
 * O Vitest põe o próprio tratamento de SIGINT e SIGTERM, que encerra o processo no ato e
 * mataria a limpeza da temporária. Aqui quem trata sinal é o comando.
 */
export async function semTratarSinais<T>(criar: () => Promise<T>): Promise<T> {
  const antes = (["SIGINT", "SIGTERM"] as const).map(
    (sinal) => [sinal, process.listeners(sinal)] as const,
  );
  const criado = await criar();
  for (const [sinal, meus] of antes) {
    for (const tratar of process.listeners(sinal)) {
      if (!meus.includes(tratar)) process.off(sinal, tratar);
    }
  }
  return criado;
}

export async function rodarSuites(
  banco: BancoDasSuites,
  { limpar }: Filtro,
  /** Trechos de nome de arquivo; sem nenhum, todas. */
  arquivos: string[] = [],
) {
  const projetos = (configuracao.test?.projects ?? []) as ProjetoDeTeste[];
  const doBanco = projetos.find((projeto) => projeto.test?.name === "banco")?.test;
  if (!doBanco?.include) throw new Error("O vitest.config.ts não tem mais o projeto banco.");
  const { include } = doBanco;

  const tela = new Writable({
    write(parte, _codificacao, pronto) {
      process.stdout.write(limpar(String(parte)), () => pronto());
    },
  });
  const inicio = performance.now();
  const vitest = await semTratarSinais(() =>
    createVitest(
      "test",
      {
        config: false,
        root: RAIZ,
        watch: false,
        include,
        // As de `infra/` provam o contêiner, e não o que o produto confere.
        exclude: [...configDefaults.exclude, "infra/**"],
        testTimeout: doBanco.testTimeout ?? 5_000,
        hookTimeout: doBanco.hookTimeout ?? 10_000,
        env: configuracao.test?.env ?? {},
        pool: "forks",
        maxWorkers: 4,
        setupFiles: [fileURLToPath(new URL("./suites-preparo.ts", import.meta.url))],
      },
      // O Vite leria `.env.local` da raiz ao subir.
      { envDir: false },
      { stdout: tela, stderr: tela },
    ),
  );

  try {
    vitest.provide("banco", banco);
    await vitest.start(arquivos);

    const casos: Caso[] = [];
    const errosForaDosTestes: string[] = [];
    for (const modulo of vitest.state.getTestModules()) {
      const arquivo = modulo.moduleId.slice(RAIZ.length);
      for (const erro of modulo.errors()) errosForaDosTestes.push(`${arquivo}: ${erro.message}`);
      for (const grupo of modulo.children.allSuites()) {
        for (const erro of grupo.errors()) errosForaDosTestes.push(`${arquivo}: ${erro.message}`);
      }
      for (const teste of modulo.children.allTests()) {
        const resultado = teste.result();
        const erro = resultado.errors?.[0]?.message;
        casos.push({
          arquivo,
          nome: teste.fullName,
          estado: resultado.state,
          ms: Math.round(teste.diagnostic()?.duration ?? 0),
          ...(erro ? { erro: limpar(erro).slice(0, 400) } : {}),
        });
      }
    }
    for (const erro of vitest.state.getUnhandledErrors()) {
      errosForaDosTestes.push(String((erro as Error).message));
    }
    casos.sort((a, b) => a.arquivo.localeCompare(b.arquivo));
    const contar = (estado: string) => casos.filter((caso) => caso.estado === estado).length;
    return {
      segundos: Math.round((performance.now() - inicio) / 100) / 10,
      passaram: contar("passed"),
      falharam: contar("failed"),
      puladas: casos.length - contar("passed") - contar("failed"),
      errosForaDosTestes: errosForaDosTestes.map((erro) => limpar(erro).slice(0, 400)),
      casos,
    };
  } finally {
    await vitest.close();
    // O Vitest marca a saída do processo quando um teste falha; quem decide é o comando.
    process.exitCode = 0;
  }
}
