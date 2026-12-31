import { expect, test } from "@playwright/test";

test("a casca abre a gestão e lembra o perfil escolhido", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await janela.getByRole("button", { name: "Fechar" }).click();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Escolher perfil: Trabalho" })).toBeVisible();
});

for(const copy of [false,true]) {
test(`o recibo entre criar e editar na simulação com cópia de perfis ${copy}`, async ({page}, info) => {
  await page.goto("/?consumo=sim&acesso=conectado&armazem=persistente");
  await page.getByRole("button", { name: "Personalizar painel" }).click();
  const janela = page.getByRole("dialog", { name: "Personalizar painel" });
  await page.evaluate((copy)=>{
    const area=window as any;
    area.changes=[];
    const link=area.webkit.messageHandlers.ponte;
    const deliver=link.postMessage;
    link.postMessage=async (msg:any)=>{
      const read=()=>JSON.parse(sessionStorage.getItem("roteiro")??"{}").perfisDoPainel;
      const initial=read();
      const op=msg.operation;
      const result=await deliver(msg);
      if (op?.command==="mudarPainel") area.changes.push({before:initial?.version, version:op.observed_version, chain:!!op.after, same:initial?.state===op.changes.state.seen, receipt:result.receipt?.result, after:read()?.version});
      if (copy && msg.action==="motorReceber" && result.ok && read()?.state) result.data.changes.push({operation:"upsert",entity_id:"01990000-0000-7000-8000-000000000002",type:"perfis_painel",version:read().version,fields:{state:read().state}});
      return result;
    };
    area.ponteSimulada.segurarProximoEnvio();
  },copy);
  await janela.getByRole("button", { name: "Novo perfil" }).click();
  await janela.getByRole("button", { name: "Trabalho", exact: true }).click();
  await expect(janela.getByLabel("Nome do perfil")).toHaveValue("Trabalho");
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.temEnvioSegurado())).toBe(true);
  await janela.getByRole("button", { name: "Descer Tarefas de hoje" }).click();
  await page.evaluate(() => window.ponteSimulada.entregarEnvio());
  await expect.poll(() => page.evaluate(() => window.ponteSimulada.tamanhoDaFila())).toBe(0);
  const versao = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("roteiro") ?? "{}").perfisDoPainel.version,
    );
  await expect.poll(versao).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new Event("perfis-do-painel-atualizados")));
  await janela.getByLabel("Nome do perfil").fill("Trabalho da manhã");
  await janela.getByRole("button", { name: "Salvar", exact: true }).click();
  if (process.env.CAPTURAS && (await janela.getByRole("alert").isVisible())) {
    await page.screenshot({
      path: `../../test-results/fidelidade/MS-65/${info.project.name}-conflito.png`,
    });
  }
  await expect(janela.getByRole("alert")).toHaveCount(0);
  await expect(janela).toHaveCount(0);
  await expect.poll(versao).toBe(3);
  for (const [antes, depois, version] of [
    ["Trabalho da manhã", "Visão geral", 4],
    ["Visão geral", "Trabalho da manhã", 5],
  ] as const) {
    await expect.poll(() => page.evaluate(() => window.ponteSimulada.tamanhoDaFila())).toBe(0);
    await page.getByRole("button", { name: `Escolher perfil: ${antes}` }).click();
    const lista = page.getByRole("dialog", { name: "Perfis do painel" });
    await lista.getByRole("button", { name: depois }).click();
    await expect(lista).toHaveCount(0);
    try { await expect.poll(versao).toBe(version); } finally {
       console.log("MEDIDAS "+JSON.stringify({copy,version,trace:await page.evaluate(()=>(window as any).changes)}));
    }
  }
  await expect(
    page.getByRole("button", { name: "Escolher perfil: Trabalho da manhã" }),
  ).toBeVisible();
});

}
