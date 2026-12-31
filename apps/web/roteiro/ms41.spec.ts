// capturas: ms41-composicao-depois --project=memoria
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { test } from "@playwright/test";
import { existsSync,readFileSync } from "node:fs";
test("Composição de duas janelas do processo de ensaio", async ({}, info) => {
  test.setTimeout(1120000);
  const cwd = resolve(process.cwd(), "../..");
  const env = {
    ...process.env,
    MC02_07_ENSAIO: join(cwd,"dist/mac"),
    MC02_07_COMPOSTAS: join(cwd,"test-results/fidelidade/MS-41"),
    COMPILACAO_DE_PROVA:"1",
    MS41PROBE:"nao",
  };
  const executar = (cmd:string, args:string[]) => {
    try {execFileSync(cmd,args,{cwd,env,maxBuffer:12000000});}
    catch (e) {
      const err=e as {stdout:Buffer; stderr:Buffer};
      throw new Error(err.stdout.toString().split("\n").filter(l=>/error:|Error|failed|expect/i.test(l)).slice(0,14).join("\n").slice(0,1800)+err.stderr.toString().slice(-2900));
    }
  };
  try {
    executar("bash", ["apps/mac/scripts/construir.sh","--ensaio"]);
    executar("pnpm",["exec","vitest","run","--project","unidade","--maxWorkers","1","apps/mac/tests/ms41.test.ts"]);
  } finally {
    const file=join(env.MC02_07_COMPOSTAS,"dados.txt");
    if(existsSync(file)) await info.attach("diagnosticos-das-capturas.txt",{body:readFileSync(file),contentType:"text/plain"});
  }
});
