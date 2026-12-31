// capturas: mc30-01ms57formato --project=next
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test,expect } from "@playwright/test";

test("confere o estilo dos dois roteiros de capa e registra a formatação sugerida",async({browserName:_},info)=>{
  const cwd=fileURLToPath(new URL("../../../",import.meta.url));
  const arquivos=["apps/web/roteiro/fotos-de-livros.spec.ts","apps/web/tests/foto-livro.banco.test.ts"];
  const antes=arquivos.map(nome=>readFileSync(cwd+nome,"utf8"));
  execFileSync("./node_modules/.bin/biome",["check","--write",...arquivos],{cwd});
  const depois=arquivos.map(nome=>readFileSync(cwd+nome,"utf8"));
  await info.attach("diagnosticos-das-capturas.txt",{body:JSON.stringify(depois),contentType:"text/plain"});
  const tokens=(s:string)=>s.split("\n").filter(linha=>!linha.startsWith("import ")).join("").replace(/[\s,()]/g,"");
  expect(depois.map(tokens)).toEqual(antes.map(tokens));
});
