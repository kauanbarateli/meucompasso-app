// capturas: mc30-01ms34visualestb --project=next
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
import { COMANDOS } from "./envios.ts";
import type { Page } from "@playwright/test";
const PESSOAL = "00000000-0000-4000-8000-00000000a001";
const TRABALHO = "00000000-0000-4000-8000-00000000a002";

interface Filtro {
  own_visible: boolean;
  hidden_connections: string[];
}

function compromisso(dia: string, conexao: string, conta: string, titulo: string, hora: number) {
  const id = `00000000-0000-4000-8000-0000000000${hora}`;
  const inicio = `${String(hora).padStart(2, "0")}:00`;
  return {
    event_id: id,
    original_date: dia,
    title: titulo,
    category: "meetings",
    external: {
      original: null,
      category_key: `chave-${hora}`,
      category_override: null,
      response: "aceito",
      sources: [
        {
          connection_id: conexao,
          connection_label: conta,
          event_id: id,
          calendar_id: "00000000-0000-4000-8000-00000000ca01",
          occurrence_key: JSON.stringify([`evento-${hora}`, "unico"]),
          title: titulo,
          location: "Sala sintética",
          meeting_url: null,
          self_response: "accepted",
          attendees_incomplete: true,
          attendees: [
            { name: "Pessoa Sintética", email: "pessoa@exemplo.invalid", response: "tentative" },
          ],
        },
      ],
    },
    // São Paulo está três horas atrás.
    starts_at: `${dia}T${String(hora + 3).padStart(2, "0")}:00:00.000Z`,
    ends_at: `${dia}T${String(hora + 4).padStart(2, "0")}:00:00.000Z`,
    schedule: { date: dia, time_zone: "America/Sao_Paulo", time: inicio, duration_minutes: 60 },
  };
}

