// capturas: ms28-vidro-b --project=memoria
import { execFileSync } from "node:child_process";
import { join,resolve } from "node:path";
import { test } from "@playwright/test";
test("Janela de ensaio do Mac em claro e grafite sobre três fundos", async () => {
  test.setTimeout(1150000);
  const cwd = resolve(process.cwd(), "../..");
  const env = {
    ...process.env,
    MC02_07_ENSAIO: join(cwd,"dist/mac"),
    MC02_07_COMPOSTAS: join(cwd,"test-results/fidelidade/MS-28-nativo"),
    MC02_07_MEDIDOR: join(cwd,"dist/mac/medir-contraste"),
  };
  const executar = (cmd:string, args:string[]) => {
    try {
      execFileSync(cmd,args,{cwd,env,maxBuffer:12000000});
    } catch (e) {
      const err=e as {stdout:Buffer; stderr:Buffer};
      throw new Error(err.stdout.toString().slice(-1500)+err.stderr.toString().slice(-1500));
    }
  };
  executar("bash", ["apps/mac/scripts/construir.sh","--ensaio"]);
  executar("swiftc",["apps/mac/tests/medir-contraste.swift","-o",env.MC02_07_MEDIDOR]);
  executar("pnpm",["exec","vitest","run","--project","unidade","--maxWorkers","1","apps/mac/tests/contraste-com-fundo.test.ts"]);
});
