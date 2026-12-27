import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { conteiner } from "../conteiner.ts";

const IMAGEM = /image: (\S+)/.exec(
  readFileSync(new URL("../compose.yaml", import.meta.url), "utf8"),
)?.[1] as string;

function docker(...argumentos: string[]) {
  const saida = spawnSync("docker", argumentos, { encoding: "utf8" });
  if (saida.status !== 0) throw new Error(`docker ${argumentos[0]}: ${saida.stderr}`);
  return saida.stdout.trim();
}

// Com um banco informado por `DATABASE_URL`, a suíte não usa contêiner.
describe.skipIf(process.env.DATABASE_URL)("com o Docker de verdade", () => {
  it.each([
    ["sem rótulo", []],
    ["de outra cópia", ["--label", "banco.raiz=/tmp/outra-copia"]],
  ])("recusa um contêiner %s, e não toca nele", (_caso, rotulo) => {
    const projeto = `descartavel-${randomBytes(6).toString("hex")}`;
    // Um contêiner qualquer no projeto, que só dorme: é deste teste, e sai no fim. Sem os
    // rótulos internos do Compose, ele nem aparece em `compose ps`, e mesmo assim conta.
    const id = docker(
      ...["run", "--detach", "--memory", "64m"],
      ...["--label", `com.docker.compose.project=${projeto}`],
      ...["--label", "com.docker.compose.service=banco"],
      ...["--label", "com.docker.compose.oneoff=False"],
      ...rotulo,
      ...[IMAGEM, "sleep", "300"],
    );
    try {
      const meu = conteiner({ ambiente: { ...process.env, BANCO_PROJETO: projeto } });

      for (const [nome, operacao] of Object.entries({
        usar: meu.usar,
        ligar: () => meu.ligar(),
        parar: meu.parar,
        recriar: meu.recriar,
        apagar: meu.apagar,
        endereco: meu.endereco,
      })) {
        expect(operacao, nome).toThrow(/^Recusado/);
      }
      expect(docker("inspect", "--format", "{{.State.Running}}", id)).toBe("true");
    } finally {
      const sobras = docker(
        ...["ps", "--all", "--quiet", "--filter", `label=com.docker.compose.project=${projeto}`],
      );
      for (const sobra of sobras.split("\n").filter(Boolean)) {
        docker("rm", "--force", "--volumes", sobra);
      }
      spawnSync("docker", ["network", "rm", `${projeto}_default`]);
    }
  });
});
