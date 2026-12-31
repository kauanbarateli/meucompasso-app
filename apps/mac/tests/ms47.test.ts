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
    await app.ate("document.querySelector('.navegador')");
    await app.js("document.querySelector('.navegador-abrir')?.click()");
    await pausa(620);
    const verificar=async(m:string,t:string)=>{
      await janela("acesso",m);
      const opaca=m!=="normal";
      await expect.poll(async()=>(await janela("estado")).opaca).toBe(opaca);
      await expect.poll(()=>app.js("return document.documentElement.getAttribute('data-mc-vidro')")).toBe(opaca?"solido":"");
      const valores=await app.js("return [getComputedStyle(document.querySelector('.estrutura .menu')).backdropFilter,document.documentElement.hasAttribute('data-mc-sem-transparencia')]");
      diag("sistema",m,t,valores);
      expect(valores[1]).toBe(false);
      if(opaca)expect(valores[0]).toBe("none");
      for(const [nome,rgb] of Object.entries(fundos).slice(0,2)) {
        await janela("fundo",rgb); await foto("solido-"+m+"-"+t+"-"+nome);
      }
    };
    const real=(await janela("preparar"));
    for(const t of ["claro","grafite"]) {
      await app.js('document.documentElement.dataset.mcTheme="'+t+'"; document.documentElement.removeAttribute("data-mc-sem-transparencia");');
      await expect.poll(async()=>(await janela("estado")).tema).toBe(t);
      if(real.reduz || real.contraste) await verificar("sistema",t);
      await verificar("normal",t);
      await verificar("contraste",t);
      await verificar("reduzir",t);
      await verificar("normal",t+"-volta");
    }
    const auxiliar=await abrir(process.env.MC02_07_ENSAIO!);
    try {
      await auxiliar.ordem({acao:"janelaDeEnsaio",comando:"ativar",valor:""});
      await pausa(680);
      diag("janelas",await janela("estado"),await auxiliar.ordem({acao:"janelaDeEnsaio",comando:"estado",valor:""}));
      expect((await janela("estado")).ativa).toBe(false); expect((await janela("estado")).chave).toBe(false);
      for(const tela of ["painel","entrada"]) {
        if(tela==="entrada") {
          await app.js("window.store41.setItem('acesso-simulado',JSON.stringify({status:'trancado'}));window.montar41()");
          await pausa(1200);
        }
        for(const t of ["claro","grafite"]) {
          await tema(t);
          for(const [nome,rgb] of Object.entries(fundos)){
            await janela("fundo",rgb);
            const marca=tela+"-"+t+"-inativa-"+nome;
            await foto(marca); await janela("titulo","oculto");await foto("ref-"+marca);await janela("titulo","visivel");
          }
          await janela("fundo",fundos.preto);await janela("texto","acho");await foto("letras-"+tela+"-"+t+"-inativa");await janela("texto","sair");
        }
      }
    } finally {await auxiliar.fechar()}
    await janela("ativar");await pausa(500);
    diag("voltou",await janela("estado"));
    await foto("entrada-grafite-ativa-cor");
  } catch(error) {diag(String(error),app.escrito().split("\n").filter(l=>!l.startsWith("ensaio: ")).slice(-4).join("\n").slice(-600)); throw error;}
  finally {await app.fechar();}
},340000);
