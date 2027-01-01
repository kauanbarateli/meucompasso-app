// capturas: ms84ajunta --project=memoria
/** Medida do MS-84 no app local, num Mac descartável: gravar com 10 mil tarefas e 10 mil notas. */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const cwd = fileURLToPath(new URL("../../../", import.meta.url));

function run(program: string, args: string[]) {
  return execFileSync(program, args, { cwd, encoding: "utf8", timeout: 600_000 }).trim();
}

test("grava com 10 mil tarefas e 10 mil registros de outra área", async () => {
  test.skip(
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms84a"),
    "Requer o fluxo de capturas do Mac de teste",
  );
  test.setTimeout(1_500_000);
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const linhas: string[] = [];
  const passo = async (mode: string, esperado: number | null = 0) => {
    const inicio = performance.now();
    linhas.push(`--- ${mode}`);
    const child = spawn(binary, [mode, "0"], { cwd, timeout: 400_000 });
    child.stderr.resume();
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line !== "ponte" && line !== "disco respondeu") linhas.push(line.slice(0, 200));
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    linhas.push(`fim ${mode}: ${code} em ${Math.round(performance.now() - inicio)} ms`);
    expect(code, mode).toBe(esperado);
  };
  let binary = "";
  try {
    const work = mkdtempSync(join(temp, "medida-"));
    run("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
    run("bash", ["apps/mac/local/montar.sh", work, "1", "prova"]);
    const dir = join(work, "prova");
    const app = readdirSync(dir).find((name) => name.endsWith(".app"));
    if (!app) throw Error("O pacote não foi montado");
    binary = join(dir, app, "Contents/MacOS/AppLocal");
    linhas.push(`máquina: ${run("sysctl", ["-n", "machdep.cpu.brand_string"])}`);
    for (const mode of ["first", "seed", "tempo", "notas", "tempo", "tempo", "tempo", "tempo", "ajustes", "ajustes", "apaga", "conta"])
      await passo(mode);
    await passo("golpe-2-9001", null);
    for (const mode of ["conta", "esvazia", "conta"]) await passo(mode);
  } catch (error) {
    linhas.push(`erro: ${String(error).slice(-600)}`);
    throw error;
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(linhas.join("\n")),
    });
  }
});
