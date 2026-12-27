import { spawnSync } from "node:child_process";
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";

const destino = process.argv[2];
if (!destino) throw new Error("Informe uma pasta temporária para os vetores.");
const navegador = resolve(destino, "verificador/navegador");
const tela = join(import.meta.dirname, "tela.html");
const temTela = await access(tela).then(
  () => true,
  () => false,
);
if (process.argv.includes("--somente-empacotar")) {
  await build({
    configFile: false,
    envDir: false,
    root: import.meta.dirname,
    base: "./",
    build: {
      outDir: navegador,
      rollupOptions: {
        input: [
          join(import.meta.dirname, "pagina.html"),
          ...(temTela ? [tela, join(import.meta.dirname, "tela-vigia.html")] : []),
        ],
      },
    },
  });
} else {
  // A faixa dos navegadores consome o pacote e o lançador já preparados na faixa leve.
  await access(join(navegador, "pagina.html"));
  const raiz = resolve(import.meta.dirname, "../../..");
  const roteiro = join(raiz, "apps/web/roteiro/cofre-local.ts");
  const webview = resolve(destino, "webview");
  const motores = ["chromium", "webkit"];
  const provas: [string, string[]][] = motores.map((motor) => [
    process.execPath,
    [roteiro, destino, motor, "vetores"],
  ]);
  if (process.platform === "darwin") {
    provas.unshift([
      webview,
      [destino, join(raiz, "modules/cofre/node_modules/hash-wasm"), "conferir"],
    ]);
  }
  for (const [programa, argumentos] of provas) {
    const prova = spawnSync(programa, argumentos, { stdio: "inherit" });
    if (prova.status !== 0) process.exitCode = prova.status || 1;
  }
  const vetoresPassaram = !process.exitCode;
  const antes = resolve(destino, "next-antes/apps/web");
  const depois = resolve(destino, "next-depois/apps/web");
  const comparar = await access(join(depois, "package.json")).then(
    () => true,
    () => false,
  );
  if (comparar && vetoresPassaram) {
    let compilou = true;
    for (const cwd of [antes, depois]) {
      const compilacao = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
        cwd,
        stdio: "inherit",
        env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
      });
      if (compilacao.status !== 0) {
        process.exitCode = compilacao.status || 1;
        compilou = false;
        break;
      }
    }
    if (compilou) {
      const comparacao = spawnSync(
        "pnpm",
        ["vitest", "run", "apps/web/tests/cofre-compilado.banco.test.ts", "--maxWorkers=1"],
        {
          cwd: raiz,
          stdio: "inherit",
          env: { ...process.env, COFRE_NEXT_ANTES: antes, COFRE_NEXT_DEPOIS: depois },
        },
      );
      if (comparacao.status !== 0) process.exitCode = comparacao.status || 1;
    }
  }
  if (temTela && vetoresPassaram) {
    for (const motor of motores) {
      const capturas = spawnSync(process.execPath, [roteiro, destino, motor, "telas"], {
        stdio: "inherit",
      });
      if (capturas.status !== 0) process.exitCode = capturas.status || 1;
    }
  }
}
