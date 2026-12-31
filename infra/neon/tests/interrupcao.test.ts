/**
 * O comando inteiro interrompido durante a criação, em outro processo e com sinal de verdade.
 * O `neon` do `PATH` é o de mentira, e o `HOME` é vazio: o CLI de verdade não é alcançado.
 * Cada caso tem a sua pasta, o seu projeto de mentira e o seu registro: rodam ao mesmo tempo.
 */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { NOME_DO_PROJETO, PRODUCAO, PROJETO } from "./simulador.ts";

const PROVA = fileURLToPath(new URL("../prova.ts", import.meta.url));
const FALSO = fileURLToPath(new URL("./neon-falso.ts", import.meta.url));

const pastas: string[] = [];
afterAll(() => {
  for (const pasta of pastas) rmSync(pasta, { recursive: true, force: true });
});

function montar() {
  const pasta = mkdtempSync(join(tmpdir(), "pr-03-sinal-"));
  pastas.push(pasta);
  const roteiro = `#!/bin/sh\nexec '${process.execPath}' '${FALSO}' '${pasta}' "$@"\n`;
  writeFileSync(join(pasta, "neon"), roteiro);
  chmodSync(join(pasta, "neon"), 0o755);

  const ler = (nome: string) => JSON.parse(readFileSync(join(pasta, nome), "utf8"));
  const branches = () => (ler("estado.json").ramos as { id: string }[]).map((ramo) => ramo.id);
  const pedidos = () => readFileSync(join(pasta, "pedidos.txt"), "utf8");
  // A espera para confirmar a limpeza fica curta: o projeto de mentira não demora a mostrar.
  const opcoes = { env: { PATH: pasta, HOME: pasta, PR03_ESPERA_MS: "10" } };
  const comuns = [
    PROVA,
    "--projeto",
    PROJETO,
    "--nome-do-projeto",
    NOME_DO_PROJETO,
    "--registro",
    join(pasta, "registro.json"),
  ];

  /** Sobe o comando em um grupo próprio e manda o sinal assim que a criação estiver a caminho. */
  async function interromper(sinal: NodeJS.Signals, alvo: "grupo" | "processo") {
    const filho = spawn(
      process.execPath,
      [...comuns, "--parte", "suites", "--saida", join(pasta, "saida")],
      { ...opcoes, detached: true, stdio: "ignore" },
    );
    const fim = once(filho, "exit");
    while (!existsSync(join(pasta, "criando"))) {
      if (filho.exitCode !== null) throw new Error("O comando saiu antes de criar.");
      await esperar(50);
    }
    const pid = filho.pid as number;
    process.kill(alvo === "grupo" ? -pid : pid, sinal);
    const [codigo] = await fim;
    return codigo as number | null;
  }

  const limpar = () =>
    new Promise<number>((resolver) => {
      execFile(process.execPath, [...comuns, "--limpar"], opcoes, (falha) => {
        resolver(falha ? Number(falha.code ?? 1) : 0);
      });
    });

  return { ler, branches, pedidos, interromper, limpar };
}

describe.concurrent("interrompido durante a criação", { timeout: 60_000 }, () => {
  it.each([
    ["Ctrl-C, que chega também ao CLI", "SIGINT", "grupo"],
    ["SIGINT só no comando", "SIGINT", "processo"],
    ["SIGTERM só no comando", "SIGTERM", "processo"],
    ["o terminal fechado", "SIGHUP", "grupo"],
  ] as const)("com %s, a temporária é apagada antes de sair", async (_caso, sinal, alvo) => {
    const { interromper, branches, ler, pedidos } = montar();

    const codigo = await interromper(sinal, alvo);

    expect(branches()).toEqual([PRODUCAO]);
    expect(ler("registro.json").pendentes).toEqual([]);
    expect(codigo).toBe(1);
    // Não chegou a preparar nada depois do sinal.
    expect(pedidos()).not.toContain("roles");
  });

  it("morto sem aviso, deixa o nome no registro, e --limpar apaga", async () => {
    const { interromper, limpar, branches, ler } = montar();

    await interromper("SIGKILL", "grupo");
    expect(branches()).toHaveLength(2);
    expect(ler("registro.json").pendentes).toMatchObject([{ projeto: PROJETO }]);

    expect(await limpar()).toBe(0);
    expect(branches()).toEqual([PRODUCAO]);
    expect(ler("registro.json").pendentes).toEqual([]);
  });
});
