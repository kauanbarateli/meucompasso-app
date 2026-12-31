import {test, expect} from "@playwright/test";
import {resolve} from "node:path";
for (const tema of ["claro","grafite"]) test("Capa de reserva e leitura no Mac em "+tema,async({page})=>{
 test.setTimeout(85000);
 await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark", reducedMotion:"reduce"});
 await page.setViewportSize({width:1024,height:768});
 await page.goto("/");
 await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
 await page.evaluate(tema=>{
   document.documentElement.dataset.mcTheme=tema;
   const bridge=(window as any).webkit.messageHandlers.ponte;
   const send=bridge.postMessage.bind(bridge);
   let sessao:any=null;
   let livro:any=null;
   const capa={cover_id:240727,capa:"/api/v1/capas/240727"};
   bridge.postMessage=async(m:any)=>{
     if(m.type==="consultar"&&m.name==="sessaoDeLeitura")return {contract:m.contract,ok:true,data:{sessao,agora:new Date().toISOString()}};
     if(m.type==="enviar"&&m.operation.command.endsWith("SessaoDeLeitura")){
      const {command,entity_id,operation_id,changes}=m.operation;
      if(command==="iniciarSessaoDeLeitura"){
       sessao={id:entity_id,work_id:changes.work_id.next,version:1,title:livro.title,author:livro.author,page_count:240,page:84,...capa,started_at:new Date().toISOString(),accumulated_ms:0,status:"andando"};
      }else if(command==="pausarSessaoDeLeitura")sessao={...sessao,started_at:null,accumulated_ms:72000,status:"pausada",version:2};
      return {contract:m.contract,ok:true,receipt:{entity_id,operation_id,result:"applied",code:null,message:null,version:sessao.version}};
     }
     const r=await send(m);
     if(m.type==="consultar"&&m.name==="resumoDaBiblioteca"&&r.ok){
      r.data.busca_de_capas=true;
      for (const l of r.data.livros) livro=Object.assign(l,capa);
     }
     if(m.type==="consultar"&&m.name==="leituraAtual"&&r.data?.livro)Object.assign(r.data.livro,capa);
     return r;
   };
 },tema);
 const button=(name:string)=>page.getByRole("button",{name,exact:true}).first();
 const title="A casa das marés";
 const nav=async(name:string)=>{await button("Abrir menu").click();await page.locator("#menu-destinos").getByRole("link",{name,exact:true}).click()};
 const foto=async(tela:string)=>{
   await expect(page.locator(".biblioteca-foto")).toHaveCount(0);
   await expect(page.locator(".biblioteca-impressao svg").last()).toBeVisible();
   await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/mac-"+tela+"-"+tema+"-1024.png"),animations:"disabled",caret:"hide"});
 };
 await nav("Biblioteca");
 await button("Adicionar livro").click();
 const dlg=page.getByRole("dialog",{name:"Adicionar livro"});
 await dlg.getByLabel("Título").fill(title);
 await dlg.getByLabel("Autor",{exact:true}).fill("Elisa Fontes");
 await dlg.getByLabel("Página atual").fill("84");
 await dlg.getByLabel("Total de páginas").fill("240");
 await expect(button("Buscar capas")).toHaveCount(0);
 await dlg.getByRole("button",{name:"Adicionar ao painel"}).click();
 await expect(dlg).toBeHidden();
 await expect(button(title)).toBeVisible();
 await page.getByRole("button",{name:/^Dispensar: Livro adicionado/}).click();
 await foto("estante");
 const data=page.locator(".biblioteca-ritmo .bloco-contador");
 await expect(data).toBeVisible();
 expect(await data.evaluate(element=>{
   const faixa=document.createRange();
   faixa.selectNodeContents(element);
   const box=faixa.getBoundingClientRect();
   const alvo=document.elementFromPoint(box.right-2,box.y+box.height/2);
   return element.contains(alvo);
 })).toBe(true);
 const tabela=page.getByRole("button",{name:"Ver em tabela"});
 await tabela.scrollIntoViewIfNeeded();
 await tabela.click();
 await expect(page.getByRole("button",{name:"Ocultar tabela"})).toBeVisible();
 await page.getByRole("button",{name:"Ocultar tabela"}).click();
 await page.evaluate(()=>window.scrollTo(0,0));
 await button(title).click();
 await expect(page.getByRole("heading",{name:"Detalhes do livro"})).toBeVisible();
 await foto("livro");
 await button("Editar "+title).click();
 await expect(button("Buscar capas")).toHaveCount(0);
 await page.keyboard.press("Escape");
 await expect(page.getByRole("dialog")).toHaveCount(0);
 await button("Iniciar leitura").click();
 await button("Começar").click();
 await expect(button("Pausar")).toBeEnabled();
 await button("Pausar").press("Space");
 await expect(button("Retomar")).toBeVisible();
 await expect(page.getByRole("timer")).toHaveText("00:01:12");
 await foto("pausa");
 await page.keyboard.press("Escape");
 await expect(page.getByRole("dialog")).toHaveCount(0);
 await button("Voltar à leitura").click();
 await expect(button("Retomar")).toBeFocused();
 await expect(page.getByRole("timer")).toHaveText("00:01:12");
 await page.keyboard.press("Escape");
 await expect(page.getByRole("dialog")).toHaveCount(0);
 await page.getByRole("link",{name:"Painel",exact:true}).click();
 await expect(page.locator(".biblioteca-painel .biblioteca-botao-capa")).toBeVisible();
 await page.locator(".biblioteca-painel").scrollIntoViewIfNeeded();
 await foto("painel");
});
