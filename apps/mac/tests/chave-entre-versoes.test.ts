// @vitest-environment node
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { expect, it } from "vitest";

it.runIf(
  process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-ms81-chave") ||
    process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local-ms81"),
)(
  "mede a recusa do Chaveiro na segunda assinatura local",
  () => {
    const result = spawnSync("bash", ["local/Provas/chave.sh"], {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
      timeout: 120_000,
    });
    const report = result.stdout.trim();
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Chave entre versões\n\n${report}\n`);
    }
    expect(result.status, report + result.stderr).toBe(0);
    expect(report, report).toBe(
      "v1 gravou e conferiu\nv1 leu sem interação\nv2 OSStatus=-25293 interação necessária=false",
    );
  },
  130_000,
);
