// capturas: mc30-01ms26a --project=memoria
import { test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("MS-26 · pacote do Mac com a ponte simulada", async () => {
  test.setTimeout(840_000);
  const fotos = process.env.CAPTURAS === "1";
  const antiga = false;
  const nomes = antiga ? ["entrada"] : fotos ? ["entrada", "onboarding"] :
    ["entrada", "onboarding", "casca", "foco", "situacoes", "panorama"];
  const projetos = fotos ? ["mac-casca-chromium"] : antiga ? ["mac-casca"] :
    ["mac-casca", "mac-casca-chromium"];
  const relatorio = join(mkdtempSync(join(tmpdir(), "mac-26-")), "mac.json");
  const raiz = resolve(process.cwd(), "../..");
  const env = { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: relatorio };
  delete env.TEST_WORKER_INDEX;
  delete env.TEST_PARALLEL_INDEX;
  const rodada = spawnSync("pnpm", [
    "--filter", "@app/mac", "roteiro", ...projetos.map(p => "--project=" + p),
    ...nomes.map(nome => "roteiro/" + nome + "\\.spec\\.ts$"),
    "--workers=1", "--reporter=json"
  ], { cwd: raiz, env, encoding: "utf8", timeout: 800_000, maxBuffer: 10_000_000 });
  if (fotos) {
    const pasta = join(raiz, "test-results/capturas/ENTRADA-APP");
    if (existsSync(pasta)) cpSync(pasta, join(raiz, "test-results/fidelidade/MS-26"), {recursive: true});
  }
  if (!existsSync(relatorio)) throw new Error(JSON.stringify(rodada.error) + (rodada.stdout + rodada.stderr).slice(-1800));
  const { suites, stats, errors } = JSON.parse(readFileSync(relatorio, "utf8"));
  const faltam = new Set(nomes);
  const falhas = [];
  for (const suite of suites) {
    const porProjeto = {};
    const nome = suite.file.split("/").pop().split(".")[0];
    function ler(grupo) {
      for (const caso of grupo.specs) for (const t of caso.tests) {
        const placar = porProjeto[t.projectName] ??= {ok:0, falha:0, pulado:0, oscilou:0};
        if (t.status === "skipped") placar.pulado++;
        else if (t.status === "unexpected") {
          placar.falha++;
          const detalhe = t.results.at(-1).errors.map(e=>e.message).join(" ").replace(/\u001b\[[0-9;]*m/g,"").replace(/\s+/g," ");
          const erro = {nome,projeto:t.projectName,caso:caso.title,linha:t.results.at(-1).errors[0]?.location?.line, detalhe:detalhe.slice(0,760)};
          console.log(JSON.stringify(erro));
          falhas.push(erro);
        } else {placar.ok++; if (t.status === "flaky") placar.oscilou++;}
        if (t.status !== "skipped") faltam.delete(nome);
      }
      for (const filho of grupo.suites ?? []) ler(filho);
    }
    ler(suite);
    console.log(JSON.stringify({nome,porProjeto}));
  }
  console.log(JSON.stringify({stats,fora:errors.length, faltam:[...faltam]}));
  if (rodada.status !== 0 || errors.length || faltam.size || falhas.length) throw new Error(JSON.stringify({faltam:[...faltam],erro:errors[0]?.message,primeira:falhas[0],stats}));
});
