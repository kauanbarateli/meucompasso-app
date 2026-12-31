// capturas: mc30-01ms41original --project=memoria

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { test } from "@playwright/test";
import type { JSONReport, JSONReportSuite } from "@playwright/test/reporter";

test("MS-41 · pacote do Mac com a ponte simulada", async ({},info) => {
  test.setTimeout(840_000);
  const nomes = ["ms41"];
  const projetos = ["mac-casca-chromium","mac-casca"];
  const relatorio = join(mkdtempSync(join(tmpdir(), "mac-27-")), "mac.json");
  const raiz = resolve(process.cwd(), "../..");
  const env: NodeJS.ProcessEnv = { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: relatorio };
  delete env.TEST_WORKER_INDEX;
  delete env.TEST_PARALLEL_INDEX;
  const rodada = spawnSync(
    "pnpm",
    [
      "--filter",
      "@app/mac",
      "roteiro",
      ...projetos.map((p) => `--project=${p}`),
      ...nomes.map((nome) => `roteiro/${nome}\\.spec\\.ts$`),
      "--workers=1", "--repeat-each=1", 
      "--reporter=json",
    ],
    { cwd: raiz, env, encoding: "utf8", timeout: 800_000, maxBuffer: 10_000_000 },
  );
  if (!existsSync(relatorio))
    throw new Error(JSON.stringify(rodada.error) + (rodada.stdout + rodada.stderr).slice(-1800));
  const { suites, stats, errors }: JSONReport = JSON.parse(readFileSync(relatorio, "utf8"));
  const faltam = new Set(nomes);
  const falhas: unknown[] = [];
  for (const suite of suites) {
    const porProjeto: Record<
      string,
      { ok: number; falha: number; pulado: number; oscilou: number }
    > = {};
    const nome = suite.file.split("/").pop()?.split(".")[0] ?? "desconhecido";
    function ler(grupo: JSONReportSuite) {
      for (const caso of grupo.specs)
        for (const t of caso.tests) {
          const placar = porProjeto[t.projectName] ?? { ok: 0, falha: 0, pulado: 0, oscilou: 0 };
          porProjeto[t.projectName] = placar;
          if (t.status === "skipped") placar.pulado++;
          else if (t.status === "unexpected") {
            placar.falha++;
            for (const line of t.results.at(-1)?.stdout ?? []) if("text" in line) console.log(line.text); const erros = t.results.at(-1)?.errors ?? [];
            const detalhe = stripVTControlCharacters(erros.map((e) => e.message).join(" ")).replace(
              /\s+/g,
              " ",
            );
            const erro = {
              nome,
              projeto: t.projectName,
              caso: caso.title,
              linha: erros[0]?.location?.line,
              detalhe: detalhe.slice(0, 760),
            };
            console.log(JSON.stringify(erro));
            falhas.push(erro);
          } else {
            placar.ok++;
            if (t.status === "flaky") placar.oscilou++;
          }
          if (t.status !== "skipped") faltam.delete(nome);
        }
      for (const filho of grupo.suites ?? []) ler(filho);
    }
    ler(suite);
    console.log(JSON.stringify({ nome, porProjeto }));
  }
  console.log(JSON.stringify({ stats, fora: errors.length, faltam: [...faltam] }));
  const check = join(raiz,'test-results/fidelidade/ms41medidas.txt');
  if (existsSync(check)) await info.attach("diagnosticos-das-capturas.txt",{body:readFileSync(check),contentType:"text/plain"});
  if (stats.expected !== 4 || rodada.status !== 0 || errors.length || faltam.size || falhas.length)
    throw new Error(
      JSON.stringify({ faltam: [...faltam], erro: errors[0]?.message, primeira: falhas[0], stats }),
    );
});
import { test as prova, expect as exige } from "./casca.ts";
import { resolve as caminho } from "node:path";
for(const tema of ["claro","grafite"] as const) {
  prova("Site sem a moldura do Mac "+tema, async({page,app})=>{
    await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
    await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark",reducedMotion:"reduce"});
    await app.abrir();
    await exige(page.getByText("Nenhuma tarefa para hoje.").first()).toBeVisible();
    await page.getByRole("button",{name:"Abrir menu",exact:true}).click();
    await exige(page.locator(".navegador-filtro input")).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
    await page.waitForTimeout(580);
    await page.screenshot({path:caminho(process.cwd(),"../../test-results/fidelidade/site-"+tema+".png"),animations:"disabled",caret:"hide"});
  });
}
