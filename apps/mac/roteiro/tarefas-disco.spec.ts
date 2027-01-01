/**
 * Prova de janela no Mac descartável, pelo fluxo de capturas. O roteiro de Tarefas
 * vive em Provas/check.js e só entra na montagem de identidade terminada em .prova.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const cwd = fileURLToPath(new URL("../../../", import.meta.url));
const output = join(cwd, "test-results/fidelidade/tarefas");
const script = "apps/mac/local/";
const attempts: string[] = ["Montagem arm64 com identidade .prova"];
const measurements: string[] = [];

function run(program: string, args: string[]) {
  return execFileSync(program, args, { cwd, encoding: "utf8", timeout: 300_000 }).trim();
}

// Só a janela normal do processo lançado por este teste. Nunca captura o monitor.
function windowFinder(work: string) {
  const finder = join(work, "window-id");
  execFileSync(
    "xcrun",
    [
      "clang",
      "-framework",
      "CoreGraphics",
      "-framework",
      "Foundation",
      "-x",
      "objective-c",
      "-",
      "-o",
      finder,
    ],
    {
      input: `#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
int main(int argc, char **argv) {
  @autoreleasepool {
    NSArray *windows = (__bridge NSArray *)CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
    for (NSDictionary *item in windows) {
      if ([item[@"kCGWindowOwnerPID"] intValue] == atoi(argv[1]) && [item[@"kCGWindowLayer"] intValue] == 0) {
        printf("%u", [item[@"kCGWindowNumber"] unsignedIntValue]);
        return 0;
      }
    }
    return 1;
  }
}`,
    },
  );
  return finder;
}
function capture(finder: string, pid: number, name: string) {
  const id = run(finder, [String(pid)]);
  if (!/^[1-9]\d*$/.test(id)) throw Error("Janela de prova ausente");
  run("/usr/sbin/screencapture", ["-x", "-o", `-l${id}`, join(output, `${name}.png`)]);
}

async function open(binary: string, finder: string, mode: string) {
  attempts.push(`Abre ${mode}`);
  const start = performance.now();
  const child = spawn(binary, [mode, "0"], { cwd, timeout: 45_000 });
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let ready = 0;
  let firstRead = 0;
  let calls = 0;
  let timer: NodeJS.Timeout | undefined;
  const log: string[] = [];
  const lines = createInterface({ input: child.stdout });
  child.stderr.resume();
  lines.on("line", (line) => {
    if (line !== "ponte" && line !== "disco respondeu") log.push(line);
    if (line !== "ponte") return;
    calls++;
    ready = performance.now();
    firstRead ||= ready;
    // O último pedido chega depois da conferência do DOM e de dois quadros.
    // Só as fotos dão tempo para a animação da janela terminar.
    if (!mode.startsWith("photo-")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!child.pid || child.exitCode !== null) return;
      try {
        capture(finder, child.pid, mode.slice(6));
      } catch (error) {
        attempts.push(`${mode} · ${String(error).slice(-240)}`);
      }
    }, 500);
  });
  const code = await exit;
  clearTimeout(timer);
  expect(code, `${mode} · ${log.slice(-4).join(" ")}`).toBe(0);
  expect(log).toContain(`OK ${mode}`);
  if (mode === "many" || mode === "single") {
    expect(calls).toBeGreaterThan(1);
    const numbers = (prefix:string) => log.filter(l=>l.startsWith(prefix+" ")).map(l=>l.split(" ").slice(1).map(Number)).slice(0,-1);
    const pages = numbers("native");
    const sql = numbers("sql");
    const ms = (n:number) => Math.round(n / 10000) / 100;
    const last = pages[pages.length-1];
    const total = pages.reduce((n,[a,b])=>n+b-a,0);
    const bank = sql.reduce((n,[t])=>n+t,0);
    const envelope = pages.reduce((n,[,b,c])=>n+c-b,0);
    const waitBetween = last[2] - pages[0][0] - total - envelope;
    measurements.push(JSON.stringify({mode, pages:pages.length, rows:sql.reduce((n,[,k])=>n+k,0), bytes:pages.reduce((n,[,,,b])=>n+b,0),max:Math.max(...pages.map(p=>p[3])), sql:ms(bank), build:ms(total-bank), envelope:ms(envelope), between:ms(waitBetween),tail: Math.round((ready-firstRead)*100)/100-ms(last[2]-pages[0][0])}));
    measurements.push(
      `${mode} · processo até lista: ${Math.round(ready - start)} ms · primeira leitura até lista: ${Math.round(ready - firstRead)} ms · ${calls - 1} páginas`,
    );
  }
}

test("Tarefas na janela nativa, reabertura e dez mil no disco", async () => {
  test.skip(
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms82b"),
    "Requer o fluxo de capturas do Mac de teste",
  );
  test.setTimeout(600_000);
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const work = mkdtempSync(join(temp, "tarefas-"));
  mkdirSync(output, { recursive: true });
  run("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
  run("bash", [`${script}montar.sh`, work, "1", "prova"]);
  const dir = join(work, "prova");
  const app = readdirSync(dir).find((name) => name.endsWith(".app"));
  if (!app) throw Error("O pacote não foi montado");
  const binary = join(dir, app, "Contents/MacOS/AppLocal");
  const finder = windowFinder(work);
  const step = (mode: string) => {
    attempts.push(`Inicia ${mode}`);
    attempts.push(run("python3", [`${script}Provas/window.py`, binary, mode]));
  };
  const photos = async (name: string) => {
    for (const theme of ["claro", "grafite"]) await open(binary, finder, `photo-${name}-${theme}`);
  };
  try {
    await photos("vazio");
    step("first");
    await photos("detalhe");
    step("update");
    await photos("excluidas");
    step("network");
    await photos("lista");
    await photos("quadro");
    for (let i = 0; i < 3; i++) await open(binary, finder, "single");
    step("seed");
    for (let i = 0; i < 5; i++) await open(binary, finder, "many");
    await photos("cheia");
    expect(readdirSync(output).filter((name) => name.endsWith(".png"))).toHaveLength(12);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from([...measurements, ...new Set(attempts)].join("\n")),
    });
  }
});
