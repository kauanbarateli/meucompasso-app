import {resolve} from "node:path";
import {test,expect} from "@playwright/test";

for (const caso of ["sessao","rajadas"] as const) {
  test("O Mac só lê a cópia ao reconferir o aceite · "+caso,async({page},info)=>{
    await page.setViewportSize({width:1024,height:768});
    await page.emulateMedia({colorScheme:"dark"});
    await page.goto("/tarefas?acesso=conectado&consumo=sim&aceite=pendente");
    const titulo=page.getByRole("heading",{name:"Há um texto novo para aceitar"});
    await expect(titulo).toBeVisible();
    const porta=await page.evaluateHandle((caso)=>{
      const p=(window as any).webkit.messageHandlers.ponte;
      const original=p.postMessage;
      const dados={contagem:0, abertas:0, pico:0, respostas:[] as string[], despertares:0};
      const trancas=[Promise.withResolvers<void>(),Promise.withResolvers<void>()];
      if(caso==="sessao")window.ponteSimulada.aceitar();
      p.postMessage=async (msg:any)=>{
        if(msg.type!=="consultar"||msg.name!=="tarefasDeHoje")return original(msg);
        const n=dados.contagem++;
        dados.pico=Math.max(dados.pico,++dados.abertas);
        const resposta=await original(msg);
        dados.respostas.push(resposta.ok?"confirmado":resposta.error.code);
        if (n===0|| (n===1 && caso==="rajadas"))await trancas[n].promise;
        dados.abertas--;
        return resposta;
      };
      return {dados,soltar:(n:number)=>trancas[n].resolve(),voltar:()=>{
        for(let k=0;k<12;k++){
          dados.despertares++;
          [...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Já aceitei")!.click();
        }
      }};
    },caso);
    const medida=()=>porta.evaluate(c=>c.dados);
    const foto=async(etapa:string)=>{if (info.repeatEachIndex===0) await page.screenshot({path:resolve(process.cwd(),"../../test-results/fidelidade/"+info.project.name+"-"+caso+"-"+etapa+".png"),animations:"disabled",scale:"css"})};
    const coberta=page.locator(".casca-conteudo[data-coberta]");
    await page.getByRole("button",{name:"Já aceitei"}).click();
    await expect.poll(async()=>(await medida()).respostas).toEqual([caso==="sessao"?"confirmado":"aceite_pendente"]);
    await porta.evaluate((c,caso)=>{
      if(caso==="sessao")window.ponteSimulada.semSessao=true;
      c.voltar();
    },caso);
    await foto("espera");
    await expect(coberta).toHaveCount(1);
    expect((await medida()).contagem).toBe(1);
    await porta.evaluate(c=>c.soltar(0));
    if(caso==="sessao"){
      await expect(page.getByText("A sessão acabou. Entre de novo para continuar.")).toBeVisible();
      expect((await medida()).respostas).toEqual(["confirmado","sem_sessao"]);
    }else{
      await expect.poll(async()=>(await medida()).respostas).toEqual(["aceite_pendente","aceite_pendente"]);
      await porta.evaluate(c=>{
        window.ponteSimulada.semInternet=true;
        c.voltar();
      });
      await expect(coberta).toHaveCount(1);
      await foto("segunda");
      expect((await medida()).contagem).toBe(2);
      await porta.evaluate(c=>c.soltar(1));
      await expect(page.getByText("É preciso internet para conferir o aceite.")).toBeVisible();
      expect((await medida()).respostas).toEqual(["aceite_pendente","aceite_pendente","sem_internet"]);
    }
    await expect(coberta).toHaveCount(1);
    await foto("fim");
    const dados=await medida();
    const envios=await page.evaluate(()=>window.ponteSimulada.pedidos.filter(p=>p==="enviar").length);
    console.log("MEDIDAS "+JSON.stringify({projeto:info.project.name,n:caso,indice:info.repeatEachIndex,coberta:await coberta.count(),envios,...dados}));
    expect(dados.pico).toBe(1);
    expect(dados.abertas).toBe(0);
    expect(envios).toBe(0);
  });
}

test("sem conferir ao voltar, o menu lê a cópia das tarefas para o contador · reconferir o aceite",async ({page},info)=>{
  await page.goto("/tarefas?acesso=conectado&aceite=pendente");
  const aviso=page.getByRole("heading",{name:"Há um texto novo para aceitar"});
  await expect(aviso).toBeVisible();
  const leituras=()=>page.evaluate(()=>window.ponteSimulada.consultas.filter(n=>n==="tarefasDeHoje").length);
  await expect.poll(leituras).toBeGreaterThan(0);
  const antes=await leituras();
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect.poll(leituras).toBe(antes+1);
  await expect(aviso).toBeVisible();
  expect(await page.evaluate(()=>window.ponteSimulada.pedidos)).not.toContain("enviar");
  console.log("MEDIDAS "+JSON.stringify({projeto:info.project.name,n:"menu",indice:info.repeatEachIndex,leituras:(await leituras())-antes,coberta:1,envios:0}));
});
