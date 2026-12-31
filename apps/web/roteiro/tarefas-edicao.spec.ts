import type { Page } from "@playwright/test";
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

async function abrirDetalhe(page: Page, titulo: string) {
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  return detalhe;
}

test("edita prazo e descrição, e restaura pelo mesmo endereço", async ({ page, app, casca }) => {
  const titulo = "Rever um rascunho";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  const endereco = new URL(page.url());
  expect(endereco.searchParams.get("tarefa")).toBeTruthy();
  expect(endereco.href).not.toContain(encodeURIComponent(titulo));
  if (casca === "next") {
    await page.reload();
    await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  }
  await detalhe.getByLabel("Descrição").fill("Descrição sintética");
  await detalhe.getByLabel("Hora").fill("08:30");
  await detalhe.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await expect(page.getByText(/às 08:30/)).toBeVisible();

  await page.getByRole("button", { name: titulo, exact: true }).click();
  await expect(detalhe.getByLabel("Descrição")).toHaveValue("Descrição sintética");
  await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
  await detalhe.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
  await expect(page.getByRole("button", { name: titulo, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Desfazer" }).click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  await expect(page).toHaveURL(endereco.href);
  await expect(detalhe.getByLabel("Descrição")).toHaveValue("Descrição sintética");

  await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
  await detalhe.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await page.getByLabel("Situação", { exact: true }).selectOption("deleted");
  await page.getByRole("button", { name: "Restaurar" }).click();
  await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
});

for (const mesmoCampo of [true, false]) {
  test(`duas abas mostram antes e agora: ${mesmoCampo ? "mesmo campo" : "campos diferentes"}`, async ({
    page,
    context,
    app,
    casca,
  }) => {
    test.skip(casca !== "next", "As abas compartilham o banco local na casca Next.");
    const titulo = "Revisão em duas abas";
    await app.abrir();
    await app.tarefaDeOntem(titulo);
    const primeira = await abrirDetalhe(page, titulo);
    const segundaAba = await context.newPage();
    await segundaAba.goto(page.url());
    const segunda = segundaAba.getByRole("dialog", { name: "Detalhes da tarefa" });
    const meuCampo = segunda.getByLabel(mesmoCampo ? "Título" : "Descrição", { exact: true });
    await expect(segunda.getByLabel("Título", { exact: true })).toHaveValue(titulo);
    await meuCampo.fill("Minha mudança");
    await primeira.getByLabel("Título", { exact: true }).fill("Mudança da outra aba");
    await primeira.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(primeira).toBeHidden();

    await segunda.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(segunda.getByText(`Antes: ${titulo}`, { exact: true })).toBeVisible();
    await expect(segunda.getByText("Agora: Mudança da outra aba", { exact: true })).toBeVisible();
    await expect(meuCampo).toHaveValue("Minha mudança");
    if (mesmoCampo) {
      await expect(segunda.getByRole("button", { name: "Confirmar e salvar" })).toBeDisabled();
      await segunda.getByRole("radio", { name: "Manter meu valor: Minha mudança" }).check();
    }
    await segunda.getByRole("button", { name: "Confirmar e salvar" }).click();
    await expect(segunda).toBeHidden();
    const tituloFinal = mesmoCampo ? "Minha mudança" : "Mudança da outra aba";
    await segundaAba.getByRole("button", { name: tituloFinal, exact: true }).click();
    await expect(segunda.getByLabel("Título", { exact: true })).toHaveValue(tituloFinal);
    if (!mesmoCampo) await expect(segunda.getByLabel("Descrição")).toHaveValue("Minha mudança");
    await segundaAba.close();
  });
}

test("excluir relê a tarefa da outra aba antes de permitir repetir", async ({
  page,
  context,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "As abas compartilham o banco local na casca Next.");
  const titulo = "Uma tarefa para manter";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  const outra = await context.newPage();
  await outra.goto(page.url());
  const atual = outra.getByRole("dialog", { name: "Detalhes da tarefa" });
  await atual.getByLabel("Título", { exact: true }).fill("Título mais recente");
  await atual.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(atual).toBeHidden();
  await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
  await detalhe.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
  await expect(detalhe.getByRole("alert")).toContainText("A tarefa mudou");
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue("Título mais recente");
  await detalhe.getByRole("button", { name: "Confirmar exclusão", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await expect(page.getByRole("button", { name: "Desfazer", exact: true })).toBeVisible();
  await outra.close();
});

test("Voltar protege o rascunho durante o envio e depois devolve o foco", async ({ page, app }) => {
  // A sonda observa a travessia antes que a janela possa retê-la no ouvinte antecipado.
  await page.addInitScript(() => {
    window.addEventListener(
      "popstate",
      () => {
        document.documentElement.dataset.voltaDaTarefa = "sim";
      },
      true,
    );
  });
  await app.abrir();
  const titulo = "Detalhe com envio em andamento";
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  const campo = detalhe.getByLabel("Título", { exact: true });
  await campo.fill("Rascunho conservado");
  const liberar = await app.segurarEnvio();
  const salvar = detalhe.getByRole("button", { name: "Salvar", exact: true });
  await salvar.click();
  await expect(salvar).toBeDisabled();
  await page.evaluate(() => history.back());
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.voltaDaTarefa))
    .toBe("sim");
  await expect(page).toHaveURL(/tarefa=/);
  await expect(campo).toHaveValue("Rascunho conservado");
  await liberar("sem_chegar");
  await expect(detalhe.getByRole("alert")).toBeVisible();
  await expect(campo).toHaveValue("Rascunho conservado");

  await page.evaluate(() => history.back());
  await expect(detalhe.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await detalhe.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await expect(page).not.toHaveURL(/tarefa=/);
  await expect(page.getByRole("button", { name: titulo, exact: true })).toBeFocused();
});

test("Esc, Voltar e Fechar conservam o rascunho até confirmar o descarte", async ({
  page,
  app,
}) => {
  await app.abrir();
  const titulo = "Título antes de editar";
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  const campo = detalhe.getByLabel("Título", { exact: true });
  const fechar = detalhe.getByRole("button", { name: "Fechar", exact: true });
  const confirmacao = detalhe.getByRole("heading", { name: "Descartar alterações?" });
  await campo.fill("Rascunho que pode ser conservado");
  for (const pedirSaida of [
    () => page.keyboard.press("Escape"),
    () => page.evaluate(() => history.back()),
    () => fechar.click(),
  ]) {
    await pedirSaida();
    await expect(confirmacao).toBeVisible();
    await detalhe.getByRole("button", { name: "Continuar editando" }).click();
    await expect(campo).toHaveValue("Rascunho que pode ser conservado");
  }
  await fechar.click();
  await detalhe.getByRole("button", { name: "Descartar", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await expect(page.getByRole("button", { name: titulo, exact: true })).toBeFocused();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  await expect(campo).toHaveValue(titulo);
  await fechar.click();
  await expect(detalhe).toBeHidden();
});

test("a confirmação de exclusão fica aberta na folha e devolve o foco", async ({ page, app }) => {
  await app.abrir();
  const titulo = "Tarefa para manter";
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  const excluir = detalhe.getByRole("button", { name: "Excluir tarefa", exact: true });
  await excluir.click();
  const manter = detalhe.getByRole("button", { name: "Manter tarefa" });
  await expect(manter).toBeFocused();
  await manter.click();
  await expect(excluir).toBeFocused();
  await expect(detalhe).toBeVisible();
});

test("exclusão sem recibo é confirmada e restaurada pelo filtro", async ({ page, app }) => {
  await app.abrir();
  const titulo = "Tarefa excluída sem recibo";
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
  const soltar = await app.segurarEnvio();
  await detalhe.getByRole("button", { name: "Confirmar exclusão" }).click();
  await soltar("sem_resposta");
  await expect(detalhe.getByRole("button", { name: "Confirmar alteração anterior" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detalhe).toBeHidden();
  const filtro = page.getByLabel("Situação", { exact: true });
  await filtro.selectOption("deleted");
  const restaurar = page.getByRole("button", { name: "Restaurar" });
  await expect(restaurar).toBeVisible();
  await page.getByRole("button", { name: "Confirmar alteração anterior" }).click();
  await expect(page.getByRole("button", { name: "Confirmar alteração anterior" })).toBeHidden();
  await restaurar.click();
  await expect(page.getByText("Nenhuma tarefa nesta lista.")).toBeVisible();
  await filtro.selectOption("");
  await expect(page.getByRole("button", { name: titulo, exact: true })).toBeVisible();
});

test("editar depois que concluir não chegou permite concluir novamente", async ({ page, app }) => {
  await app.abrir();
  const titulo = "Tarefa alterada durante a falha";
  await app.tarefaDeOntem(titulo);
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
  const soltar = await app.segurarEnvio();
  const concluir = page.getByRole("checkbox", { name: `Concluir ${titulo}` });
  await concluir.click();
  await soltar("sem_chegar");
  const confirmarEnvio = page.getByRole("button", { name: "Confirmar alteração anterior" });
  await expect(confirmarEnvio).toBeVisible();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await detalhe.getByLabel("Descrição").fill("Edição feita depois da falha");
  await detalhe.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await concluir.click();
  await expect(confirmarEnvio).toBeVisible();
  await confirmarEnvio.click();
  await expect(confirmarEnvio).toBeHidden();
  await expect(page.getByRole("checkbox", { name: `Reabrir ${titulo}` })).toBeChecked();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  await expect(detalhe.getByLabel("Descrição")).toHaveValue("Edição feita depois da falha");
});

test("concluir, mudar prazo e desfazer devolvem o foco pelo teclado", async ({ page, app }) => {
  await app.abrir();
  const titulo = "Tarefa que muda de grupo";
  await app.tarefaDeOntem(titulo);
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
  const linha = page.getByRole("button", { name: titulo, exact: true });
  await page.getByRole("checkbox", { name: `Concluir ${titulo}` }).focus();
  await page.keyboard.press("Space");
  await expect(linha).toBeFocused();
  await page.keyboard.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  await detalhe.getByLabel("Prazo").fill("2099-03-10");
  await detalhe.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await expect(linha).toBeFocused();
  await page.keyboard.press("Enter");
  await detalhe.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
  await detalhe.getByRole("button", { name: "Confirmar exclusão" }).click();
  await expect(detalhe).toBeHidden();
  await expect(page.getByRole("heading", { name: "Tarefas", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Desfazer" }).focus();
  await page.keyboard.press("Enter");
  await expect(linha).toBeFocused();
});

test("situação recusada relê a folha e permite agir na situação nova", async ({
  page,
  context,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "As abas compartilham o banco local na casca Next.");
  const titulo = "Situação mudada em outra aba";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  const detalhe = await abrirDetalhe(page, titulo);
  const outra = await context.newPage();
  await outra.goto(page.url());
  const atual = outra.getByRole("dialog", { name: "Detalhes da tarefa" });
  await atual.getByRole("button", { name: "Iniciar", exact: true }).click();
  await expect(atual.getByText("Em andamento", { exact: true })).toBeVisible();
  await detalhe.getByRole("button", { name: "Concluir", exact: true }).click();
  await expect(detalhe.getByRole("alert")).toBeVisible();
  await expect(detalhe.getByText("Em andamento", { exact: true })).toBeVisible();
  await detalhe.getByRole("button", { name: "Pausar", exact: true }).click();
  await expect(detalhe.getByText("Pausada", { exact: true })).toBeVisible();
  await expect(detalhe.getByRole("alert")).toHaveCount(0);
  await outra.close();
});

test("o clique devolve o foco ao botão que abriu a folha", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Abriu a folha com o mouse");
  await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();

  const anterior = page.getByRole("button", { name: "Nova tarefa", exact: true });
  const acionador = page.getByRole("button", { name: "Abriu a folha com o mouse", exact: true });
  await anterior.focus();
  await acionador.click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe).toBeVisible();
  await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
  await expect(detalhe).toBeHidden();
  await expect(acionador).toBeFocused();
});

for (const resposta of ["entregue", "falha"] as const) {
  test(`sonda de recarga da folha com RSC: ${resposta}`, async ({ page, app, casca }, teste) => {
    test.skip(casca !== "next", "A sonda observa a travessia do roteador do site.");
    const titulo = "Tarefa da sonda de recarga";
    const descricao = "Texto escrito logo depois de recarregar";
    await app.abrir();
    await app.tarefaDeOntem(titulo);
    const detalhe = await abrirDetalhe(page, titulo);
    expect(await page.evaluate(() => history.state?.__appJanela)).toBeTruthy();

    const eventos: string[] = [];
    await page.exposeBinding("medirRecargaDaFolha", (_, evento: string) => eventos.push(evento));
    await page.addInitScript(() => {
      const medir = (
        window as unknown as {
          medirRecargaDaFolha(evento: string): Promise<void>;
        }
      ).medirRecargaDaFolha;
      void medir("início de documento");
      const vistas = new WeakSet<Element>();
      const contarFolhas = () => {
        for (const folha of document.querySelectorAll("dialog.tarefa-lateral")) {
          if (vistas.has(folha)) continue;
          vistas.add(folha);
          void medir("montagem da folha");
        }
      };
      new MutationObserver(contarFolhas).observe(document, { childList: true, subtree: true });
      window.addEventListener("popstate", () => void medir("popstate"), true);
      window.addEventListener("beforeunload", () => void medir("beforeunload"), true);
    });
    page.on("request", (pedido) => {
      if (pedido.isNavigationRequest() && pedido.frame() === page.mainFrame()) {
        eventos.push("pedido de documento");
      }
      if (new URL(pedido.url()).searchParams.has("_rsc")) eventos.push("pedido RSC");
      if (pedido.url().includes("/api/v1/consultas/detalheDaTarefa")) {
        eventos.push("pedido detalheDaTarefa");
      }
    });

    let liberar = () => {};
    const espera = new Promise<void>((pronto) => {
      liberar = pronto;
    });
    const ehRscDaTela = (url: URL) =>
      url.pathname === ENDERECOS.tarefas && url.searchParams.has("_rsc");
    await page.route(ehRscDaTela, async (rota) => {
      await espera;
      if (resposta === "falha") await rota.abort().catch(() => {});
      else
        await rota
          .fetch()
          .then((recebida) => rota.fulfill({ response: recebida }))
          .catch(() => {});
    });
    const campo = detalhe.getByLabel("Descrição");
    try {
      await page.reload({ waitUntil: "commit" });
      await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
      const folha = await detalhe.elementHandle();
      await campo.fill(descricao);
      eventos.push("descrição escrita");
      // Quem precisa substituir a folha deve terminar antes de aceitar a primeira tecla.
      liberar();
      await page.unrouteAll({ behavior: "wait" });
      await campo.press("End");
      await expect(campo).toHaveValue(descricao);
      expect(await folha.evaluate((elemento) => elemento.isConnected)).toBe(true);

      await detalhe.getByLabel("Hora").fill("08:30");
      const enviado = page.waitForRequest(
        (pedido) => pedido.url().endsWith("/api/v1/comandos") && pedido.method() === "POST",
      );
      await detalhe.getByRole("button", { name: "Salvar", exact: true }).click();
      expect((await enviado).postDataJSON().changes.description?.next).toBe(descricao);
      await expect(detalhe).toBeHidden();
      await expect(page.getByText(/às 08:30/)).toBeVisible();
    } finally {
      liberar();
      await page.unrouteAll({ behavior: "wait" });
      const contagem = Object.fromEntries(
        [
          "pedido de documento",
          "início de documento",
          "pedido RSC",
          "pedido detalheDaTarefa",
          "montagem da folha",
        ].map((evento) => [evento, eventos.filter((item) => item === evento).length]),
      );
      const medida = JSON.stringify({ resposta, contagem, eventos });
      console.log(medida);
      await teste.attach("recarga-da-folha", { body: medida, contentType: "application/json" });
    }
  });
}

for (const filtered of [false, true]) {
  test(`Desfazer conclusão devolve o foco à tarefa ${filtered ? "no filtro A fazer" : "na lista"}`, async ({
    page,
    app,
  }) => {
    await app.abrir();
    const title = "Conferir os horários";
    await app.tarefaDeOntem(title);
    await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
    const row = page.getByRole("button", { name: title, exact: true });
    if (filtered) {
      const filters = page.getByRole("button", { name: /^Filtros,/ });
      if (await filters.isVisible()) await filters.click();
      await page.getByLabel("Situação", { exact: true }).selectOption("open");
      if (await filters.isVisible()) await page.keyboard.press("Escape");
    }
    const complete = page.getByRole("checkbox", { name: `Concluir ${title}` });
    await complete.press("Space");
    const undo = page.getByRole("button", { name: "Desfazer", exact: true });
    await expect(undo).toBeVisible();
    if (filtered) await expect(row).toHaveCount(0);
    else await expect(row).toBeFocused();
    await undo.press("Enter");
    await expect(complete).not.toBeChecked();
    await expect(row).toBeFocused();
  });
}

for (const action of ["conclusão", "exclusão", "exclusão com saída do botão"]) {
  test(`Desfazer ${action} respeita quem já mudou de foco`, async ({ page, app }) => {
    await app.abrir();
    const title = "Anotar as medidas";
    await app.tarefaDeOntem(title);
    if (action !== "conclusão") {
      const detail = await abrirDetalhe(page, title);
      await detail.getByRole("button", { name: "Excluir tarefa", exact: true }).click();
      await detail.getByRole("button", { name: "Confirmar exclusão" }).click();
      await expect(detail).toBeHidden();
    } else {
      await page.locator(`nav a[href="${ENDERECOS.tarefas}"]`).first().click();
      await page.getByRole("checkbox", { name: `Concluir ${title}` }).press("Space");
    }
    const undo = page.getByRole("button", { name: "Desfazer", exact: true });
    await expect(undo).toBeVisible();
    const release = await app.segurarEnvio();
    const next = page.getByRole("button", { name: "Nova tarefa", exact: true });
    const leave = action === "exclusão com saída do botão";
    try {
      await undo.press("Enter");
      await next.focus();
      await expect(next).toBeFocused();
      // Mesmo se o novo controle perder o foco, a resposta não deve recuperá-lo para a tarefa.
      if (leave) await next.blur();
    } finally {
      await release();
    }
    await expect(undo).toBeHidden();
    await expect(page.getByRole("checkbox", { name: `Concluir ${title}` })).toBeVisible();
    await expect(leave ? page.locator("body") : next).toBeFocused();
  });
}

test("MS48 Saída antes da resposta", async ({page,app,browserName})=>{
 test.setTimeout(200000)
 await app.abrir()
 const title="Anotar as medidas"
 await app.tarefaDeOntem(title)
 await page.locator('nav a[href="/tarefas"]').first().click()
 const detail=page.getByRole("dialog",{name:"Detalhes da tarefa"})
 const row=page.getByRole("button",{name:title,exact:true})
 const undo=page.getByRole("button",{name:"Desfazer",exact:true})
 const next=page.getByRole("button",{name:"Nova tarefa",exact:true})
 await page.evaluate(()=>{
   const w=window as any
   w.logs=[]
   const name=()=>document.activeElement?.getAttribute("data-comando") ?? (document.activeElement?.hasAttribute("data-tarefa")?"linha":document.activeElement?.tagName)
   w.log48=(t:string)=>{ const item=t+":"+name();if(w.logs.at(-1)!==item)w.logs.push(item) }
   document.addEventListener("focusin",()=>w.log48("focusin"),true)
   document.addEventListener("close",()=>w.log48("close"),true)
 })
 for(let i=0;i<24;i++){
   await row.click()
   await expect(detail.getByLabel("Título",{exact:true})).toHaveValue(title)
   await detail.getByRole("button",{name:"Excluir tarefa",exact:true}).click()
   await detail.getByRole("button",{name:"Confirmar exclusão"}).click()
   await expect(detail).toBeHidden()
   await expect(undo).toBeVisible()
   const release=await app.segurarEnvio()
   await page.evaluate(()=>{(window as any).logs=[]})
   try {
     await undo.press("Enter")
     await next.focus()
     await expect(next).toBeFocused()
     await next.blur()
   } finally {await release()}
   await expect(undo).toBeHidden()
   await expect(row).toBeVisible()
   await expect(page.locator('dialog[aria-labelledby]').filter({hasText:"Detalhes da tarefa"})).toHaveCount(0)
   console.log(JSON.stringify({browserName,passos:await page.evaluate(()=>{const w=window as any; w.log48("fim");return w.logs.join(",")})}))
 }
})
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

import type { JSONReport, JSONReportSuite } from "@playwright/test/reporter";

if (!process.env.PROVA_INTERNA_48) test("MS-48 · pacote do Mac com a ponte simulada", async () => {
  test.setTimeout(840_000);
  const fotos = process.env.CAPTURAS === "1";
  const nomes=["tarefas-edicao"];
  const projetos = fotos ? ["mac-chromium"] : ["mac-chromium","mac-webkit"];
  const relatorio = join(mkdtempSync(join(tmpdir(), "mac-48-")), "mac.json");
  const raiz = resolve(process.cwd(), "../..");
  const env: NodeJS.ProcessEnv = { ...process.env, PROVA_INTERNA_48: "1", PLAYWRIGHT_JSON_OUTPUT_NAME: relatorio };
  delete env.TEST_WORKER_INDEX;
  delete env.TEST_PARALLEL_INDEX;
  const rodada = spawnSync(
    "pnpm",
    [
      "--filter",
      "@app/mac",
      "roteiro",
      ...projetos.map((p) => `--project=${p}`),
      ...nomes.map((nome) => `roteiro/${nome}\\.spec\\.ts$`),
      "--grep","MS48 Saída antes da resposta","--workers=1",
      "--reporter=json",
    ],
    { cwd: raiz, env, encoding: "utf8", timeout: 800_000, maxBuffer: 10_000_000 },
  );
  if (fotos) {
    const pasta = join(raiz, "test-results/capturas/MS-48");
    if (existsSync(pasta))
      cpSync(pasta, join(raiz, "test-results/fidelidade/MS-48"), { recursive: true });
  }
  if (!existsSync(relatorio))
    throw new Error(JSON.stringify(rodada.error) + (rodada.stdout + rodada.stderr).slice(-1800));
  const { suites, stats, errors }: JSONReport = JSON.parse(readFileSync(relatorio, "utf8"));
  const faltam = new Set(nomes);
  const falhas: unknown[] = [];
  for (const suite of suites) {
    const porProjeto: Record<
      string,
      { ok: number; falha: number; pulado: number; oscilou: number }
    > = {};
    const nome = suite.file.split("/").pop()?.split(".")[0] ?? "desconhecido";
    function ler(grupo: JSONReportSuite) {
      for (const caso of grupo.specs)
        for (const t of caso.tests) {
          for(const out of t.results.at(-1)?.stdout??[]) if("text" in out && out.text?.startsWith("{"))console.log(out.text.trim())
          const placar = porProjeto[t.projectName] ?? { ok: 0, falha: 0, pulado: 0, oscilou: 0 };
          porProjeto[t.projectName] = placar;
          if (t.status === "skipped") placar.pulado++;
          else if (t.status === "unexpected") {
            placar.falha++;
            const erros = t.results.at(-1)?.errors ?? [];
            const detalhe = stripVTControlCharacters(erros.map((e) => e.message).join(" ")).replace(
              /\s+/g,
              " ",
            );
            const erro = {
              nome,
              projeto: t.projectName,
              caso: caso.title,
              linha: erros[0]?.location?.line,
              detalhe: detalhe.slice(0, 760),
            };
            console.log(JSON.stringify(erro));
            falhas.push(erro);
          } else {
            placar.ok++;
            if (t.status === "flaky") placar.oscilou++;
          }
          faltam.delete(nome);
        }
      for (const filho of grupo.suites ?? []) ler(filho);
    }
    ler(suite);
    console.log(JSON.stringify({ nome, porProjeto }));
  }
  console.log(JSON.stringify({ stats, fora: errors.length, faltam: [...faltam] }));
  if (rodada.status !== 0 || errors.length || faltam.size || falhas.length)
    throw new Error(
      JSON.stringify({ faltam: [...faltam], erro: errors[0]?.message, primeira: falhas[0], stats }),
    );
});


