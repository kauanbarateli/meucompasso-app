// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it,expect,vi } from "vitest";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
it("confere o roteiro compilado com a porta em memória antes de comparar com a janela",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"notas-"));
  execFileSync("pnpm",["--filter","@app/mac","exec","vite","build","--config","vite.prova-notas.ts","--outDir",dir]);
  const code=readFileSync(join(dir,"note-area.js"),"utf8");
  const execute = new Function("mode","return (async()=>{"+code+"\nreturn await NoteProof.run(mode);})();");
  const pasta=pastaEmMemoria();
  const events=new EventTarget();
  const sim=ponteEmMemoria(pasta,events);
  let disk=armazemDoMac().porta;
  const folders=new Set(["Oficina"]);
  const marks=[];
  const postMessage=async(q)=>{
    const { contract,action,nome,novo }=q;
    const ok=(data=null)=>({ok:true,contract,data});
    const fail=(code)=>({ok:false,contract,error:{code,message:code}});
    switch(action){
      case "motorLer":return ok({...await disk.carregar(),proxima:null});
      case "motorGravar":return ok({revisao:await disk.gravar(q.revisao,q.mudancas)});
      case "criarPasta":if(folders.has(nome))return fail("arquivo_mudou");folders.add(nome);return ok();
      case "renomearPasta":if(folders.has(novo))return fail("arquivo_mudou");folders.delete(nome);folders.add(novo);return ok();
      case "removerPasta":if(nome==="Materiais")return fail("invalido");folders.delete(nome);return ok();
      case "pastas":return ok({pastas:[...folders].sort(),proxima:null});
      case "abrirFora":return fail("nao_encontrado");
      case "listar":return ok({arquivos:(await pasta.porta.listar()).map(a=>({...a,modificado:1000})),proxima:null});
      case "parar":return ok();
      case "gravar":if(q.caminho==="Retomar.md"&&q.soma)pasta.cair("gravar","antes");break;
    }
    return sim.canal.postMessage(q);
  };
  vi.stubGlobal("window",globalThis);
  vi.stubGlobal("addEventListener",events.addEventListener.bind(events));
  vi.stubGlobal("removeEventListener",events.removeEventListener.bind(events));
  vi.stubGlobal("webkit",{messageHandlers:{ponte:{postMessage},prova:{postMessage(mark){
    marks.push(mark);
    if(mark==="alterar carta")pasta.porFora.escrever("Carta.md",pasta.texto("Carta.md").replace("Revisto","Externo"));
  }}}});
  try{
    await execute("areaFlow");
    await expect(execute("areaCrash")).rejects.toThrow();
    // Na reabertura, permitir a gravação pendente.
    const bridge=webkit.messageHandlers.ponte;
    bridge.postMessage=q=>q.action==="gravar"?sim.canal.postMessage(q):postMessage(q);
    await execute("areaRecover");
    disk=armazemDoMac().porta;
    pasta.porFora.escrever("Materiais/Projeto.md","Caderno recuperado\n");
    await execute("areaRebuild");
    expect(marks).toContain("OK índice");
  }catch(e){throw Error(marks.at(-1)+" -> "+String(e))}
},50000)
