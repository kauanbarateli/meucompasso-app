// capturas: mc30-01ms48tab --project=next
import { resolve } from "node:path";

import { test, expect } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, use, info) => {
    if (info.project.name !== "next" || process.env.CAPTURAS !== "1") return use(baseURL);
    const server = await subirComCofre("start", crypto.randomUUID());
    const previous = process.env.APP_ORIGEM
    try {
      process.env.APP_ORIGEM=server.origem;
      await use(server.origem);
    } finally {
      if(previous) process.env.APP_ORIGEM=previous
      else delete process.env.APP_ORIGEM
      await server.parar();
    }
  },
});

test("Foco ao desfazer no teclado", async ({page,app},info)=>{
  await page.emulateMedia({reducedMotion:"reduce"})
  await app.abrir()
  const name="Separar as referências"
  await app.tarefaDeOntem(name)
  await page.locator('nav a[href="/tarefas"]').first().click()
  const row=page.getByRole("button",{name,exact:true})
  const undo=page.getByRole("button",{name:"Desfazer",exact:true})
  const navigate=async(target:typeof row,key="Tab")=>{
    await expect(target).toBeVisible()
    for(let n=0;n<60;n++){
       if(await target.evaluate(e=>document.activeElement===e))break
       await page.keyboard.press(key)
    }
    await expect(target).toBeFocused()
  }
  const take=async(action:string)=>{
    await expect(row).toBeFocused()
    await page.evaluate(()=>document.fonts.ready)
    for(const theme of ["claro","grafite"]){
      await page.emulateMedia({colorScheme:theme==="grafite"?"dark":"light",reducedMotion:"reduce"})
      await page.evaluate(t=>document.documentElement.dataset.mcTheme=t,theme)
      await expect(row).toBeFocused()
      expect(await row.evaluate(e=>getComputedStyle(e).outlineStyle)).not.toBe("none")
      const path=resolve(process.cwd(),"../../test-results/fidelidade/MS48",info.project.name,action+"-"+theme+".png")
      await page.screenshot({path,animations:"disabled"})
    }
  }
  await navigate(page.getByRole("checkbox",{name:"Concluir "+name}))
  await page.keyboard.press("Space")
  await take("concluir")
  await navigate(undo,"Shift+Tab")
  await page.keyboard.press("Enter")
  await expect(undo).toBeHidden()
  await take("volta-da-conclusao")
  await page.keyboard.press("Enter")
  const detail=page.getByRole("dialog",{name:"Detalhes da tarefa"})
  await navigate(detail.getByRole("button",{name:"Excluir tarefa",exact:true}))
  await page.keyboard.press("Enter")
  await detail.getByRole("button",{name:"Confirmar exclusão"}).click()
  await expect(detail).toBeHidden()
  await expect(row).toHaveCount(0)
  await expect(page.getByRole("heading",{name:"Tarefas",exact:true})).toBeFocused()
  await navigate(undo)
  await page.keyboard.press("Enter")
  await take("volta-da-exclusao")
})


import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import type { JSONReport, JSONReportSuite } from "@playwright/test/reporter";

test("MS-48 · pacote do Mac com a ponte simulada", async () => {
  test.setTimeout(840_000);
  const fotos = process.env.CAPTURAS === "1";
  const nomes = fotos ? ["tarefas-edicao"] : ["tarefas-edicao"];
  const projetos = fotos ? ["mac-chromium"] : ["mac-chromium","mac-webkit"];
  const relatorio = join(mkdtempSync(join(tmpdir(), "mac-48-")), "mac.json");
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
      "--grep", "Foco ao desfazer no teclado", "--workers=1",
      "--reporter=json",
    ],
    { cwd: raiz, env, encoding: "utf8", timeout: 800_000, maxBuffer: 10_000_000 },
  );
  if (fotos) {
    const pasta = join(raiz, "test-results/capturas/MS-48");
    if (existsSync(pasta))
      cpSync(pasta, join(raiz, "test-results/fidelidade/MS-48"), { recursive: true });
  }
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
            const erros = t.results.at(-1)?.errors ?? [];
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
  if (rodada.status !== 0 || errors.length || faltam.size || falhas.length)
    throw new Error(
      JSON.stringify({ faltam: [...faltam], erro: errors[0]?.message, primeira: falhas[0], stats }),
    );
});


