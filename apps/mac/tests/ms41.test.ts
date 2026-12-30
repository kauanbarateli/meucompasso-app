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
    await pausa(460);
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
    await app.ate("document.readyState==='complete' && location.protocol==='pacote:'");
    await pausa(1300);
    diag(await janela("estado"),(await app.texto()).slice(0,150),await app.js('return document.documentElement.outerHTML.slice(0,400)'));
    await janela("fundo",fundos.cor);
    await foto("inicial");
    for(const tela of ["painel","entrada"]) {
      if(tela==="entrada") {
        await app.js("sessionStorage.setItem('acesso-simulado',JSON.stringify({status:'entrada'}));setTimeout(()=>location.reload(),50)");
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
          await pausa(550);
          for(const [nome,rgb] of Object.entries(fundos)) {
            const marca=tela+"-"+t+"-"+ativa+"-"+nome;
            await janela("fundo",rgb);
            await foto(marca);
            if(tela==="entrada"){
              await janela("titulo","oculto");
              await foto("ref-"+marca);
              await janela("titulo","visivel");
            }
          }
          await janela("texto","acho");
          await foto("letras-"+tela+"-"+t+"-"+ativa);
          await janela("texto","sair");
        }
        await janela("ativar"); await tema(t,true);
        for(const [nome,rgb] of Object.entries(fundos).slice(0,2)) {
          await janela("fundo",rgb); await foto("solido-"+tela+"-"+t+"-"+nome);
        }
      }
    }
    if(process.env.MS41PROBE==="sim"){
      await janela("amostras");
      for(const t of ["claro","grafite"]){
        await tema(t);
        for(const [nome,rgb] of Object.entries(fundos)){
          await janela("fundo",rgb); await foto("materiais-"+t+"-"+nome);
        }
      }
      await tema("claro");
      await janela("inativa"); await pausa(530);
      await janela("sem-tinta");
      for(const [nome,rgb] of Object.entries(fundos)){
          await janela("fundo",rgb); await foto("sem-tinta-"+nome);
      }
    }
  } catch(error) {diag(String(error),app.escrito().split("\n").filter(l=>!l.startsWith("ensaio: ")).slice(-4).join("\n").slice(-600)); throw error;}
  finally {await app.fechar();}
},190000);
