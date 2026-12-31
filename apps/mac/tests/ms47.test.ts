// @vitest-environment node
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { abrir, pausa } from "./janela.ts";
const pasta=process.env.MC02_07_COMPOSTAS!;
const diag=(...dados:unknown[])=>appendFileSync(join(pasta,"dados.txt"), JSON.stringify(dados)+"\n");
it("janela nativa",async()=>{
  mkdirSync(pasta,{recursive:true});
  const app=await abrir(process.env.MC02_07_ENSAIO!);
  const janela=(comando:string,valor="")=>app.ordem<any>({acao:"janelaDeEnsaio",comando,valor});
  async function foto(nome:string) {
    await pausa(420);
    const estado=await janela("estado");
    const {imagem, ...cena}=await janela("capturarJuntas");
    diag(nome,estado,cena);
    if(!imagem) throw Error("Sem captura: "+JSON.stringify(cena));
    expect(cena.numeros).toEqual([estado.numero,expect.any(Number)]);
    writeFileSync(join(pasta,nome+".png"),Buffer.from(imagem,"base64"));
  }
  const fundos={branco:"FFFFFF",preto:"000000",cor:"C05D35"};
  const tema=async(t:string, opaca=false)=>{
    await app.js('document.documentElement.dataset.mcTheme="'+t+'"; document.documentElement.toggleAttribute("data-mc-sem-transparencia",'+opaca+');');

    await expect.poll(async()=>(await janela("estado")).tema).toBe(t);
    await expect.poll(async()=>(await janela("estado")).opaca).toBe(opaca);
  };
  try {
    diag(await janela("preparar"));
    await janela("ativar");
    await janela("acesso","normal");
    await app.ate("document.readyState==='complete' && location.protocol==='pacote:'");
    await pausa(1300);
    diag(await janela("estado"),(await app.texto()).slice(0,150),await app.js('return [window.err41,document.documentElement.outerHTML.slice(0,430),matchMedia("(prefers-reduced-transparency: reduce)").matches,matchMedia("(prefers-contrast: more)").matches]'));
    await janela("fundo",fundos.cor);
    await foto("inicial");
    let ready=await app.js("return !!document.querySelector('.navegador')");
    if(!ready){await pausa(2500);ready=await app.js("return !!document.querySelector('.navegador')");}
    for(const tela of (ready?["painel","entrada"]:["entrada"])) {
      if(!ready){diag("somente moldura",await app.js("return window.err41"))} else if(tela==="entrada") {
        await app.js("window.store41.setItem('acesso-simulado',JSON.stringify({status:'trancado'}));window.montar41()");
        await pausa(1000);
        await app.ate("document.querySelector('.moldura-principal')");
      } else {
        await app.ate("document.querySelector('.navegador')");
        await app.js("document.querySelector('.navegador-abrir')?.click()");
      }
      await pausa(740);
      diag(tela,(await app.texto()).slice(0,300));
      for(const t of ["claro","grafite"]){
        await tema(t);
        for(const ativa of ["ativa","inativa"]) {
          await janela(ativa==="ativa"?"ativar":"inativa");
          await expect.poll(async()=>(await janela("estado")).chave).toBe(ativa==="ativa");
          await pausa(550);
          for(const [nome,rgb] of Object.entries(fundos)) {
            const marca=tela+"-"+t+"-"+ativa+"-"+nome;
            await janela("fundo",rgb);
            await foto(marca);
            if(true){
              await janela("titulo","oculto");
              await foto("ref-"+marca);
              await janela("titulo","visivel");
            }
          }
          await janela("fundo",fundos.preto);
          await janela("texto","acho");
          await foto("letras-"+tela+"-"+t+"-"+ativa);
          await janela("texto","sair");
        }
        await janela("ativar"); await tema(t,true);
        for(const [nome,rgb] of Object.entries(fundos).slice(0,2)) {
          await janela("fundo",rgb); await foto("solido-"+tela+"-"+t+"-"+nome);
        }
      }
      if(tela==="painel") {
        await janela("ativar");
        await app.js("document.querySelector('.navegador-fechar')?.click();document.querySelectorAll('[aria-label=\"Adicionar tarefa\"]')[0]?.click()");
        await pausa(650);
        diag("modal",await app.js('return [document.querySelectorAll("dialog[open], [role=dialog]").length,document.querySelector(".navegador")?.dataset.completo]'));
        for(const t of ["claro","grafite"]){
          await tema(t);
          await janela("fundo",fundos.cor);
          await foto("formulario-"+t);
        }
      }
    }
    await janela("ativar");
    await app.js(`
      const all = [
        ["texto-principal","superficie-janela"],
        ["texto-apoio","superficie-janela"],
        ["texto-menu","superficie-menu"],
        ["texto-apoio","superficie-painel"],
        ["acao-horizonte","superficie-selecao"],
        ["acao-horizonte","superficie-painel"],
        ["texto-sobre-acao","acao-horizonte"],
        ["texto-principal","superficie-campo"],
        ["texto-apoio","superficie-campo"],
        ["texto-apoio","superficie-menu"],
        ["texto-principal","superficie-painel"],
        ["texto-discreto","superficie-painel"]
      ];
      const sheet = document.createElement("div");
      sheet.id = "amostras";
      Object.assign(sheet.style,{position:'fixed',display:'grid',gridTemplateColumns:'repeat(2,40px)',top:'60px',left:'10px',zIndex:2147483647});
      for(const token of all.flat()){
        const sw = document.createElement('div');
        Object.assign(sw.style,{width:'40px',height:'40px',backgroundColor:'var(--mc-'+token+')'});
        sheet.appendChild(sw);
      }
      document.body.appendChild(sheet);
      return Array.from(sheet.children,e=>getComputedStyle(e).backgroundColor);
    `).then((data)=>diag('swatches',data));
    for(const t of ["claro","grafite"]){
      await tema(t);
      for(const [nome,rgb] of Object.entries(fundos)){
        await janela("fundo",rgb);
        await foto("tintas-"+t+"-"+nome);
      }
      await tema(t,true);
      await foto("tintas-"+t+"-solido");
    }
    await app.js('document.getElementById("amostras").remove()');
    await janela("ativar");
    await tema("claro");
    await janela("fundo",fundos.branco);
    for(const modo of ["original","fundo","pagina","transparente","vidros"]){
      if(modo==="transparente")await app.js("document.head.insertAdjacentHTML('beforeend','<style>* {background:transparent !important}</style>')");
      diag(modo,await janela("medir",modo));
      for (const [nome,rgb] of Object.entries(fundos).slice(0,2)){
        await janela("fundo",rgb);await foto("controle-"+modo+"-"+nome);
      }
      await janela("texto","acho");await foto("controle-"+modo+"-texto");await janela("texto","sair");
    }
    if(!ready) throw Error("Faltou simulador: "+JSON.stringify(await app.js('return window.err41')));
  } catch(error) {diag(String(error),app.escrito().split("\n").filter(l=>!l.startsWith("ensaio: ")).slice(-4).join("\n").slice(-600)); throw error;}
  finally {await app.fechar();}
},340000);
