// capturas: ms101cjunta7 --project=memoria --data-de-hoje
/** Captura só a janela isolada de ClickUp no Mac do GitHub. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";
import { criarClickUpSimulado } from "../../../packages/conectores/clickup/simulador.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = join(root, "test-results/fidelidade/clickup-app");
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { cwd: root, timeout: 840_000 });

test("ClickUp no app montado · da criação até reabrir a cópia restaurada", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms101c")
  ) {
    throw Error("Exige o Mac descartável da prova de ClickUp.");
  }
  const dir = mkdtempSync(join(temp, "clickup-"));
  const trace: string[] = [];
  try {
    mkdirSync(output, { recursive: true });
    // A prova compartilhada da cópia inclui uma foto do Painel no arquivo.
    mkdirSync(join(dir, "roteiro"));
    writeFileSync(join(dir, "roteiro/photos.js"), "");
    run("swiftc", "-O", "apps/mac/local/Provas/SyntheticPhoto.swift", "-o", join(dir, "sample"));
    run(join(dir, "sample"), join(dir, "sintetica.jpg"));
    // Só a montagem descartável ganha a fábrica de dados. Os comandos passam pelo
    // mesmo provedor, o transporte nativo e o banco da janela.
    await build({
      configFile: fileURLToPath(new URL("../../mac/vite.local.ts", import.meta.url)),
      logLevel: "error",
      plugins: [
        {
          name: "clickup-sinteticos",
          enforce: "pre",
          transform(code, id) {
            if (!id.endsWith("/local/pagina/principal.tsx")) return;
            return (
              'import { criarOperacao } from "@app/cliente/dados";\n' +
              'import { ids, relogio } from "./dados.ts";\n' +
              code.replace(
                "\n  app.render(",
                `
            const send = async (command,entity_id,observed_version,changes) => {
              const receipt=await dados.enviar(criarOperacao({command,entity_id,observed_version,changes},{ids,relogio}));
              if(receipt.result!=="applied")throw Error(command+" "+(receipt.code??"recusado"));
              return entity_id;
            };
            window.cuTrial={send,dados,ids};
            app.render(`,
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
    const provider = criarClickUpSimulado();
    const account = "fixture-account";
    const tasks = Array.from({ length: 101 }, (_, i) => ({
      id: `t${i + 1}`,
      name: i ? `Roteiro ${i + 1}` : "Cartografia",
      description: "",
      space: { id: "sp1" },
      list: { id: "l1", name: "Entregas" },
      status: { status: "to do", type: "open" },
      assignees: [{ id: "101", username: "Equipe" }],
      due_date: String(Date.now() + 3 * 86400000),
    }));
    function register(count: number) {
      provider.registrar(account, {
        workspace: "900",
        identidade: "101",
        membrosDoEspaco: [{ id: 101, username: "Equipe" }],
        spaces: [{ id: "sp1", name: "Atlas" }],
        folders: {},
        lists: { sp1: [{ id: "l1", name: "Entregas" }] },
        tasks: tasks.slice(0, count),
      });
    }
    register(0);
    provider.limitarDepois(account, 1, 5);
    let ready = false;
    let pendingID = "";
    let permission = "";
    let cooldown = 0;
    const writes: string[] = [];
    const pages = new Set<string>();
    const errors: string[] = [];
    const safe = (text: string) => {
      if (text.includes("Fixture_")) throw Error("Credencial em diagnóstico");
    };
    async function open(mode: string) {
      const child = spawn(app, [mode, mode === "cuRestored" ? pendingID : "cuAudit"], {
        cwd: root,
        timeout: 150_000,
      });
      const ended = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      let stderr = "";
      child.stderr.on("data", (part) => {
        stderr += String(part);
      });
      const lines: string[] = [];
      let windowId: string | undefined;
      let calls = 0;
      for await (const line of createInterface({ input: child.stdout })) {
        if (line === "ponte" || line === "disco respondeu") continue;
        safe(line);
        if (line.startsWith("fixture ")) {
          const raw = Buffer.from(line.slice(8), "base64").toString();
          safe(raw);
          const [method, href, body] = JSON.parse(raw) as [string, string, string];
          const url = new URL(href);
          if (
            !ready ||
            url.origin !== "https://api.clickup.com" ||
            !url.pathname.startsWith("/api/v2/")
          )
            errors.push("Destino ou momento");
          if (cooldown > Date.now() + 100) errors.push("Espera menor que 5 s");
          calls++;
          if (method !== "GET") {
            const kind =
              method === "PUT"
                ? url.pathname.endsWith("/t3")
                  ? "perder"
                  : "alterar"
                : url.pathname.endsWith("/comment")
                  ? "comentar"
                  : "criar";
            if (permission !== kind) errors.push(`Sem autorização para ${kind}`);
            permission = "";
            writes.push(kind);
            if (kind === "perder") provider.falhar("grava_sem_responder");
          }
          if (mode === "cuLoad" && url.pathname === "/api/v2/team/900/task")
            pages.add(url.searchParams.get("page") ?? "0");
          const request = new Request(href, {
            method,
            headers: { Authorization: account },
            ...(body && { body }),
          });
          try {
            const result = await provider.transportar(request);
            if (result.status === 429) cooldown = Date.now() + 5000;
            const packet = [
              String(result.status),
              await result.text(),
              result.headers.get("retry-after") ?? "",
            ];
            child.stdin.write(`${Buffer.from(JSON.stringify(packet)).toString("base64")}\n`);
          } catch {
            child.stdin.write("lost\n");
          }
          continue;
        }
        if (/^pendente [0-9a-f-]{36}$/.test(line)) pendingID = line.slice(9);
        if (line === "ligar") ready = true;
        if (line.startsWith("confirmar ")) permission = line.slice(10);
        lines.push(line);
        trace.push(`${mode} ${line}`);
        if (/^janela [1-9]\d*$/.test(line)) windowId = line.slice(7);
        if (windowId && /^foto [a-z-]+$/.test(line)) {
          const file = join(output, `${line.slice(5)}.png`);
          run("/usr/sbin/screencapture", "-x", "-o", `-l${windowId}`, file);
        }
      }
      const code = await ended;
      safe(stderr);
      trace.push(`${mode} pedidos ${calls} saída ${code}`);
      if (code !== 0 || !lines.includes(`OK ${mode}`)) errors.push(`${mode} não terminou`);
      if (mode === "backupUIRestore") {
        if (
          !lines.includes("ClickUp parado antes da troca") ||
          !lines.includes("Banco e cópia abertos sem marcador")
        )
          errors.push("Troca sem prova");
      }
      if ((mode === "cuRestored" || mode === "backupUIRestore") && calls !== 0)
        errors.push("Saída sem chave");
    }
    await open("cuStart");
    register(101);
    await open("cuLoad");
    await open("cuFilter");
    await open("cuWrite");
    await open("backupUI");
    await open("cuDisconnect");
    await open("backupUIRestore");
    await open("cuRestored");
    trace.push(`Páginas ${[...pages].join(", ")}`, `Envios ${writes.join(", ")}`, ...errors);
    expect(errors).toEqual([]);
    expect([...pages]).toEqual(["0", "1"]);
    expect(writes).toEqual(["alterar", "comentar", "criar", "perder"]);
    expect(provider.escritas).toHaveLength(2);
    expect(provider.publicacoes).toHaveLength(2);
    expect(provider.comentarios(account, "t1")).toHaveLength(1);
    expect(provider.ler(account, "t3")?.status.status).toBe("complete");
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(trace.join("\n")),
    });
  }
});
