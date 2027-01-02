// capturas: ms96capp2 --project=memoria --data-de-hoje
/** Captura só a janela isolada da Biblioteca e Finanças no Mac do GitHub. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = join(root, "test-results/fidelidade/financas-app");
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { cwd: root, timeout: 840_000 });

test("Biblioteca e Finanças no app montado · da criação até reabrir a cópia restaurada", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms96c")
  ) {
    throw Error("Exige o Mac descartável da prova da Biblioteca e Finanças.");
  }
  const dir = mkdtempSync(join(temp, "biblioteca-"));
  const sample = join(dir, "sintetica.jpg");
  const trace: string[] = [];
  try {
    mkdirSync(output, { recursive: true });
    mkdirSync(join(dir, "roteiro"));
    writeFileSync(join(dir, "roteiro/photos.js"), "");
    run("swiftc", "-O", "apps/mac/local/Provas/SyntheticPhoto.swift", "-o", join(dir, "sample"));
    run(join(dir, "sample"), sample);
    run("sips", "-z", "480", "320", sample, "--out", join(dir, "catalogo.jpg"));
    run("pnpm", "--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts");
    run("bash", "apps/mac/local/montar.sh", dir, "1", "prova");
    const name = readdirSync(join(dir, "prova")).find((item) => item.endsWith(".app"));
    if (!name) throw Error("Falta a montagem de prova.");
    const app = join(dir, "prova", name, "Contents/MacOS/AppLocal");
    async function open(mode: string) {
      const child = spawn(app, [mode, "0"], { cwd: root, timeout: 90_000 });
      const ended = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      child.stderr.resume();
      const lines = [];
      let windowId: string | undefined;
      for await (const line of createInterface({ input: child.stdout })) {
        if (line === "ponte" || line === "disco respondeu") continue;
        lines.push(line);
        trace.push(`${mode} ${line}`);
        if (!/^backupUILibrary(Create|Read|Purge|Reopen)$/.test(mode)) continue;
        if (/^janela [1-9]\d*$/.test(line)) windowId = line.slice(7);
        if (windowId && /^foto [a-z-]+$/.test(line)) {
          const file = join(output, `${line.slice(5)}.png`);
          run("/usr/sbin/screencapture", "-x", "-o", `-l${windowId}`, file);
        }
      }
      expect(await ended, lines.join(" ")).toBe(0);
      expect(lines).toContain(`OK ${mode}`);
    }
    await open("first");
    for (const step of ["Create", "Read", "Copy", "Purge", "Restore", "Reopen"]) {
      await open(`backupUILibrary${step}`);
    }
    expect(readdirSync(output).filter((file) => file.endsWith(".png"))).toHaveLength(13);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(trace.join("\n")),
    });
  }
});

