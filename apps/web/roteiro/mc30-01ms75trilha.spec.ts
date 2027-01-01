// capturas: mc30-01ms75trilha --project=memoria
import {test,expect} from "./casca.ts"
test("Alvos do roteiro durante a saída e na tela de destino",async({page,app},info)=>{
 const result:unknown[]=[]
 try{
  await page.emulateMedia({reducedMotion:"no-preference"})
  await app.abrir()
  const title="Tarefa de prova"
  await app.tarefaDeOntem(title)
  await page.reload()
  const row=page.getByRole('button',{name:title,exact:true})
  const box=page.getByRole('checkbox',{name:'Concluir '+title})
  const add=page.getByRole('button',{name:'Adicionar tarefa'})
  const task=page.getByRole('heading',{name:'Tarefas',level:1})
  await expect(row).toBeVisible()
  const measure=async()=>{
    const values={page:new URL(page.url()).pathname,phase:await page.locator('html').getAttribute('data-mc-troca'),inert:await page.locator("#conteudo").evaluate(e=>(e as HTMLElement).inert),title:await task.count(),rows:await row.count(),boxes:await box.count(),add:await add.count(),progress:await page.getByRole('progressbar',{name:'0 de 1 concluída'}).count(),command:await row.locator('xpath=ancestor::li[1]').locator('[data-comando="tarefas.concluir"]').count()}
    await row.focus()
    const lineFocus=await row.evaluate(e=>document.activeElement===e)
    await box.focus()
    const boxFocus=await box.evaluate(e=>document.activeElement===e)
    result.push({...values,lineFocus,boxFocus})
  }
  await page.evaluate(()=>document.addEventListener('click',()=>{
   for(const a of document.getElementById('conteudo')!.getAnimations())if(a instanceof CSSAnimation && a.animationName==='sair-pagina')a.pause()
  },{once:true}))
  await page.locator('nav a[href="/tarefas"]').first().click()
  await expect(page.locator('html')).toHaveAttribute('data-mc-troca','saida')
  await measure()
  await page.evaluate(()=>document.getElementById('conteudo')!.getAnimations().forEach(a=>a.finish()))
  await expect(task).toBeVisible()
  await expect(row).toBeVisible()
  await measure()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button',{name:'Desfazer',exact:true})).toBeVisible()
 }finally{await info.attach('diagnosticos-das-capturas.txt',{body:JSON.stringify(result),contentType:'text/plain'})}
})
