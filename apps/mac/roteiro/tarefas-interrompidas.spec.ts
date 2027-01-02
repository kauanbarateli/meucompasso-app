/**
 * Comandos reais de Tarefas na janela do app montado, no Mac descartável: encerrados à força no
 * meio da gravação, sem internet e com dez mil tarefas. Cada rótulo roda uma parte, e as três
 * podem ir ao mesmo tempo. Os comandos vivem em Provas/check.js.
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const cwd = fileURLToPath(new URL("../../../", import.meta.url));
const report: string[] = [];
const label = process.env.GITHUB_REF_NAME ?? "";
const execute = promisify(execFile);

const run = (program: string, args: string[]) =>
  execFileSync(program, args, { cwd, encoding: "utf8", timeout: 300_000 }).trim();

interface SavedTask {
  id: string;
  title: string;
  description: string;
  status: string;
  deleted: boolean;
  version: number;
  receipts: number;
}
interface Saved {
  tasks: SavedTask[];
  receipts: number;
}
interface App {
  binary: string;
  database: string;
}

function build(): App {
  const temp = process.env.RUNNER_TEMP;
  if (!temp || process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin")
    throw Error("Exige um Mac descartável do GitHub");
  const work = mkdtempSync(join(temp, "comandos-"));
  mkdirSync(join(cwd, "test-results/fidelidade"), { recursive: true });
  run("pnpm", ["--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts"]);
  run("bash", ["apps/mac/local/montar.sh", work, "1", "prova"]);
  const dir = join(work, "prova");
  const name = readdirSync(dir).find((item) => item.endsWith(".app"));
  if (!name) throw Error("O pacote não foi montado");
  const plist = join(dir, name, "Contents/Info.plist");
  const id = run("plutil", ["-extract", "CFBundleIdentifier", "raw", plist]);
  const data = join(homedir(), "Library/Containers", id, "Data/Library/Application Support");
  return {
    binary: join(dir, name, "Contents/MacOS/AppLocal"),
    database: join(data, `${id}.dados/local.sqlite`),
  };
}

/** O que `lsof` vê aberto nos processos do app e do WebKit, com este processo de controle. */
async function connections() {
  const pids = await execute("pgrep", ["-f", "MacOS/AppLocal|com.apple.WebKit"]).then(
    ({ stdout }) => stdout.trim().split("\n"),
    () => [],
  );
  const files = await execute("lsof", ["-nP", "-p", [...pids, process.pid].join(",")], {
    maxBuffer: 20_000_000,
  }).then(
    ({ stdout }) => stdout,
    // O lsof sai com 1 quando um dos processos já acabou, e ainda assim lista os outros.
    (failure: { stdout?: string }) => failure.stdout ?? "",
  );
  const rows = files
    .split("\n")
    .slice(1)
    .map((row) => row.trim().split(/\s+/));
  const mine = rows.filter((row) => row[1] !== String(process.pid));
  const network = (row: string[]) => /^IPv[46]$/.test(row[4] ?? "");
  return {
    seen: new Set(mine.map((row) => row[1])).size,
    names: [...new Set(mine.map((row) => row[0] ?? ""))],
    network: mine.filter(network).map((row) => row.join(" ")),
    control: rows.filter((row) => row[1] === String(process.pid) && network(row)).length,
  };
}

interface Strike {
  command: number;
  delay: number;
}

/** Abre o app, e o encerra `delay` ms depois do pedido de gravação do comando, se pedido. */
async function open(app: App, mode: string, strike?: Strike) {
  const child = spawn(app.binary, [mode, "0"], { cwd, timeout: 60_000 });
  const ended = new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  const log: string[] = [];
  const writes: number[] = [];
  const screen: number[] = [];
  let asked = 0;
  let shown = 0;
  let bridge = 0;
  let waiting = false;
  let saved: Saved | undefined;
  child.stderr.resume();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const [word, number, time] = line.split(" ");
    if (word === "pede") {
      asked = Number(number);
      waiting = true;
    } else if (word === "mostrou") {
      shown = Number(number);
      screen.push(Number(time));
    } else if (word === "estado") saved = JSON.parse(line.slice(7));
    else if (line === "ponte") {
      bridge = performance.now();
      if (strike && asked === strike.command) {
        const kill = () => child.kill("SIGKILL");
        if (strike.delay) setTimeout(kill, strike.delay);
        else kill();
      }
    } else if (line === "disco respondeu") {
      if (waiting) writes.push(performance.now() - bridge);
      waiting = false;
    } else log.push(line);
  });
  const end = await ended;
  return { ...end, log, asked, shown, writes, screen, saved };
}

const description = "Reservar dez minutos para perguntas.";

