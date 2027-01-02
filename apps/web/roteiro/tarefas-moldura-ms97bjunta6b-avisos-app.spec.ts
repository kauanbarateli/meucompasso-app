// capturas: ms97bjunta6b --project=memoria --data-de-hoje
/** Captura só a janela isolada de Avisos no Mac do GitHub. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = join(root, "test-results/fidelidade/avisos-app");
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { cwd: root, timeout: 840_000 });

test("Avisos no app montado · da criação até reabrir a cópia restaurada", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms97b")
  ) {
    throw Error("Exige o Mac descartável da prova de Avisos.");
  }
  const dir = mkdtempSync(join(temp, "avisos-"));
  const trace: string[] = [];
  try {
    mkdirSync(output, { recursive: true });
    // A prova compartilhada da cópia inclui uma foto do Painel no arquivo.
    mkdirSync(join(dir, "roteiro"));
    writeFileSync(join(dir, "roteiro/photos.js"), "");
    run("swiftc", "-O", "apps/mac/local/Provas/SyntheticPhoto.swift", "-o", join(dir, "sample"));
    run(join(dir, "sample"), join(dir, "sintetica.jpg"));
    // Só a montagem descartável ganha a fábrica de dados. Os comandos passam pelo
    // mesmo provedor, e o agendamento usa a mesma ponte e o mesmo banco da janela.
    await build({
      configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
      logLevel: "error",
      plugins: [
        {
          name: "avisos-sinteticos",
          enforce: "pre",
          transform(code, id) {
            if (!id.endsWith("/local/tela/avisos.tsx")) return;
            return (
              'import { criarOperacao } from "@app/cliente/dados";\n' +
              code.replace(
                "const { dados } = useCliente();",
                `
            const { dados, ids, relogio } = useCliente();
            const send = async (command,entity_id,observed_version,changes) => {
              const receipt = await dados.enviar(criarOperacao({command,entity_id,observed_version,changes},{ids,relogio}));
              if (receipt.result!=="applied") throw Error("comando recusado "+command);
              return entity_id;
            };
            window.noticeProof = {send, list:()=>dados.consultar("proximasNotificacoes"),
              create:(name,fields)=>send(name,ids.novo(),null,Object.fromEntries(Object.entries(fields).map(([key,next])=>[key,{next}]))),
            };`,
              )
            );
          },
        },
      ],
    });
    try {
      run("bash", "apps/mac/local/montar.sh", dir, "1", "prova");
    } catch (error) {
      const log = String((error as { stdout?: Buffer }).stdout);
      trace.push(
        ...log
          .split("\n")
          .filter((line) => line.includes("error:"))
          .slice(0, 12),
      );
      throw error;
    }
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
        if (mode === "backupUIRestore" && line.startsWith("fila durante"))
          expect(line).toBe("fila durante a troca 0");
        if (!mode.startsWith("notice")) continue;
        if (/^janela [1-9]\d*$/.test(line)) windowId = line.slice(7);
        if (windowId && /^foto [a-z-]+$/.test(line)) {
          const file = join(output, `${line.slice(5)}.png`);
          run("/usr/sbin/screencapture", "-x", "-o", `-l${windowId}`, file);
        }
      }
      expect(await ended, lines.join(" ")).toBe(0);
      if (mode === "backupUIRestore") {
        expect(lines).toContain("fila antes da troca 2");
        expect(lines).toContain("fila durante a troca 0");
      }
      expect(lines).toContain(`OK ${mode}`);
    }
    await open("noticeProbe");
    await open("noticeCreate");
    for (const step of [
      "noticeTask",
      "noticeEvent",
      "noticeBill",
      "noticeHide",
      "backupUI",
      "noticeDelete",
      "backupUIRestore",
      "noticeReopen",
      "noticeDenied",
    ]) {
      await open(step);
    }
    expect(readdirSync(output).filter((file) => file.endsWith(".png"))).toHaveLength(10);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(trace.join("\n")),
    });
  }
});
