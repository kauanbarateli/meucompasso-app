// capturas: ms101crelease --project=memoria --data-de-hoje
/** Monta também sem PROVA_LOCAL. Só inspeciona arquivos, nunca lança o executável. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
test("O pacote de uso não leva os substitutos do ClickUp", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms101c")
  )
    throw Error("Exige o Mac da prova de ClickUp.");
  const dir = mkdtempSync(join(temp, "clickup-release-"));
  const trace: string[] = [];
  try {
    await build({
      configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
      logLevel: "error",
    });
    execFileSync("bash", ["apps/mac/local/montar.sh", dir, "1", "release"], {
      cwd: root,
      timeout: 840_000,
    });
    const name = readdirSync(join(dir, "release")).find((item) => item.endsWith(".app"));
    if (!name) throw Error("Pacote ausente");
    const contents = join(dir, "release", name, "Contents");
    const binary = readFileSync(join(contents, "MacOS/AppLocal"));
    const resources = join(contents, "Resources");
    const files = readdirSync(resources, { recursive: true, encoding: "utf8" });
    const scripts = files.filter((path) => path.endsWith(".js"));
    expect(scripts.length).toBeGreaterThan(0);
    expect(files).not.toContain("clickup.js");
    const app = Buffer.concat([
      binary,
      ...scripts.map((path) => readFileSync(join(resources, path))),
    ]);
    expect(binary.includes("https://api.clickup.com")).toBe(true);
    expect(binary.includes("connect-src 'none'")).toBe(true);
    for (const name of [
      "ClickUpFixture",
      "TrialBinding",
      "Fixture_Origin_101",
      "clickUpTrial",
      "cuTrial",
      "_verifyClickUp",
      "clickup.invalid",
      "moldura.invalid",
    ]) {
      expect(app.includes(name), name).toBe(false);
    }
    trace.push(
      `Executável e ${scripts.length} scripts sem simulador. API em HTTPS e página bloqueada.`,
    );
  } finally {
    await test
      .info()
      .attach("diagnosticos-das-capturas.txt", {
        contentType: "text/plain",
        body: Buffer.from(trace.join("\n")),
      });
  }
});