/** Como a tarefa `n` tem de estar depois de `k` comandos: por inteiro, com um recibo cada. */
const expected = (n: number, k: number) =>
  k === 0
    ? undefined
    : {
        title: `${k === 1 ? "Conferir" : "Arrumar"} a estante ${n}`,
        description: k === 1 ? "" : description,
        status: k >= 3 ? "done" : "open",
        deleted: k === 4,
        version: k,
        receipts: k,
      };

async function check(app: App) {
  const result = await open(app, "confere");
  expect(result.code, result.log.slice(-3).join(" ")).toBe(0);
  if (!result.saved) throw Error("sem estado");
  return result.saved;
}

/** Quantos comandos da tarefa `n` ficaram no disco. Falha se alguma coisa ficou pela metade. */
function kept(saved: Saved, before: Saved, n: number) {
  const known = new Set(before.tasks.map(({ id }) => id));
  const fresh = saved.tasks.filter(({ id }) => !known.has(id));
  expect(
    saved.tasks.filter(({ id }) => known.has(id)),
    `tarefas anteriores a ${n}`,
  ).toEqual(before.tasks);
  expect(fresh.length, `tarefas novas em ${n}`).toBeLessThanOrEqual(1);
  const [task] = fresh;
  const k = task?.version ?? 0;
  if (task) {
    const { id: _, ...content } = task;
    expect({ ...content, description: content.description ?? "" }, `tarefa ${n}`).toEqual(
      expected(n, k),
    );
  }
  expect(saved.receipts, `recibos em ${n}`).toBe(before.receipts + k);
  return k;
}

function integrity(app: App) {
  try {
    return run("sqlite3", ["-readonly", app.database, "PRAGMA integrity_check"]);
  } catch (error) {
    return `sem leitura de fora do app (${String(error).split("\n")[1]?.slice(0, 120)})`;
  }
}

test.afterEach(async () => {
  // Parte pulada não tem o que contar, e um anexo vazio derruba a coleta das provas.
  if (!report.length) return;
  await test.info().attach("diagnosticos-das-capturas.txt", {
    contentType: "text/plain",
    body: Buffer.from(report.join("\n")),
  });
});

test("encerrado à força no meio de comandos de Tarefas", async () => {
  test.skip(!label.startsWith("provas/capturas-ms83golpes"), "Requer o Mac de teste");
  test.setTimeout(1_200_000);
  const app = build();
  const failures: string[] = [];
  let number = 0;
  // A primeira abertura cria o banco, que também passa por uma transação.
  let before = await check(app);
  expect(before).toEqual({ tasks: [], receipts: 0 });

  const attempt = async (name: string, mode: string, strike?: Strike) => {
    const result = await open(app, mode, strike);
    const journal = existsSync(`${app.database}-journal`) ? "com diário aberto" : "sem diário";
    try {
      expect(result.signal, `${name} · ${result.log.slice(-3).join(" ")}`).toBe("SIGKILL");
      const saved = await check(app);
      const count = kept(saved, before, number);
      before = saved;
      report.push(
        `${name} · pediu ${result.asked} · tela deu por salvos ${result.shown} · no disco ${count} · ${journal}`,
      );
      expect(count, `${name}: a tela já dava ${result.shown} por salvos`).toBeGreaterThanOrEqual(
        result.shown,
      );
      expect(count, name).toBeLessThanOrEqual(result.asked);
      return { ...result, count };
    } catch (error) {
      failures.push(`${name} · ${String(error).slice(0, 700)}`);
      report.push(`FALHOU ${failures.at(-1)}`);
      before = await check(app);
      return null;
    }
  };

  for (let k = 0; k < 4; k++) {
    number++;
    const name = `dentro da transação do comando ${k + 1}`;
    const result = await attempt(name, `golpe-${k}-${number}`);
    if (
      result &&
      (result.count !== k || !result.log.includes(`${k} ACK, ${k + 1} antes de COMMIT`))
    )
      failures.push(`${name}: ficaram ${result.count}`);
  }
  for (const delay of [0, 1, 2, 4, 8, 16]) {
    for (let command = 1; command <= 4; command++) {
      number++;
      const name = `comando ${command}, ${delay} ms depois do pedido`;
      await attempt(name, `comandos-4-${number}`, { command, delay });
    }
  }
  // Depois de tudo, o banco ainda recebe os quatro comandos.
  number++;
  const last = await open(app, `comandos-4-${number}`);
  expect(last.code, last.log.slice(-3).join(" ")).toBe(0);
  expect(kept(await check(app), before, number)).toBe(4);
  report.push(`gravação sem interrupção: ${last.writes.map((ms) => ms.toFixed(1)).join(", ")} ms`);
  report.push(`encerramentos: ${number - 1} · falhas: ${failures.length}`);
  report.push(`integridade do arquivo: ${integrity(app)}`);
  expect(failures).toEqual([]);
});

