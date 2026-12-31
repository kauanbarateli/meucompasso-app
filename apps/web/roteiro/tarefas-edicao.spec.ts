// capturas: mc30-01ms48site --project=next
import { resolve } from "node:path";

import { test, expect } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, use, info) => {
    if (info.project.name !== "next" || process.env.CAPTURAS !== "1") return use(baseURL);
    const server = await subirComCofre("start", crypto.randomUUID());
    const previous = process.env.APP_ORIGEM
    try {
      process.env.APP_ORIGEM=server.origem;
      await use(server.origem);
    } finally {
      if(previous) process.env.APP_ORIGEM=previous
      else delete process.env.APP_ORIGEM
      await server.parar();
    }
  },
});

test("Foco ao desfazer no teclado", async ({page,app},info)=>{
  await page.emulateMedia({reducedMotion:"reduce"})
  await app.abrir()
  const name="Separar as referências"
  await app.tarefaDeOntem(name)
  await page.locator('nav a[href="/tarefas"]').first().click()
  const row=page.getByRole("button",{name,exact:true})
  const undo=page.getByRole("button",{name:"Desfazer",exact:true})
  const take=async(action:string)=>{
    await expect(row).toBeFocused()
    await page.evaluate(()=>document.fonts.ready)
    for(const theme of ["claro","grafite"]){
      await page.emulateMedia({colorScheme:theme==="grafite"?"dark":"light",reducedMotion:"reduce"})
      await page.evaluate(t=>document.documentElement.dataset.mcTheme=t,theme)
      await expect(row).toBeFocused()
      const path=resolve(process.cwd(),"../../test-results/fidelidade/MS48",info.project.name,action+"-"+theme+".png")
      await page.screenshot({path,animations:"disabled"})
    }
  }
  await page.getByRole("checkbox",{name:"Concluir "+name}).press("Space")
  await take("concluir")
  await undo.press("Enter")
  await expect(undo).toBeHidden()
  await take("volta-da-conclusao")
  await page.keyboard.press("Enter")
  const detail=page.getByRole("dialog",{name:"Detalhes da tarefa"})
  await detail.getByRole("button",{name:"Excluir tarefa",exact:true}).click()
  await detail.getByRole("button",{name:"Confirmar exclusão"}).click()
  await expect(detail).toBeHidden()
  await expect(row).toHaveCount(0)
  await undo.press("Enter")
  await take("volta-da-exclusao")
})


