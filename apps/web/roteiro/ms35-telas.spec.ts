// capturas: mc30-01ms35baseb --project=next
import { resolve } from "node:path";
import { expect, test, notaSalva } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
import { abrirDestino } from "./abrir-destino.ts";
test.use({baseURL:async({baseURL},use,info)=>{
  if (process.env.CAPTURAS!=="1" || info.project.name!=="next") return use(baseURL);
  const server=await subirComCofre("start",crypto.randomUUID());
  try { await use(server.origem); } finally { await server.parar(); }
}});
import { documentoDoTexto } from "@app/notas/dominio";
test("Materiais recentes abre a nota da linha",async({page,app},info)=>{
 test.setTimeout(130000);
 const mac=info.project.name.startsWith("mac-");
 const before=true;
 const picture=process.env.CAPTURAS==="1";
 const title="Roteiro da visita";
 const name="Ateliê do Norte";
 const editor=page.getByRole("textbox",{name:"Título",exact:true});
 const row=page.locator(".projetos-item").filter({hasText:title});
 const link=row.getByRole("link");
 const go=async()=>{
   await page.setViewportSize({width:1440,height:900});
   const back=page.getByRole("button",{name:"Voltar às notas"});
   if(await back.isVisible()) await back.click();
   if(mac) await page.getByRole("link",{name:"Projetos",exact:true}).click();
   else await page.goto("/projetos");
   await expect(link).toBeVisible();
 };
 await page.emulateMedia({reducedMotion:"reduce"});
 await app.abrir();
 if(mac) {
 await page.evaluate(({title,name,content})=>{
  const id="0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c02";
  const note={id,version:1,title,first_line:"Chegar às nove",notebook_id:null,notebook_name:null,changed_at:"2026-03-16T14:00:00.000Z",archived:false,versoes:0,content,created_at:"2026-03-16T14:00:00.000Z"};
  const project={version:1,arquivado:false,capa_id:null,capa_pendente_id:null,proxima:null,folhas:[],progresso:{concluidas:0,contam:0,canceladas:0,porcentagem:null},id:"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",nome:name};
  window.memoria.projetosDeProva={hoje:"2026-03-16",projetos:[project],entregas:[]};
  const responses: Record<string,unknown>={materiaisRecentes:{materiais:[{id:"0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c03",titulo:title,projeto:name,origem:"Notas",icone:"nota",destino:"/notas?nota="+id}]},cadernos:{items:[],quick_total:1,total:1},notas:{items:[note],mais:false}};
  const bridge=(window as any).webkit.messageHandlers.ponte;
  const original=bridge.postMessage.bind(bridge);
  bridge.postMessage=async(m:any)=>{
    if(m.type==="consultar" && (m.name in responses || (m.name==="nota" && m.params.id===id))) return {contract:"ponte-mac/v1",ok:true,data:m.name==="nota"?note:responses[m.name]};
    return original(m);
  };
 },{title,name,content:documentoDoTexto("Chegar às nove")});
 } else {
 await page.getByRole("link",{name:"Projetos",exact:true}).click();
 await page.getByRole("button",{name:"Novo projeto"}).click();
 const dialog=page.getByRole("dialog",{name:"Novo projeto"});
 await dialog.getByLabel("Nome do projeto").fill(name);
 await dialog.getByRole("button",{name:"Salvar"}).click();
 await expect(page.getByRole("heading",{name,level:1})).toBeVisible();
 await page.goto("/notas");
 await page.getByRole("button",{name:"Nova nota",exact:true}).click();
 await expect(editor).toBeFocused();
 await page.keyboard.type(title);
 await expect(notaSalva(page)).toBeVisible({timeout:15000});
 const region=page.getByRole("region",{name:"Projetos"});
 await region.getByLabel("Vincular a um projeto").selectOption({label:name});
 await region.getByRole("button",{name:"Vincular",exact:true}).click();
 await expect(region.getByRole("link",{name,exact:true})).toBeVisible();
 }
 await go();
 await expect(link).toHaveCount(1);
 await expect(link).toHaveAttribute("href",/^\/notas\?nota=/);
 const capture=async(label:string)=>{
  if(!picture)return;
  for(const theme of ["claro","grafite"]) {
    await page.emulateMedia({colorScheme:theme==="claro"?"light":"dark",reducedMotion:"reduce"});
    await page.evaluate(async t=>{document.documentElement.dataset.mcTheme=t;await document.fonts.ready;},theme);
    for(const [width,height] of (mac?[[1280,848],[900,600]] as const:[[1440,900],[390,844]] as const)){
     await page.setViewportSize({width,height});
     await row.evaluate(r=>r.scrollIntoView({block:"center"}));
     await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/MS-35",mac?"Mac":"Site",label+"-"+theme+"-"+width+".png"),animations:"disabled"});
     expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
    }
  }
 };
 const measured=async()=>row.evaluate(element=>{
   const a=element.querySelector("a")!.getBoundingClientRect(),b=element.getBoundingClientRect();
   return [b.width-a.width,b.height-a.height];
 });
 if(before){await link.focus();await capture("antes");expect((await measured())[0]).toBeGreaterThan(5);return;}
 await expect(link).toHaveAccessibleName(/Roteiro da visita.*Notas.*Ateliê do Norte/);
 await link.focus();
 const tab=info.project.name.includes("webkit")?"Alt+Tab":"Tab";
 await page.keyboard.press("Shift+"+tab);
 await page.keyboard.press(tab);
 await expect(link).toBeFocused();
 expect(await link.evaluate(el=>el.matches(":focus-visible") && getComputedStyle(el).outlineStyle!=="none")).toBeTruthy();
 await capture("depois");
 expect.soft(Math.max(...await measured())).toBeLessThanOrEqual(1);
 await page.keyboard.press("Enter");
 await expect(editor).toHaveValue(title);
 for (const target of [".projetos-placa",".projetos-linha-legenda","a>svg","margem"]) {
    await go();
    if(target==="margem") {
       await page.setViewportSize({width:mac?900:390,height:800});
       await row.evaluate(r=>r.scrollIntoView({block:"center"}));
       await row.click({position:{x:6,y:5}});
    } else await row.locator(target).click();
    await expect(editor).toHaveValue(title);
 }
});
