// capturas: mc30-01ms34visualc --project=next
import { resolve } from "node:path";
import { expect, test, notaSalva } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
import { abrirDestino } from "./abrir-destino.ts";
test.use({baseURL:async({baseURL},use,info)=>{
  if (process.env.CAPTURAS!=="1" || info.project.name!=="next") return use(baseURL);
  const server=await subirComCofre("start",crypto.randomUUID());
  try { await use(server.origem); } finally { await server.parar(); }
}});
import { diaCivil, fuso, somarDias } from "@app/base/tempo";
import { projetarSemana } from "@app/agenda/dominio";
test("Agenda com dados fictícios em abril",async({app,page},info)=>{
 test.setTimeout(135000);
 const mac=info.project.name.startsWith("mac-");
 const before=false;
 const date=diaCivil("2026-04-20");
 const zone=fuso("America/Sao_Paulo");
 const events=([
 [0,"08:00","Ateliê","work",90],[0,"10:00","Apresentação","meetings",120],
 [1,"09:00","Parque","personal",135],[1,"15:00","Ler roteiro","study",60],
 [2,"08:00","Caminhada","personal",45],[2,"09:30","Planejamento","meetings",90],[2,"12:00","Almoço","personal",60],[2,"14:00","Revisar fotos","work",90],
 [3,"08:30","Design","study",120],[3,"11:00","Entrega","work",60],
 [4,"09:30","Revisão","meetings",60],[4,"13:00","Gravura","study",120],
 [5,"10:30","Feira","personal",90],[6,"08:00","Trilha","personal",120]
 ] as const).map(([day,time,title,category,duration_minutes])=>({id:crypto.randomUUID(),title,category,version:1,exceptions_version:0,recurrence:null,exceptions:[],schedule:{date:somarDias(date,day),time,duration_minutes,time_zone:zone}}));
 await page.emulateMedia({reducedMotion:"reduce"});
 await page.clock.setFixedTime(new Date("2026-04-22T12:00:00Z"));
 await app.abrir("America/Sao_Paulo");
 const frames=mac?[[1280,848],[900,600]] as const:[[1440,900],[390,844]] as const;
 const size=async()=>page.setViewportSize({width:frames[0][0],height:frames[0][1]});
 const shot=async(name:string,compact=false)=>{
    if(process.env.CAPTURAS!=="1")return;
    for(const theme of ["claro","grafite"]) {
     await page.emulateMedia({colorScheme:theme==="claro"?"light":"dark",reducedMotion:"reduce"});
     await page.evaluate(async t=>{document.documentElement.dataset.mcTheme=t;await document.fonts.ready;},theme);
     for(const [width,height] of (compact?[frames[1]]:frames)){
       await page.setViewportSize({width,height});
       await page.evaluate(async()=>{window.scrollTo(0,0);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
       await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/MS-34",mac?"Mac":"Site",name+"-"+theme+"-"+width+".png"),animations:"disabled"});
       expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
     }
    }
    if(!compact)await size();
 };
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 const start=async()=>{
  if(mac)await page.getByRole("link",{name:"Agenda",exact:true}).click();
  else await page.goto("/agenda?semana="+date);
 };
 await start();
 await expect(page.getByText("Nenhum compromisso nesta semana.")).toBeVisible();
 if(!before)await shot("vazia");
 if(mac){
 await page.evaluate(list=>{
    const state=JSON.parse(sessionStorage.getItem("roteiro")??"{}");
    sessionStorage.setItem("roteiro",JSON.stringify({...state,eventos:list}));
 },events);
 }else{
 await page.route("**/api/v1/consultas/semanaDaAgenda*",async route=>{
    const response=await route.fetch();
    const body=await response.json();
    const projection=projetarSemana(events,diaCivil(body.data.starts_on),zone);
    body.data.occurrences=projection.occurrences.map(o=>({...o,has_description:false}));
    body.data.today="2026-04-22";
    await route.fulfill({response,json:body});
 });
 await page.route("**/api/v1/consultas/detalheDoEvento*",async route=>{
    const event=events.find(e=>e.title==="Planejamento")!;
    await route.fulfill({json:{data:{version:1,exceptions_version:0,definition:{title:event.title,category:event.category,schedule:event.schedule,recurrence:null,exceptions:[]}}}});
 });
 }
 await page.reload();
 const grid=page.getByRole("region",{name:"Grade semanal"});
 await expect(grid.getByRole("button",{name:/^Planejamento/})).toBeVisible();
 // Retoma a Agenda com a hora recebida na primeira consulta sintética.
 if(!mac) await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 if(!before) await expect(page.getByRole("complementary",{name:"Calendários"}).getByText("Planejamento",{exact:true})).toBeVisible();
 await shot(before?"antes":"semana");
 if(before)return;
 const side=page.getByRole("complementary",{name:"Calendários"});
 await expect(side).toBeVisible();
 await expect(side.getByText("Planejamento",{exact:true})).toBeVisible();
 await expect(side.getByText("Caminhada",{exact:true})).toHaveCount(0);
 await expect(side.getByRole("button",{name:/Google.*Conexões/})).toHaveCount(1);
 await expect(grid.getByText("Tiradentes")).toBeVisible();
 const holiday=side.getByRole("checkbox",{name:"Feriados nacionais"});
 await holiday.press("Space");await expect(grid.getByText("Tiradentes")).toHaveCount(0);await holiday.press("Space");
 await grid.getByRole("button",{name:/^Planejamento/}).click();
 const dialog=page.getByRole("dialog",{name:"Editar evento"});
 await expect(dialog.getByLabel("Título",{exact:true})).toHaveValue("Planejamento");
 await shot("detalhe");
 await dialog.getByRole("button",{name:"Cancelar"}).click();
 await button("Dia").press("Enter");
 const day=page.getByRole("region",{name:"Grade diária"});
 await expect(day.getByRole("button",{name:/^Planejamento/})).toBeVisible();
 await expect(day.getByRole("button",{name:/^Ateliê/})).toHaveCount(0);
 await shot("dia");
 await button("Mês").press("Enter");
 await expect(page.getByRole("region",{name:"Calendário mensal"})).toBeVisible();
 const month=page.getByRole("region",{name:"Calendário mensal"});
 await expect(month.getByText(/Selecione uma data para ver/)).toBeVisible();
 await expect(month.getByRole("button",{name:/15 de abril/})).toHaveAccessibleName(/Abrir a semana para ver compromissos/);
 await expect(month.getByRole("button",{name:/15 de abril/})).not.toHaveAccessibleName(/0 compromissos|sem compromissos/i);
 await expect(month.getByRole("button",{name:/22 de abril/})).toHaveAccessibleName(/4 compromissos/);
 const mini=side.getByRole("region",{name:"Minicalendário"});
 await expect(mini).toBeVisible();
 await expect(mini.locator("[data-semana]")).toHaveCount(7);
 await expect(month.getByRole("button",{name:/22 de abril/})).toContainText("Planejamento");
 await expect(month.getByRole("button",{name:/22 de abril/})).toContainText("09:30");
 await expect(month.getByRole("button",{name:/15 de abril/})).not.toContainText("Planejamento");
 await shot("mes");
 if(!mac) {
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>window.scrollTo(0,0));
    await button("Abrir dia").click({trial:true});
    expect(await button("Abrir dia").evaluate(btn=>{
      const r=btn.getBoundingClientRect();
      return [r.left+2,r.right-2,r.x+r.width/2].every(x=>btn.contains(document.elementFromPoint(x,r.y+r.height/2)));
    })).toBe(true);
    await size();
 }
 await button("Abrir dia").press("Enter");
 await expect(day.getByRole("button",{name:/^Planejamento/})).toBeVisible();
 await button("Mês").press("Enter");
 for(const width of [320,390,660,768,900,1024,1160,1280,1440,1920]){
   await page.setViewportSize({width,height:900});
   expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
   if(width>=1160) await expect(mini).toBeVisible();
   else await expect(mini).toBeHidden();
 }
 await size();

 await button("Próximo mês").click();
 await expect(page.getByRole("heading",{name:"Maio de 2026",exact:true}).first()).toBeVisible();
 await expect(side.getByRole("button",{name:"Voltar a hoje"})).toBeVisible();
 await expect(side.getByText("Planejamento",{exact:true})).toHaveCount(0);
 await expect(side.getByText("Sem outros compromissos hoje.")).toHaveCount(0);
 for (const m of ["Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"]){
    await button("Próximo mês").click();
    await expect(page.getByRole("heading",{name:m+" de 2026",exact:true})).toBeVisible();
 }
 const ultimo=month.getByRole("button",{name:/31 de dezembro/});
 await expect(ultimo).toHaveAccessibleName(/Abrir a semana/);
 await ultimo.click();
 await expect(ultimo).toHaveAttribute("aria-pressed","true");
 await expect(page.getByText("Compromissos de 28 de dezembro a 3 de janeiro")).toBeVisible();
 await ultimo.press("ArrowRight");
 await expect(page.getByRole("heading",{name:"Janeiro de 2027",exact:true})).toBeVisible();
 const primeiro=month.getByRole("button",{name:/, 1 de janeiro,/});
 await expect(primeiro).toBeFocused();
 await expect(primeiro).toHaveAttribute("aria-pressed","true");
 await expect(primeiro).toHaveAccessibleName(/Confraternização Universal/);
 await expect(month.locator("[data-semana]")).toHaveCount(7);
 await expect(month.getByRole("button",{name:/, 4 de janeiro,/})).toHaveAccessibleName(/Abrir a semana/);
 await expect(mini).toBeVisible();
 await expect(mini.getByRole("button",{name:/, 1 de janeiro,/})).toHaveAttribute("aria-pressed","true");
 await expect(page.getByText("Nenhum compromisso neste dia.",{exact:true})).toHaveCount(0);
 await shot("virada");
 await primeiro.press("ArrowDown");
 await expect(month.getByRole("button",{name:/, 8 de janeiro,/})).toBeFocused();
 await expect(page.getByText("Compromissos de 4 a 10 de janeiro")).toBeVisible();
 await button("Voltar a hoje").press("Enter");
 await expect(day).toBeVisible();
 await expect(page.getByRole("heading",{name:"Abril de 2026",exact:true}).first()).toBeVisible();
 await button("Semana").click();
 for(const width of [1024,768,390,320]){
   await page.setViewportSize({width,height:850});
   await expect(side).toBeHidden();
   await button("Calendários").click();await expect(side).toBeVisible();
   if(width===frames[1][0] || (mac && width===768))await shot("coluna",true);
   const selected=side.getByRole("button",{name:/^Sexta-feira/});
   await selected.press("Enter");await expect(selected).toHaveAttribute("aria-pressed","true");
   expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);
   await button("Calendários").click();
 }
 await button("Novo evento").click();
 await expect(page.getByRole("dialog",{name:"Novo evento"}).getByLabel("Data",{exact:true})).toHaveValue("2026-04-24");
});