test("sem internet, do primeiro uso à reabertura", async () => {
  test.skip(!label.startsWith("provas/capturas-ms83semrede"), "Requer o Mac de teste");
  test.setTimeout(900_000);
  const app = build();
  // Uma conexão deste processo consigo mesmo mostra que o lsof enxerga rede.
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("porta de controle");
  const control = createConnection(address.port, "127.0.0.1");
  await new Promise((resolve) => control.once("connect", resolve));

  const network: string[] = [];
  const names = new Set<string>();
  let samples = 0;
  let complete = 0;
  const watched = async (mode: string) => {
    let running = true;
    const sampling = (async () => {
      while (running) {
        const sample = await connections();
        expect(sample.control).toBeGreaterThan(0);
        samples++;
        // App, página, rede e gráficos do WebKit: os quatro à vista na mesma amostra.
        if (sample.seen >= 3) complete++;
        for (const name of sample.names) names.add(name);
        network.push(...sample.network);
        await sleep(50);
      }
    })();
    const result = await open(app, mode);
    running = false;
    await sampling;
    expect(result.code, `${mode} · ${result.log.slice(-3).join(" ")}`).toBe(0);
    return result;
  };
  const online = () =>
    execute("curl", ["-sS", "-o", "/dev/null", "--max-time", "4", "https://www.apple.com"]).then(
      () => true,
      () => false,
    );
  let before: Saved = { tasks: [], receipts: 0 };
  const cycle = async (number: number) => {
    await watched(`comandos-3-${number}`);
    let saved = (await watched("confere")).saved;
    if (!saved) throw Error("sem estado");
    expect(kept(saved, before, number)).toBe(3);
    before = saved;
    await watched(`comandos-4-${number + 1}`);
    saved = (await watched("confere")).saved;
    if (!saved) throw Error("sem estado");
    expect(kept(saved, before, number + 1)).toBe(4);
    before = saved;
  };
  try {
    await cycle(1);
    report.push("com a rede do Mac ligada: criar, editar, concluir, excluir e reabrir, passou");
    expect(await online(), "controle com rede").toBe(true);
    const device = /interface: (\S+)/.exec(run("route", ["-n", "get", "default"]))?.[1];
    const services = run("networksetup", ["-listnetworkserviceorder"]);
    const service = new RegExp(`\\(\\d+\\) (.+)\\n\\(Hardware Port: .+, Device: ${device}\\)`).exec(
      services,
    )?.[1];
    if (!service) throw Error(`serviço de rede não encontrado para ${device}`);
    const back = ["-setnetworkserviceenabled", service, "on"];
    // Se este processo cair, a rede volta mesmo assim, e a máquina devolve o resultado.
    spawn("bash", ["-c", 'sleep 150; networksetup "$@"', "volta", ...back], {
      detached: true,
      stdio: "ignore",
    }).unref();
    try {
      report.push(
        `desligar "${service}": ${run("networksetup", ["-setnetworkserviceenabled", service, "off"]) || "sem aviso"}`,
      );
      await sleep(2_000);
      const reached = await online();
      report.push(`sem rede, um pedido para fora ${reached ? "AINDA PASSA" : "falha"}`);
      if (reached) throw Error("a rede continuou ligada");
      await cycle(3);
      expect(await online(), "a rede voltou no meio").toBe(false);
      report.push(
        "com a rede do Mac desligada: criar, editar, concluir, excluir e reabrir, passou",
      );
    } finally {
      run("networksetup", back);
    }
  } finally {
    for (let i = 0; i < 30 && !(await online()); i++) await sleep(2_000);
    report.push(
      `conexões do app e do WebKit em ${samples} amostras (${complete} com três processos ou mais): ${network.length}`,
      ...new Set(network),
      `processos vistos: ${[...names].join(", ")}`,
    );
    control.destroy();
    server.close();
  }
  expect(network).toEqual([]);
  expect(complete).toBeGreaterThan(5);
});

test("dez mil tarefas, o tempo de cada comando", async () => {
  test.skip(!label.startsWith("provas/capturas-ms83dezmil"), "Requer o Mac de teste");
  test.setTimeout(900_000);
  const app = build();
  const times = (values: number[]) => values.map((ms) => Math.round(ms)).join(", ");
  for (const mode of ["first", "seed", "tempo"]) {
    const result = await open(app, mode);
    expect(result.code, `${mode} · ${result.log.slice(-3).join(" ")}`).toBe(0);
    if (mode !== "tempo") continue;
    const pick = (values: number[], rest: number) => values.filter((_, i) => i % 2 === rest);
    report.push(
      `criar, do toque à confirmação na tela: ${times(pick(result.screen, 0))} ms`,
      `concluir, do toque à confirmação na tela: ${times(pick(result.screen, 1))} ms`,
      `gravação no disco, criar e concluir alternados: ${times(result.writes)} ms`,
    );
    expect(result.screen).toHaveLength(10);
  }
});
