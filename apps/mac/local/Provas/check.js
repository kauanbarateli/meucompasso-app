/** @typedef {{ id:string, valor:{index:number, fields?:Record<string,unknown>} }} Row */
/** @typedef {{ok:boolean, data:{revisao:string, linhas: Row[]}, error?:{code:string}}} Reply */
/**
 * @param {string} mode
 * @param {string} port
 */
const _check = async (mode, port) => {
  // Corpo de callAsyncJavaScript em compilações exclusivas do Mac descartável.
  let pageError = "";
  window.addEventListener("error", (event) => {
    pageError = event.message;
  });
  /** @param {() => boolean} condition @param {string} step */
  const wait = async (condition, step) => {
    for (let i = 0; i < 400; i++) {
      if (pageError) throw Error(`${step} · ${pageError}`);
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const state = document.querySelector('dialog[open] h2, [role="alert"]')?.textContent ?? "lista";
    throw Error(`${step} · ${state}`);
  };
  /** @param {unknown} ok @param {string} step */
  const assert = (ok, step) => {
    if (!ok) throw Error(step);
  };
  /** @type {{postMessage: (body: object) => Promise<Reply>}} */
  const channel = Reflect.get(window, "webkit").messageHandlers.ponte;
  /** @param {string} action @param {object} [fields] */
  const send = (action, fields = {}) =>
    channel.postMessage({
      contract: "ponte-mac/v1",
      type: "copia",
      action,
      ...fields,
    });
  const read = () => send("motorLer", { depois: null, revisao: null });
  /** @param {string} revisao @param {object[]} mudancas */
  const write = (revisao, mudancas) => send("motorGravar", { revisao, mudancas });
  /** @param {number} i */
  const row = (i) => ({
    tipo: "gravar",
    id: `copia.lote~01990000-0000-7000-8000-${String(i).padStart(12, "0")}`,
    valor: { index: i },
  });
  const title = "Revisar o roteiro da oficina";
  const edited = "Preparar o roteiro da oficina";
  const description = "Reservar dez minutos para perguntas.";
  const task = () => document.querySelector(".tarefas-abrir");
  const done = () => document.querySelector('.tarefas-linha[data-situacao="done"]');
  /** @param {string} name */
  const button = (name) =>
    [...(document.querySelector("dialog[open]") ?? document).querySelectorAll("button")].find(
      (item) =>
        item.textContent?.trim() === name &&
        !item.disabled &&
        item.getAttribute("aria-disabled") !== "true" &&
        item.getClientRects().length,
    );
  /** @param {string} name */
  const click = async (name) => {
    await wait(() => !!button(name), name);
    button(name)?.click();
  };
  /** @param {string} selector @param {string} value */
  const fill = async (selector, value) => {
    await wait(() => !!document.querySelector(selector), selector);
    const field = document.querySelector(selector);
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement))
      throw Error(selector);
    field.focus();
    const prototype = field instanceof HTMLInputElement ? HTMLInputElement : HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(prototype.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(() => field.value === value, "campo");
  };
  /** @param {string} status */
  const filter = (status) => {
    const select = document.querySelector("#filtro-situacao");
    if (!(select instanceof HTMLSelectElement)) throw Error("filtro");
    select.value = status;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const detail = async () => {
    await click(edited);
    await wait(() => !!document.querySelector("dialog[open] textarea"), "detalhe reaberto");
    for (const [suffix, value] of [
      ["titulo", edited],
      ["descricao", description],
    ]) {
      const field = document.querySelector(`dialog[open] textarea[id$="-${suffix}"]`);
      assert(field instanceof HTMLTextAreaElement && field.value === value, "edição reaberta");
    }
  };
  const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  // A última chamada sinaliza ao observador da janela que a tela já foi desenhada.
  performance.mark("ms83-check");
  const ready = async () => {
    performance.mark("ms83-ready");
    await frame();
    performance.mark("ms83-frames");
    await read();
    if (mode.startsWith("photo-")) await new Promise((ok) => setTimeout(ok, 1800));
    return mode;
  };
  const [, screen, theme] = mode.split("-");
  if (mode.startsWith("photo-") && theme) document.documentElement.dataset.mcTheme = theme;
  if (screen === "vazio" || screen === "excluidas") {
    await wait(() => !!document.querySelector(".tarefas-vazia"), "vazia");
    if (screen === "excluidas") {
      filter("deleted");
      await wait(() => !!document.querySelector(".tarefas-excluida"), "excluída");
    }
    return ready();
  }
  if (mode === "single" || screen === "detalhe" || screen === "quadro" || screen === "lista") {
    await wait(() => !!done() && task()?.textContent === edited, "restauração");
    if (screen === "detalhe") await detail();
    if (screen === "quadro") {
      await click("Quadro");
      await wait(() => !!document.querySelector(".quadro-titulo"), "quadro");
    }
    return ready();
  }
  if (mode === "many" || screen === "cheia") {
    await wait(() => document.querySelectorAll(".tarefas-abrir").length === 101, "primeira página");
    const totals = [...document.querySelectorAll(".tarefas-grupo h2 span")];
    assert(
      totals.reduce((sum, el) => sum + Number.parseInt(el.textContent ?? "", 10), 0) === 10000,
      "total",
    );
    assert(done()?.querySelector(".tarefas-abrir")?.textContent === edited, "restaurada na lista");
    return ready();
  }
  if (mode === "first") {
    await wait(() => !!document.querySelector(".tarefas-vazia"), "primeira leitura");
    await click("Nova tarefa");
    await fill('dialog[open] input[id$="-titulo"]', title);
    await click("Salvar tarefa");
    await click("Voltar às tarefas");
    // A lista já tem a linha por baixo da confirmação. Só toque nela depois de
    // o histórico devolver a tela e o React retirar o diálogo de criação.
    await wait(
      () => !document.querySelector("dialog[open], .tarefa-salva") && task()?.textContent === title,
      "voltar à lista",
    );
    await click(title);
    await fill('dialog[open] textarea[id$="-titulo"]', edited);
    await fill('dialog[open] textarea[id$="-descricao"]', description);
    await click("Salvar");
    await wait(
      () =>
        !document.querySelector("dialog[open], dialog textarea") && task()?.textContent === edited,
      "editar",
    );
    const selector = 'input[data-comando="tarefas.concluir"]:enabled';
    await wait(() => !!document.querySelector(selector), "habilitar conclusão");
    const check = document.querySelector(selector);
    if (!(check instanceof HTMLInputElement)) throw Error("caixa de conclusão");
    check.click();
  }
  if (mode === "network") {
    await wait(() => !!document.querySelector(".tarefas-vazia"), "exclusão após fechar");
    filter("deleted");
    await wait(
      () => document.querySelector(".tarefas-excluida")?.textContent === edited,
      "excluídas",
    );
    await click("Restaurar");
    await wait(() => !!document.querySelector(".tarefas-vazia"), "restaurar");
    filter("");
  }
  await wait(() => !!done() && task()?.textContent === edited, "tarefa concluída");
  if (mode === "update" || mode === "recover") {
    await detail();
    if (mode === "update") {
      await click("Excluir tarefa");
      await click("Confirmar exclusão");
      await wait(() => !!document.querySelector(".tarefas-vazia"), "exclusão");
    }
  }
  const snapshot = (await read()).data;
  assert(snapshot?.revisao, "revisão");
  // O executor deixa o recibo na mesma gravação da tarefa.
  for (const type of ["tarefa", "recibo"])
    assert(
      snapshot.linhas.some((line) => line.id.startsWith(`copia.${type}~`)),
      `linha de ${type}`,
    );
  const tasks = snapshot.linhas.filter((line) => line.id.startsWith("copia.tarefa~"));
  const saved = tasks[0]?.valor;
  if (!saved?.fields || tasks.length !== 1) throw Error("tarefa única");
  assert(
    saved.fields.title === edited &&
      saved.fields.description === description &&
      saved.fields.status === "done" &&
      !!saved.fields.deleted_at === (mode === "update"),
    "conteúdo no disco",
  );
  if (mode === "seed") {
    // Só dados sintéticos no banco descartável. A tarefa restaurada completa as 10 mil.
    let revision = snapshot.revisao;
    const fields = { ...saved.fields, due_on: null, status: "open", completed_at: null };
    for (let start = 1; start < 10000; start += 100) {
      const batch = Array.from({ length: Math.min(100, 10000 - start) }, (_, offset) => {
        const number = start + offset;
        const id = `01990001-0000-7000-8000-${String(number).padStart(12, "0")}`;
        return {
          tipo: "gravar",
          id: `copia.tarefa~${id}`,
          valor: {
            type: "tarefa",
            entity_id: id,
            version: 1,
            fields: { ...fields, title: `Revisar a página ${number}` },
          },
        };
      });
      const result = await write(revision, batch);
      if (!result.ok || result.data.revisao === revision) throw Error(`carga ${start}`);
      revision = result.data.revisao;
    }
  }
  if (mode === "network") {
    for (const response of [
      await send("situacao"),
      await send("motorReceber", {
        recebimento: { contract: "sync/v1", request_id: snapshot.revisao, cursor: null },
      }),
      await channel.postMessage({
        contract: "ponte-mac/v1",
        type: "sessao",
        action: "situacao",
      }),
    ]) {
      assert(!response.ok && response.error?.code === "pedido_recusado", "pedido indevido");
    }
    const remote = `http://127.0.0.1:${port}/`;
    const violations = new Set();
    document.addEventListener("securitypolicyviolation", (e) =>
      violations.add(e.effectiveDirective),
    );
    await fetch(remote).then(
      () => {
        throw Error("fetch permitido");
      },
      () => {},
    );
    const image = new Image();
    image.src = `${remote}imagem`;
    await wait(() => violations.has("connect-src") && violations.has("img-src"), "bloqueios CSP");
    assert(
      performance
        .getEntriesByType("resource")
        .every((r) => !/^https?:/.test(r.name) || ("transferSize" in r && !r.transferSize)),
      "rede na página",
    );
    location.href = `${remote}navegacao`;
  }
  if (mode === "interrupt") {
    let current = snapshot.revisao;
    for (let i = 1; i <= 40; i++) {
      const result = await write(current, [row(i)]);
      assert(result.ok && result.data.revisao !== current, `confirmação do lote ${i}`);
      current = result.data.revisao;
    }
    assert(
      (await write(snapshot.revisao, [row(42)])).error?.code === "copia_mudou",
      "revisão velha",
    );
    await write(current, [row(41), row(42)]);
    throw Error("o processo não foi interrompido");
  }
  if (mode === "recover") {
    const rows = snapshot.linhas.filter((line) => line.id.startsWith("copia.lote~"));
    assert(
      rows.length === 40 && rows.every((line, i) => line.valor.index === i + 1),
      "lote após interrupção",
    );
    const next = await write(snapshot.revisao, [row(43)]);
    assert(
      next.ok && (await read()).data.revisao === next.data.revisao,
      "gravação após reabertura",
    );
  }
  return mode;
};
