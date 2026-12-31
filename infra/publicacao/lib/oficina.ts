/** O trabalho pesado de uma publicação, cada um sobre a cópia do repositório na sua versão. */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteLimpo } from "./processos.ts";

export interface Oficina {
  /** O commit de um nome como `HEAD`. */
  resolver(nome: string): string;
  /** Uma cópia do repositório nessa versão, com as dependências. */
  obter(versao: string): Promise<string>;
  verificar(copia: string): Promise<void>;
  compilar(copia: string): Promise<void>;
  /** Os testes de banco da cópia anterior, contra um banco com as migrações da nova. */
  compatibilidade(anterior: string, nova: string): Promise<void>;
}

const MIGRACOES = "infra/banco/migracoes";

function git(pasta: string, ...argumentos: string[]): string {
  const saida = spawnSync("git", ["-C", pasta, ...argumentos], { encoding: "utf8" });
  if (saida.status !== 0) throw new Error(`git ${argumentos[0]} falhou.`);
  return saida.stdout.trim();
}

/**
 * Comando pesado passa pela fila da máquina, quando há uma: `PUBLICACAO_FILA` é o programa que
 * recebe `<rótulo> -- <comando>`.
 */
function rodar(
  pasta: string,
  rotulo: string,
  comando: string[],
  extras: Record<string, string> = {},
): Promise<void> {
  const fila = process.env.PUBLICACAO_FILA;
  const [programa = "", ...argumentos] =
    fila && !process.env.VEZ_ATIVA ? [fila, rotulo, "--", ...comando] : comando;
  return new Promise((resolver, recusar) => {
    const filho = spawn(programa, argumentos, {
      cwd: pasta,
      env: ambienteLimpo(extras),
      stdio: "inherit",
    });
    filho.on("error", recusar);
    filho.on("exit", (codigo) =>
      codigo === 0 ? resolver() : recusar(new Error(`${rotulo} saiu com ${codigo}.`)),
    );
  });
}

/** No computador de quem publica, a suíte inteira estoura prazos por lentidão. */
const COM_FOLGA = { VERIFICAR_COM_FOLGA: "1" };

/** O caso de `isolamento.banco` que pede uma linha de exemplo em cada tabela; os outros ficam. */
const UMA_LINHA_POR_TABELA = "não mostra a B nem deixa B mexer em linha de A";

export function oficina({
  repositorio,
  copias,
  semRede = false,
}: {
  repositorio: string;
  copias: string;
  semRede?: boolean;
}): Oficina {
  return {
    resolver: (nome) => git(repositorio, "rev-parse", "--verify", `${nome}^{commit}`),

    async obter(versao) {
      const copia = join(copias, versao.slice(0, 12));
      const pronta = join(copia, "node_modules/.copia-pronta");
      if (existsSync(pronta)) return copia;
      rmSync(copia, { recursive: true, force: true });
      // Cópia local, com o histórico: a busca de segredos olha todos os commits.
      git(repositorio, "clone", "--quiet", "--local", "--no-checkout", repositorio, copia);
      git(copia, "checkout", "--quiet", "--detach", versao);
      const semBaixar = semRede ? ["--offline"] : [];
      await rodar(copia, "publicação: instalar", [
        ...["pnpm", "install", "--frozen-lockfile"],
        ...semBaixar,
      ]);
      writeFileSync(pronta, "");
      return copia;
    },

    verificar: (copia) => rodar(copia, "publicação: verificar", ["pnpm", "verificar"], COM_FOLGA),

    compilar: (copia) =>
      rodar(copia, "publicação: compilar", ["pnpm", "--filter", "@app/web", "build"]),

    async compatibilidade(anterior, nova) {
      for (const arquivo of readdirSync(join(nova, MIGRACOES))) {
        copyFileSync(join(nova, MIGRACOES, arquivo), join(anterior, MIGRACOES, arquivo));
      }
      try {
        // As suítes de `infra/` provam o contêiner, e não o código que atende.
        await rodar(
          anterior,
          "publicação: compatibilidade",
          [
            ...["pnpm", "exec", "vitest", "run", "--project", "banco"],
            ...["apps", "modules", "packages"],
            // O inventário compara o catálogo com o que o código declara: julga o código novo, e
            // a cópia anterior reprovaria toda coluna nova.
            ...["--exclude", "**/inventario.banco.test.ts"],
            // Estes três percorrem as tabelas do banco e pedem que o código conheça cada uma: a versão
            // no ar reprovaria toda tabela nova. Quem os roda com ela é o `verificar` da versão nova.
            ...["--exclude", "**/inventario-exclusao.banco.test.ts"],
            ...["--exclude", "**/eliminacao-com-dados.banco.test.ts"],
            ...["--testNamePattern", `^(?!.*${UMA_LINHA_POR_TABELA}$)`],
          ],
          COM_FOLGA,
        );
      } finally {
        git(anterior, "checkout", "--quiet", "--", MIGRACOES);
        git(anterior, "clean", "--quiet", "--force", "--", MIGRACOES);
      }
    },
  };
}
