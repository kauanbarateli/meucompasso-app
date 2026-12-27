/** O ambiente que um subprocesso recebe, e como parar só o que este código ligou. */
import { spawn, spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { createServer } from "node:net";

/**
 * Do ambiente de quem chama só passa o que ferramenta precisa para rodar. Nenhum segredo, e
 * nenhum endereço de banco, chega a verificar, compilar ou testar.
 */
const PERMITIDAS =
  /^(PATH|HOME|TMPDIR|USER|SHELL|LANG|LC_\w+|CI|DOCKER_HOST|DOCKER_CONTEXT|PNPM_HOME|COREPACK_HOME|XDG_\w+|npm_config_\w+|VEZ_\w+)$/;

export function ambienteLimpo(extras: Record<string, string> = {}): NodeJS.ProcessEnv {
  const herdadas = Object.entries(process.env).filter(([nome]) => PERMITIDAS.test(nome));
  // Nada sai da máquina de quem compila.
  return { ...Object.fromEntries(herdadas), NEXT_TELEMETRY_DISABLED: "1", ...extras };
}

/** Uma porta livre nesta máquina, escolhida pelo sistema. */
export function portaLivre(): Promise<number> {
  return new Promise((resolver) => {
    const servidor = createServer();
    servidor.listen(0, "127.0.0.1", () => {
      const endereco = servidor.address();
      servidor.close(() => resolver(typeof endereco === "object" ? (endereco?.port ?? 0) : 0));
    });
  });
}

/** Deixa um servidor rodando depois que o comando termina, com a saída em um arquivo. */
export function ligar(
  argumentos: string[],
  { pasta, ambiente, registro }: { pasta: string; ambiente: NodeJS.ProcessEnv; registro: string },
): number {
  const saida = openSync(registro, "a");
  const filho = spawn(process.execPath, argumentos, {
    cwd: pasta,
    env: ambiente,
    detached: true,
    stdio: ["ignore", saida, saida],
  });
  closeSync(saida);
  filho.unref();
  if (!filho.pid) throw new Error("O servidor não ligou.");
  return filho.pid;
}

const rodar = (comando: string, argumentos: string[]) =>
  spawnSync(comando, argumentos, { encoding: "utf8" });

/**
 * O número de um processo pode ter sido reusado, então só se para o que ainda se reconhece:
 * o roteador pelo comando, e o servidor do Next, que troca o próprio nome, pela porta que o
 * grupo dele escuta.
 */
export function temNoComando(pid: number, trecho: string): boolean {
  const saida = rodar("ps", ["-ww", "-p", `${pid}`, "-o", "command="]);
  return saida.status === 0 && saida.stdout.includes(trecho);
}

export function escuta(pid: number, porta: number): boolean {
  return rodar("lsof", ["-a", "-g", `${pid}`, `-iTCP:${porta}`, "-sTCP:LISTEN", "-t"]).status === 0;
}

/** Se o grupo do processo trabalha dentro desta pasta: serve para o que não chegou a escutar. */
export function trabalhaEm(pid: number, pasta: string): boolean {
  return rodar("lsof", ["-a", "-g", `${pid}`, "-d", "cwd", "-Fn"]).stdout.includes(pasta);
}

/** Para o grupo inteiro: `ligar` faz de cada servidor o líder do seu. */
export function desligar(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    // Já tinha terminado.
  }
}
