// capturas: ms104junta6 --project=memoria --data-de-hoje
/** Captura só a janela isolada da Primeira abertura no Mac do GitHub. */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = join(root, "test-results/fidelidade/primeira-abertura-app");
const run = (cmd: string, ...args: string[]) =>
  execFileSync(cmd, args, { cwd: root, timeout: 840_000 });

test("Primeira abertura no app montado · da criação até reabrir a cópia restaurada", async () => {
  test.setTimeout(1_200_000);
  const temp = process.env.RUNNER_TEMP;
  if (
    !temp ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.platform !== "darwin" ||
    !process.env.GITHUB_REF_NAME?.startsWith("provas/capturas-ms104")
  ) {
    throw Error("Exige o Mac descartável da prova da Primeira abertura.");
  }
  const dir = mkdtempSync(join(temp, "biblioteca-"));
  
  const trace: string[] = [];
  try {
    mkdirSync(output, { recursive: true });
    mkdirSync(join(dir, "roteiro"));
    writeFileSync(join(dir,"roteiro/photos.js"),String.raw`const PhotoProof={async run(mode) {
  const [,kind,phase]=mode.split("-");
  const query=s=>document.querySelector(s);
  const wait=async(check,name)=>{
    for(let i=0;i<400;i++){
      const el=check();
      if(el)return el;
      await pause(30);
    }
    throw Error("Espera "+name+" em "+(query("h1")?.textContent||"abertura")+" · "+(query("[role=alert]")?.textContent||""));
  };
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const send=(type,action,fields={})=>window.webkit.messageHandlers.ponte.postMessage({contract:"ponte-mac/v1",type,action,...fields});
  const disk=async()=>{
    const result=await send("copia","motorLer",{depois:null,revisao:null});
    if(!result.ok||result.data.proxima!==null)throw Error("Leitura incompleta");
    return result.data;
  };
  const step=name=>wait(()=>query(".first-run[data-step="+name+"]"),name);
  const click=async name=>(await wait(()=>[...(query("dialog[open]")||document).querySelectorAll("button")].find(b=>!b.disabled&&b.getAttribute("aria-disabled")!=="true"&&b.getClientRects().length&&(b.getAttribute("aria-label")||b.textContent.trim())===name),name)).click();
  const photo=async(name,theme)=>{
    document.documentElement.dataset.mcTheme=theme;
    await document.fonts.ready;
    await pause(400);
    window.webkit.messageHandlers.prova.postMessage("foto "+name);
    await pause(1100);
  };
  const models={
    work:["Próxima entrega","Planejar o dia",5,"projetos", "Definir o que entregar","Combinar o prazo com a equipe"],
    solo:["Propostas para clientes","Retomar contatos",2,"projetos", "Revisar o portfólio","Preparar um orçamento"],
    home:["Casa em ordem","Caminhar",3,"habitos","Fazer a lista de compras","Separar roupas para doar"],
    school:["Semestre","Revisar a matéria",3,"estudos","Separar o material das disciplinas","Anotar as datas das provas"]
  };
  const expected=kind==="restore"?"school":kind;
  const records=rows=>rows.linhas.map(row=>row.valor).filter(value=>value.type&&value.type!=="recibo"&&value.type!=="primeira_abertura");
  const check=async()=>{
    await wait(()=>query('a[href="#tarefas"]'),"menu depois da escolha");
    const snapshot=await disk();
    const rows=records(snapshot);
    if(query(".first-run")) throw Error("Abertura inesperada");
    const filtered=t=>rows.filter(r=>r.type===t).map(r=>r.fields);
    const model=models[expected];
    if(!model){
      if(rows.length) throw Error("Criou dados em branco");
      await wait(()=>query(".tarefas-vazia"),"vazio");
      return;
    }
    const [project,habit,days,first,...tasks]=model;
    if(rows.length!==5)throw Error("Tipos "+rows.map(r=>r.type));
    if(filtered("projeto")[0]?.name!==project)throw Error("Projeto");
    const routine=filtered("habito")[0];
    const goal=Object.entries(routine).filter(([key])=>key.startsWith("goal_"));
    if(routine.name!==habit||goal.length!==1||goal[0][1]!==days)throw Error("Meta semanal do hábito");
    const monday=new Date(goal[0][0].slice(5).replaceAll("_","-")+"T00:00:00Z");
    const gap=(Date.parse(routine.started_on+"T00:00:00Z")-monday.getTime())/86400000;
    if(monday.getUTCDay()!==1||!(gap>=0&&gap<7))throw Error("Semana da meta");
    if(filtered("tarefa").length!==2 || tasks.some(t=>!filtered("tarefa").some(row=>row.title===t&&row.due_on==null)))throw Error("Tarefas");
    if(JSON.parse(filtered("perfis_painel")[0].state).profiles[0].blocks[0].id!==first)throw Error("Ordem");
    await wait(()=>[...document.querySelectorAll(".tarefas-abrir")].length===2,"duas tarefas");
    if(kind==="solo"&&phase==="create"){
      // Só neste banco efêmero. Reabra uma base sem nenhum registro da primeira abertura.
      const mudancas=snapshot.linhas.filter(r=>["recibo","primeira_abertura"].includes(r.valor.type)).map(r=>({tipo:"apagar",id:r.id}));
      if(!(await send("copia","motorGravar",{revisao:snapshot.revisao,mudancas})).ok)throw Error("Preparar base anterior");
    }
    if(phase==="old"&&snapshot.linhas.some(r=>r.valor.type==="primeira_abertura"))throw Error("Base anterior com marca");
    if(kind==="school"&&phase==="create"){
      const saved=await send("copiaLocal","copiarAgora");
      if(!saved.ok)throw Error("Cópia "+saved.error?.code);
    }
    query('a[href="#painel"]').click();
    await wait(()=>query(".overview-grid [data-block]")?.dataset.block===first && document.querySelectorAll(".overview-grid [data-block]").length===8,"ordem no Painel");
    if(expected!=="school")await wait(()=>query(".start-reminder"),"lembrete");
    if(phase==="old"||phase==="restored"||phase==="read"&&kind==="work") await photo("painel-"+kind,kind==="work"?"grafite":"claro");
  };
  if(["read","old","restored"].includes(phase)){
    await check();
    return mode;
  }
  if(phase==="recover"){
    await step("start");
    if(records(await disk()).length)throw Error("Destino com dados");
    await click("Recuperar uma cópia");
    for(let n=0;n<2;n++){
      const input=await wait(()=>query("#entrada-recuperacao:not([readonly])"),"campo");
      input.value=synthetic;
      await click("Escolher arquivo…");
      if(n===0)await wait(()=>query(".copia-erro")?.textContent && !query("dialog[open] dl"),"arquivo danificado");
    }
    await wait(()=>query("dialog[open] dl"),"conferência");
    const counts=Object.fromEntries([...document.querySelectorAll("dialog dt")].map(el=>[el.textContent,el.nextElementSibling.textContent]));
    if(counts.Tarefas!=="2"||query("#entrada-recuperacao")) throw Error("Prévia");
    await photo("conferir","grafite");
    await click("Sim, restaurar");
    await wait(()=>query(".copia-fim h1")?.textContent==="Cópia restaurada","troca");
    await photo("copia","claro");
    return mode;
  }
  if(phase==="pick"||phase==="create"){
    await step("start");
    if(kind==="skip"){
      await click("Pular configuração");
      await check();
      return mode;
    }
    if(kind==="work")await photo("comecar","claro");
    await click("Começar do zero");
    await step("model");
    query('input[value="'+kind+'"]').click();
    await wait(()=>query('input[value="'+kind+'"]')?.checked && query("footer button:last-child:enabled"),"escolha salva");
    if(kind!=="blank"&&!query("dl")?.textContent.includes(models[kind][1])) throw Error("Prévia difere");
    await photo("modelo-"+kind,kind==="work"||kind==="solo"?"grafite":"claro");
    if(phase==="pick")return mode;
  }
  if(phase==="create"||phase==="resume"){
    await step("model");
    if(!query('input[value="'+kind+'"]')?.checked)throw Error("A escolha não voltou");
    await click("Continuar");
    await step("backup");
    if(phase==="resume")return mode;
  }
  await step("backup");
  const before=await disk();
  if(records(before).length)throw Error("Criou antes de confirmar");
  if(kind==="school"){
    await click("Escolher pasta");
    await wait(()=>query(".start-folder")?.textContent.includes("Primeiro"),"pasta");
    await photo("destino","claro");
    await click("Concluir");
  }else await click("Decidir depois");
  if(phase==="fail"){
    await wait(()=>query("[role=alert]")?.textContent.includes("Não foi possível salvar"),"aviso da falha");
    const after=await disk();
    if(before.revisao!==after.revisao||records(after).length)throw Error("Gravou parte");
    await photo("falha","grafite");
    return mode;
  }
  await check();
  return mode;
}};
`);
    run("swiftc", "-O", "apps/mac/local/Provas/SyntheticPhoto.swift", "-o", join(dir,"sample"));
    run(join(dir,"sample"), join(dir,"sintetica.jpg"));
    run("pnpm", "--filter", "@app/mac", "exec", "vite", "build", "--config", "vite.local.ts");
    run("bash", "apps/mac/local/montar.sh", dir, "1", "prova");
    const name = readdirSync(join(dir, "prova")).find((item) => item.endsWith(".app"));
    if (!name) throw Error("Falta a montagem de prova.");
    const app = join(dir, "prova", name, "Contents/MacOS/AppLocal");
    async function open(mode: string) {
      const child = spawn(app, [mode, "0"], { cwd: root, timeout: 90_000 });
      const ended = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      child.stderr.resume();
      const lines = [];
      let windowId: string | undefined;
      for await (const line of createInterface({ input: child.stdout })) {
        if (line === "ponte" || line === "disco respondeu") continue;
        lines.push(line);
        trace.push(`${mode} ${line}`);

        if (/^janela [1-9]\d*$/.test(line)) windowId = line.slice(7);
        if (windowId && /^foto [a-z-]+$/.test(line)) {
          const file = join(output, `${line.slice(5)}.png`);
          run("/usr/sbin/screencapture", "-x", "-o", `-l${windowId}`, file);
        }
      }
      expect(await ended, lines.join(" ")).toBe(0);
      expect(lines).toContain(`OK ${mode}`);
    }
    for(const step of ["work-pick","work-resume","work-fail","work-finish","work-read","home-create","home-read","solo-create","solo-old","blank-create","blank-read","skip-create","skip-read","school-create","restore-recover","restore-restored"]){
      await open("photoStart-"+step);
    }
    await open("first");
    await open("confere");
    expect(readdirSync(output).filter(file=>file.endsWith(".png")).length).toBeGreaterThanOrEqual(13);
  } finally {
    await test.info().attach("diagnosticos-das-capturas.txt", {
      contentType: "text/plain",
      body: Buffer.from(trace.join("\n")),
    });
  }
});

