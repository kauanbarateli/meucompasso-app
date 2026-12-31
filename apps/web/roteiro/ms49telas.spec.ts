// PNG sintético para a resposta da rota interceptada. Sem uso de imagens externas.
async function capaDeEnsaio(page: import('@playwright/test').Page) {
 const png=await page.evaluate(()=>{
 const c=document.createElement("canvas");c.width=520;c.height=800;
 const g=c.getContext("2d")!;
 const cor=(v:string)=>g.fillStyle=v;
 const bloco=(x:number,y:number,w:number,h:number,v:string)=>{cor(v);g.fillRect(x,y,w,h)};
 const disco=(x:number,y:number,r:number,v:string)=>{cor(v);g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()};
 const faixa=(x:number,y:number,w:number,v:string)=>{cor(v);g.beginPath();g.moveTo(0,y);g.quadraticCurveTo(110+x,y-70,280+x,y);g.quadraticCurveTo(467+x,y+55,520,y-5);g.lineTo(520,y+w);g.lineTo(0,y+w);g.fill()};
 const tinta="#173d43",papel="#f7e6c4",laranja="#df582b";
 bloco(0,0,520,800,papel);
 g.textAlign="center";
 cor(tinta);g.font="bold 76px Georgia,serif";g.fillText("A casa",272,130);g.fillText("das marés",272,212,392);
 g.font="bold 24px sans-serif";g.fillText("E L I S A   F O N T E S",260,275);
 disco(366,446,105,laranja);
 faixa(-40,506,300,"#78a09b");
 faixa(40,550,270,tinta);
 bloco(141,458,93,62,papel);
 cor(tinta);g.beginPath();g.moveTo(124,458);g.lineTo(181,411);g.lineTo(243,458);g.fill();
 bloco(178,481,18,40,laranja);
 for(let y=580;y<700;y+=13){
   g.strokeStyle="#74aeaa";g.lineWidth=2;
   g.beginPath();g.moveTo(-20,y);g.bezierCurveTo(203,y-92,354,y+110,540,y-30);g.stroke();
 }
 disco(260,756,13,papel);disco(266,750,11,tinta);
 return c.toDataURL("image/png").split(",")[1] ?? ""
 });
 return Buffer.from(png,"base64")
}
import {test, expect} from "@playwright/test";
import {resolve} from "node:path";
const base = false;
for(const modo of ["real","sem-capa","sem-internet"]) for (const tema of ["claro","grafite"]) test("Capa no Mac · "+modo+" · "+tema,async({page,context},info)=>{
 const motor=info.project.name.replace("mac-","");
 const telaLarga=motor==="webkit", width=telaLarga?1440:1024;
 const sinal=modo!=="sem-sinal";
 const busca=modo==="real"||modo==="sem-sinal";
 const esperaFoto=modo==="real"&&!base;
 const esperaPedido=sinal&&modo!=="sem-capa"&&!base;
 const pedidos:string[]=[],medidas:unknown[]=[];
 if(sinal)await page.addInitScript(()=>{Object.defineProperty(globalThis,"__capaRealNoMac",{value:true});});
 let imagem:Buffer;
 await page.route(/https?:\/\/([^/]+\.)?openlibrary\.org\//,route=>route.abort());
 await page.route("**/api/v1/capas/**",async r=>{
   const u=new URL(r.request().url());
   pedidos.push(r.request().method()+" "+u.pathname+u.search);
   if(modo==="real")return r.fulfill({contentType:"image/png",body:imagem});
   if(modo==="corrompida")return r.fulfill({contentType:"image/png",body:"x"});
   return r.fulfill({status:modo==="sem-internet"?503:404});
 });
 test.setTimeout(85000);
 await page.emulateMedia({colorScheme:tema==="claro"?"light":"dark", reducedMotion:"reduce"});
 await page.setViewportSize({width,height:telaLarga?900:768});
 await page.goto("/");
 await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
 imagem=await capaDeEnsaio(page);
 await page.evaluate(({tema,modo,busca})=>{
   document.documentElement.dataset.mcTheme=tema;
   const bridge=(window as any).webkit.messageHandlers.ponte;
   const send=bridge.postMessage.bind(bridge);
   let sessao:any=null;
   let livro:any=null;
   const capa=modo==="sem-capa"?{cover_id:null,capa:null}:{cover_id:240727,capa:"/api/v1/capas/240727"};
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
      r.data.busca_de_capas=busca;
      for (const l of r.data.livros) livro=Object.assign(l,capa);
     }
     if(m.type==="consultar"&&m.name==="leituraAtual"&&r.data?.livro)Object.assign(r.data.livro,capa);
     return r;
   };
 },{tema,modo,busca});
 const button=(name:string)=>page.getByRole("button",{name,exact:true}).first();
 const title="A casa das marés";
 const nav=async(name:string)=>{if(await button("Abrir menu").isVisible()) await button("Abrir menu").click();await page.locator("#menu-destinos").getByRole("link",{name,exact:true}).click()};
 const foto=async(tela:"estante"|"livro"|"leitura"|"painel")=>{

   const alvo=({estante:".biblioteca-exemplar",livro:".biblioteca-botao-capa",leitura:".biblioteca-sessao",painel:".biblioteca-painel"})[tela];
   const capa=page.locator(alvo+" .biblioteca-impressao").first(), img=capa.locator("img");
   await expect(capa).toBeVisible();
   await expect(capa.locator("svg")).toBeVisible();
   if(esperaPedido){
     await expect(img).toHaveAttribute("src","/api/v1/capas/240727");
     await expect.poll(()=>img.evaluate((i: HTMLImageElement)=>i.complete)).toBe(true);
     if(esperaFoto){
       await expect(img).toBeVisible();
       await expect(img).toHaveAttribute("data-pronta","true");
       expect(await img.evaluate((i: HTMLImageElement)=>[i.naturalWidth,i.naturalHeight])).toEqual([520,800]);
     }else{
       await expect(img).toBeHidden();
       await expect(img).toHaveAttribute("data-pronta","false");
     }
   }else await expect(img).toHaveCount(0);
   await page.evaluate(()=>document.fonts.ready.then(()=>null));
   if(tela==="estante"||tela==="livro")await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
   if(tela==="painel")await capa.evaluate(e=>e.scrollIntoView({block:"center",behavior:"instant"}));
   const medida=await capa.evaluate((e:HTMLElement)=>{
     const box=e.getBoundingClientRect(),g=getComputedStyle(e);
     const img=e.querySelector('img');
     return {x:box.x,y:box.y,w:box.width,h:box.height,modelo:e.dataset.modelo,estilo:g.outlineStyle,largura:g.outlineWidth,contorno:g.outlineStyle==="none"?"0px":g.outlineWidth,cor:g.outlineColor,fundo:g.backgroundColor,tema:getComputedStyle(document.documentElement).getPropertyValue("--mc-capa-tema").trim(),src:img?.getAttribute("src"),pronta:img?.dataset.pronta,visivel:img?getComputedStyle(img).visibility:"ausente",online:navigator.onLine};
   });
   if (tela==="leitura")expect(medida.contorno).toBe(tema==="grafite"&&!base&&!esperaFoto?"1px":"0px");
   expect(medida.tema).toBe(tema);
   expect(medida.y).toBeGreaterThanOrEqual(0);
   expect(medida.y+medida.h).toBeLessThanOrEqual(telaLarga?900:768);
   medidas.push({tela,...medida});
   await page.screenshot({scale:"css",path:resolve(process.cwd(),"../../test-results/fidelidade/"+motor+"-"+modo+"-"+tela+"-"+tema+"-"+width+".png"),animations:"disabled",caret:"hide"});
 };
 await nav("Biblioteca");
 await button("Adicionar livro").click();
 const dlg=page.getByRole("dialog",{name:"Adicionar livro"});
 await dlg.getByLabel("Título").fill(title);
 await dlg.getByLabel("Autor",{exact:true}).fill("Elisa Fontes");
 await dlg.getByLabel("Página atual").fill("84");
 await dlg.getByLabel("Total de páginas").fill("240");
 await expect(button("Buscar capas")).toHaveCount(busca&&sinal&&!base?1:0);
 if(modo==="sem-internet")await context.setOffline(true);
 await dlg.getByRole("button",{name:"Adicionar ao painel"}).click();
 await expect(dlg).toBeHidden();
 await expect(button(title)).toBeVisible();
 await page.getByRole("button",{name:/^Dispensar: Livro adicionado/}).click();
 await foto("estante");
 await button(title).click();
 await expect(page.getByRole("heading",{name:"Detalhes do livro"})).toBeVisible();
 await foto("livro");
 await button("Editar "+title).click();
 await expect(button("Buscar capas")).toHaveCount(busca&&sinal&&!base?1:0);
 await page.keyboard.press("Escape");
 await expect(page.getByRole("dialog")).toHaveCount(0);
 await button("Iniciar leitura").click();
 await button("Começar").click();
 await expect(button("Pausar")).toBeEnabled();
 await foto("leitura");
 await page.keyboard.press("Escape");
 await expect(page.getByRole("dialog")).toHaveCount(0);
 await page.getByRole("link",{name:"Painel",exact:true}).click();
 await expect(page.locator(".biblioteca-painel .biblioteca-botao-capa")).toBeVisible();
 await page.locator(".biblioteca-painel").scrollIntoViewIfNeeded();
 await foto("painel");
 expect([...new Set(pedidos)]).toEqual(esperaPedido?["GET /api/v1/capas/240727"]:[]);
 console.log("MEDIDAS "+JSON.stringify({tema,modo,motor,width,pedidos,medidas}));
});