/** Semana com duas contas; o filtro enviado passa a valer nas leituras seguintes. */
async function comDuasContas(page: Page, edicao = false) {
  const guardado: {
    filtro: Filtro;
    versao: number;
    enviados: unknown[];
    leituraRetida?: { entrou: () => void; liberar: Promise<void>; concluiu: () => void };
    envioRetido?: { entrou: () => void; liberar: Promise<void> };
    recusarProximo?: boolean;
  } = {
    filtro: { own_visible: true, hidden_connections: [] },
    versao: 1,
    enviados: [],
  };
  await page.route("**/api/v1/consultas/semanaDaAgenda*", async (rota) => {
    const resposta = await rota.fetch();
    const corpo = await resposta.json();
    const dia: string = corpo.data.starts_on;
    corpo.data.google = {
      version: guardado.versao,
      filter: guardado.filtro,
      retention_start: "2000-01-01T00:00:00.000Z",
      accounts: [
        [PESSOAL, "Conta pessoal"],
        [TRABALHO, "Conta de trabalho"],
      ].map(([id, label]) => ({
        id,
        label,
        status: "active",
        reason: null,
        updated_at: `${dia}T11:00:00.000Z`,
        delayed_since: null,
      })),
    };
    corpo.data.occurrences = [
      compromisso(dia, PESSOAL, "Conta pessoal", "Consulta sintética", 10),
      compromisso(dia, TRABALHO, "Conta de trabalho", "Revisão sintética", 14),
    ].filter((item) =>
      item.external.sources.every(
        (fonte) => !guardado.filtro.hidden_connections.includes(fonte.connection_id),
      ),
    );
    if (edicao) {
      corpo.data.google_write_available = true;
      for (const item of corpo.data.occurrences) {
        for (const fonte of item.external.sources)
          Object.assign(fonte, {
            calendar_is_owner: true,
            organizer_self: true,
            guests_can_modify: true,
            write_granted: true,
            recurring: false,
          });
      }
    }
    if (guardado.leituraRetida && guardado.versao === 2) {
      const leitura = guardado.leituraRetida;
      delete guardado.leituraRetida;
      leitura.entrou();
      await leitura.liberar;
      await rota.fulfill({ response: resposta, json: corpo });
      leitura.concluiu();
      return;
    }
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route(COMANDOS, async (rota) => {
    const pedido = rota.request().postDataJSON();
    if (pedido.command !== "alterarPreferenciaGoogle") return rota.fallback();
    guardado.enviados.push(pedido.changes);
    if (guardado.envioRetido && guardado.versao === 2) {
      const envio = guardado.envioRetido;
      delete guardado.envioRetido;
      envio.entrou();
      await envio.liberar;
    }
    if (guardado.recusarProximo) {
      guardado.recusarProximo = false;
      await rota.fulfill({
        json: {
          receipt: {
            operation_id: pedido.operation_id,
            entity_id: pedido.entity_id,
            result: "rejected",
            code: "invalido",
            message: "Recusado.",
            version: guardado.versao,
          },
        },
      });
      return;
    }
    if (pedido.changes.filter) guardado.filtro = pedido.changes.filter.next;
    guardado.versao += 1;
    await rota.fulfill({
      json: {
        receipt: {
          operation_id: pedido.operation_id,
          entity_id: pedido.entity_id,
          result: "applied",
          version: guardado.versao,
        },
      },
    });
  });
  return guardado;
}

test("Agenda com duas contas, filtro, falhas e retorno",async({app,page,casca},info)=>{
 test.setTimeout(125000);
 const mac=info.project.name.startsWith('mac-');
 await page.emulateMedia({reducedMotion:'reduce'});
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

 const address="**/api/v1/consultas/semanaDaAgenda*";
 if(mac){
   await page.evaluate(()=>{window.memoria.derrubarConsultas=true});
   await page.getByRole("link",{name:"Agenda",exact:true}).click();
   await expect(button("Tentar novamente")).toBeVisible();
   await shot("sem-rede");
   await page.evaluate(()=>{window.memoria.derrubarConsultas=false});
   await button("Tentar novamente").click();
   await expect(page.getByRole("region",{name:"Grade semanal"})).toBeVisible();
   return;
 }
 await comDuasContas(page);
 let done!:()=>void;
 const hold=new Promise<void>(resolve=>{done=resolve});
 await page.route(address,async route=>{await hold;await route.fallback();},{times:1});
 try{
  await page.goto('/agenda?semana=2026-04-20',{waitUntil:"domcontentloaded"});
  await expect(page.getByText("Carregando a semana…",{exact:true})).toBeVisible();
  await shot("carregando");
 }finally{done();}
 await size();
 const contas=page.getByRole("group",{name:"Contas exibidas"});
 const trabalho=contas.getByRole("checkbox",{name:"Conta de trabalho"});
 const pessoal=contas.getByRole("checkbox",{name:"Conta pessoal"});
 await expect(trabalho).toBeChecked();await expect(pessoal).toBeChecked();
 await shot("contas");
 await button("Mês").click();
 const month=page.getByRole("region",{name:"Calendário mensal"});
 await expect(month).toContainText("Revisão sintética");
 await expect(month).toContainText("Consulta sintética");
 await shot("mes-contas");
 await trabalho.press("Space");
 await expect(month).not.toContainText("Revisão sintética");
 await expect(month).toContainText("Consulta sintética");
 await shot("mes-filtro");
 await button("Semana").click();
 await expect(page.getByRole('button',{name:/Revisão sintética.*Conta de trabalho/})).toHaveCount(0);
 await expect(page.getByRole('button',{name:/Consulta sintética.*Conta pessoal/})).toBeVisible();
 await button("Calendários").click();
 await expect(contas.getByRole("button",{name:"Atualizar agora"})).toHaveCount(2);
 await shot("filtro");
 await page.unrouteAll({behavior:"wait"});
 for(const status of [403,500,0]){
    await page.route(address,async route=>{if(!status)return route.abort();await route.fulfill({status,json:{error:{code:status===403?"sem_permissao":"invalido",message:"Falha sintética."}}});});
    await page.reload();
    if(status===403)await expect(page.getByRole("heading",{name:"Sem acesso à Agenda"})).toBeVisible();
    else await expect(button("Tentar novamente")).toBeVisible();
    await expect(page.getByRole("region",{name:"Grade semanal"})).toHaveCount(0);
    await shot(status===403?"sem-acesso":status===500?"erro":"sem-rede");
    await page.unroute(address);
 }
 await button("Tentar novamente").click();
 await expect(page.getByRole("region",{name:"Grade semanal"})).toBeVisible();
 const google=page.getByRole("button",{name:/Google.*Conexões/});
 await google.press("Enter");
 await expect.poll(()=>new URL(page.url()).pathname).toBe("/ajustes/conexoes");
});
