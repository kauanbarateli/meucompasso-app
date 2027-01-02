/** @typedef {{ id:string, valor:{index:number, fields?:Record<string,unknown>} }} Row */
/** @typedef {{ok:boolean, data:{revisao:string, linhas: Row[], proxima:string|null}, error?:{code:string}}} Reply */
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
  if (mode === "notes1" || mode === "notes2" || mode === "notesMissing") {
    /** @type {{postMessage: (body: object) => Promise<{ok:boolean,data:Record<string,unknown>,error?:{code:string}}>}} */
    const notes = Reflect.get(window, "webkit").messageHandlers.ponte;
    /** @param {string} action @param {object} [fields] */
    const call = (action, fields = {}) =>
      notes.postMessage({ contract: "ponte-mac/v1", type: "notas", action, ...fields });
    const caminho = "Oficina/Janela.md";
    const destino = ".excluidas/Janela.md";
    const conteudo = btoa("# Janela");
    const id = "b".repeat(32);
    const status = await call("situacao");
    if (mode === "notesMissing") {
      assert(status.ok && status.data.estado === "ausente", "pasta deslocada");
      assert(
        (await call("listar", { cursor: null })).error?.code === "pasta_ausente",
        "lista sem a pasta",
      );
      return mode;
    }
    if (mode === "notes1") {
      assert(status.ok && status.data.estado === "sem_pasta", "primeiro uso");
      assert(
        (await call("listar", { cursor: null })).error?.code === "pasta_ausente",
        "pasta sem escolha",
      );
      const selected = await call("escolher");
      assert(selected.ok && selected.data?.estado === "disponivel", "escolha da pasta");
      const written = await call("gravar", { caminho, conteudo, soma: null });
      assert(written.ok && typeof written.data.soma === "string", "primeira nota");
    } else {
      assert(status.ok && status.data.estado === "disponivel", "pasta na atualização");
      const read = await call("ler", { caminho, inicio: 0, soma: null });
      assert(read.ok && read.data.conteudo === conteudo, "texto na atualização");
      const old = read.data.soma;
      let changed = false;
      window.addEventListener(
        "casca:notasAlteradas",
        () => {
          changed = true;
        },
        { once: true },
      );
      assert((await call("observar", { id })).ok, "iniciar observação");
      Reflect.get(window, "webkit").messageHandlers.prova.postMessage("editar por fora");
      await wait(() => changed, "aviso de alteração");
      assert((await call("parar", { id })).ok, "parar observação");
      const update = await call("gravar", {
        caminho,
        conteudo: btoa("outro"),
        soma: old,
      });
      assert(update.error?.code === "arquivo_mudou", "soma antiga");
      const after = await call("ler", { caminho, inicio: 0, soma: null });
      assert(
        after.ok && after.data.conteudo === btoa("# Outra janela"),
        "preservar versão de fora",
      );
      const soma = after.data.soma;
      const wrong = await call("apagar", { caminho, soma });
      assert(wrong.error?.code === "invalido", "apagar ativa");
      const attack = await call("ler", { caminho: "../Fora.md", inicio: 0, soma: null });
      assert(attack.error?.code === "invalido", "caminho fora");
      assert((await call("mover", { caminho, destino, soma })).ok, "mover às excluídas");
      assert((await call("apagar", { caminho: destino, soma })).ok, "apagar excluída");
      const end = await call("listar", { cursor: null });
      assert(
        end.ok && Array.isArray(end.data.arquivos) && !end.data.arquivos.length,
        "lista final",
      );
    }
    return mode;
  }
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
  /** Só na prova: uma linha na saída do processo, para quem está do lado de fora.
   * @param {string} text */
  const mark = (text) => Reflect.get(window, "webkit").messageHandlers.prova.postMessage(text);
  /** O primeiro instante em que a tela mostra a condição, sem esperar a próxima consulta.
   * @param {() => boolean} condition @param {string} step */
  const shown = (condition, step) =>
    new Promise((resolve, reject) => {
      const check = () => {
        if (!condition()) return;
        observer.disconnect();
        clearTimeout(limit);
        resolve(undefined);
      };
      const observer = new MutationObserver(check);
      const limit = setTimeout(() => {
        observer.disconnect();
        reject(Error(`não apareceu: ${step}`));
      }, 10_000);
      observer.observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      check();
    });
  /** @param {string} name */
  const line = (name) =>
    [...document.querySelectorAll(".tarefas-linha")].find(
      (item) => item.querySelector(".tarefas-abrir")?.textContent === name,
    );
  /** @param {string} name */
  const isDone = (name) => line(name)?.getAttribute("data-situacao") === "done";
  const closed = () => !document.querySelector("dialog[open]");
  /** Avisa o pedido, toca e avisa quando a tela dá o pedido como salvo.
   * @param {number} number @param {string} name @param {() => boolean} condition */
  const confirm = async (number, name, condition) => {
    await wait(() => !!button(name), name);
    assert(!condition(), `já aparecia como salvo: ${number}`);
    mark(`pede ${number}`);
    const start = performance.now();
    button(name)?.click();
    await shown(condition, `comando ${number}`);
    mark(`mostrou ${number} ${Math.round(performance.now() - start)}`);
  };
  /** @param {string} name */
  const conclude = async (name) => {
    const box = () => line(name)?.querySelector('input[data-comando="tarefas.concluir"]:enabled');
    await wait(() => !!box(), "habilitar conclusão");
    mark("pede 3");
    const start = performance.now();
    const input = box();
    if (!(input instanceof HTMLInputElement)) throw Error("caixa de conclusão");
    input.click();
    // Com 10 mil linhas, a concluída pode sair das primeiras cem.
    await shown(() => !line(name) || isDone(name), "conclusão");
    mark(`mostrou 3 ${Math.round(performance.now() - start)}`);
  };
  const everything = async () => {
    const first = (await read()).data;
    const rows = [...first.linhas];
    for (let next = first.proxima; next; ) {
      const page = (await send("motorLer", { depois: next, revisao: first.revisao })).data;
      rows.push(...page.linhas);
      next = page.proxima;
    }
    return rows;
  };
  const frame = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  const [, screen, theme] = mode.split("-");
  // A última chamada sinaliza ao observador da janela que a tela já foi desenhada.
  const ready = async () => {
    // Só agora: ao abrir, a leitura dos Ajustes aplica o tema salvo por cima.
    if (mode.startsWith("photo-") && theme) document.documentElement.dataset.mcTheme = theme;
    await frame();
    await read();
    if (mode.startsWith("photo-")) await new Promise((ok) => setTimeout(ok, 1800));
    return mode;
  };
  // --- Fotografia de prova da junção 3. Nunca entra na construção.
  if (/^(golpe-\d+-(projetos|esvaziar)|projetos-.+)$/.test(mode)) {
    const projeto = `Atlas ${port}`;
    const tarefa = `Enseada ${port}`;
    const evento = `Caderno ${port}`;
    const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const todos = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length);
    const aberto = () => todos("dialog[open]").at(-1);
    const achar = (nome, onde = "main") =>
      todos(`${onde} button`).find(
        (b) =>
          !b.disabled &&
          b.getAttribute("aria-disabled") !== "true" &&
          (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === nome,
      );
    const tocar = async (nome, onde = "main") => {
      await wait(() => !!achar(nome, onde), `${nome} em ${onde}`);
      achar(nome, onde).click();
      await pausa(80);
    };
    const preencher = async (sufixo, texto) => {
      const campo = () => aberto()?.querySelector(`[id$="-${sufixo}"]`);
      await wait(() => !!campo(), sufixo);
      const el = campo();
      el.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, texto);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await pausa(60);
      assert(el.value === texto, `campo ${sufixo}`);
    };
    const ir = async (area) => {
      await wait(() => !aberto(), "fechar janela");
      await wait(() => !!document.querySelector(`aside a[href="#${area}"]`), `menu ${area}`);
      document.querySelector(`aside a[href="#${area}"]`).click();
      await wait(() => !!todos(`#${area} h1`).length, `tela ${area}`);
      await pausa(150);
    };
    const naGrade = (titulo) => !!todos(`.agenda-grade [aria-label^="${titulo},"]`).length;
    const pedir = async (numero, agir, pronto) => {
      assert(!pronto(), `já estava pronto ${numero}`);
      mark(`pede ${numero}`);
      agir();
      await shown(pronto, `passo ${numero}`);
      mark(`mostrou ${numero} 0`);
      await pausa(150);
    };
    if (mode === "projetos-confere") {
      const linhas = (await everything())
        .filter((r) => r.id.startsWith("copia."))
        .map((r) => ({ id: r.id.slice(6), valor: r.valor }));
      await ir("projetos");
      await wait(() => !!(achar("Novo projeto") ?? achar("Criar projeto")), "projetos lidos");
      await pausa(250);
      const projetos = todos("#projetos button")
        .map((b) => b.getAttribute("aria-label") ?? "")
        .filter((t) => t.startsWith("Abrir projeto "))
        .map((t) => t.slice(14));
      await ir("agenda");
      await wait(() => !!todos(".agenda-grade").length, "grade");
      await pausa(250);
      const grade = [
        ...new Set(
          todos(".agenda-grade [aria-label]")
            .map((e) => (e.getAttribute("aria-label") ?? "").split(",")[0])
            .filter((t) => /^(Enseada|Caderno) /.test(t)),
        ),
      ];
      const dado = JSON.stringify({ linhas, projetos, grade });
      // Uma linha por pedaço: a saída do processo pode cortar linha longa.
      for (let i = 0; i < dado.length; i += 3000) mark(`parte ${btoa(unescape(encodeURIComponent(dado.slice(i, i + 3000))))}`);
      mark("estado");
      await read();
      return mode;
    }
    if (mode === "projetos-esvaziar" || /^golpe-\d+-esvaziar$/.test(mode)) {
      await ir("projetos");
      await tocar("Excluídas");
      await tocar("Esvaziar");
      await wait(() => !!achar("Esvaziar", "dialog[open]"), "confirmar");
      await pedir(1, () => achar("Esvaziar", "dialog[open]").click(), () =>
        !aberto() && document.body.innerText.includes("Nenhum projeto excluído."),
      );
      return mode;
    }
    const limite = mode.startsWith("golpe-") ? 99 : Number(mode.split("-")[1]);
    await ir("projetos");
    await tocar("Novo projeto");
    await preencher("nome", projeto);
    await wait(() => !!achar("Salvar", "dialog[open]"), "salvar projeto");
    await pedir(1, () => achar("Salvar", "dialog[open]").click(), () =>
      !aberto() && !!achar("Nova tarefa") && !!todos("#projetos h1").some((h) => h.innerText.includes(projeto)),
    );
    if (limite >= 3) {
      await tocar("Nova tarefa");
      await preencher("titulo", tarefa);
      await wait(() => !!achar("Salvar", "dialog[open]"), "salvar tarefa");
      await pedir(3, () => achar("Salvar", "dialog[open]").click(), () =>
        !aberto() && !!achar(tarefa, "#projetos"),
      );
    }
    if (limite >= 4) {
      await tocar(tarefa, "#projetos");
      await tocar("Reservar tempo", "dialog[open]");
      await preencher("hora", `${String(6 + (Number(port) % 7)).padStart(2, "0")}:00`);
      await preencher("duracao", "60");
      await wait(() => !!achar("Reservar horário", "dialog[open]"), "reservar");
      await pedir(4, () => achar("Reservar horário", "dialog[open]").click(), () =>
        document.body.innerText.includes("Horário reservado."),
      );
      await wait(() => todos("dialog[open]").length === 1, "detalhe da tarefa");
      await tocar("Fechar", "dialog[open]");
      await wait(() => !aberto(), "detalhe fechado");
    }
    if (limite >= 5) {
      await tocar("Excluir");
      await wait(() => !!achar("Excluir", "dialog[open]"), "confirmar exclusão");
      await pedir(5, () => achar("Excluir", "dialog[open]").click(), () =>
        !aberto() && !!achar("Excluídas", "#projetos") && !achar(`Abrir projeto ${projeto}`, "#projetos"),
      );
    }
    if (limite >= 6) {
      await tocar("Excluídas");
      await wait(() => !!achar(`Restaurar ${projeto}`), "projeto excluído");
      await pedir(6, () => achar(`Restaurar ${projeto}`).click(), () =>
        !todos("main button").some((b) => b.getAttribute("aria-label") === `Restaurar ${projeto}`),
      );
    }
    if (limite >= 7) {
      await ir("agenda");
      await tocar("Novo evento");
      await preencher("titulo", evento);
      await preencher("horario", `${13 + (Number(port) % 9)}:00`);
      await wait(() => !!achar("Salvar compromisso", "dialog[open]"), "salvar evento");
      await pedir(7, () => achar("Salvar compromisso", "dialog[open]").click(), () =>
        !aberto() && naGrade(evento),
      );
    }
    if (limite >= 8) {
      todos(`.agenda-grade [aria-label^="${evento},"]`)[0].click();
      await tocar("Excluir", "dialog[open]");
      await wait(() => !!achar("Excluir compromisso", "dialog[open]"), "confirmar evento");
      await pedir(8, () => achar("Excluir compromisso", "dialog[open]").click(), () =>
        !aberto() && !naGrade(evento),
      );
    }
    if (limite >= 9) {
      await tocar("Excluídas", "#agenda");
      await wait(() => !!achar(`Restaurar ${evento}`), "evento excluído");
      await pedir(9, () => achar(`Restaurar ${evento}`).click(), () =>
        !todos("main button").some((b) => b.getAttribute("aria-label") === `Restaurar ${evento}`),
      );
    }
    await pausa(200);
    return mode;
  }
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
  // Os quatro comandos reais, na tela: criar, editar, concluir e excluir. `comandos-<quantos>-<n>`
  // vai até o fim; em `golpe-<k>-<n>`, o banco encerra o processo antes do COMMIT do comando k+1.
  if (/^(comandos|golpe)-\d+-\d+$/.test(mode)) {
    const [kind, amount, number] = mode.split("-");
    const steps = kind === "golpe" ? 4 : Number(amount);
    const before = `Conferir a estante ${number}`;
    const after = `Arrumar a estante ${number}`;
    await wait(() => !!document.querySelector(".tarefas-vazia, .tarefas-abrir"), "lista");
    await click("Nova tarefa");
    await fill('dialog[open] input[id$="-titulo"]', before);
    await confirm(1, "Salvar tarefa", () => !!document.querySelector(".tarefa-salva"));
    await click("Voltar às tarefas");
    await wait(() => closed() && !!line(before), "voltar à lista");
    if (steps >= 2) {
      await click(before);
      await fill('dialog[open] textarea[id$="-titulo"]', after);
      await fill('dialog[open] textarea[id$="-descricao"]', description);
      await confirm(2, "Salvar", () => !!line(after));
      await wait(closed, "fechar o detalhe");
    }
    if (steps >= 3) await conclude(after);
    if (steps >= 4) {
      await click(after);
      await click("Excluir tarefa");
      assert(!!line(after), "linha por baixo do detalhe");
      await confirm(4, "Confirmar exclusão", () => !line(after));
    }
    // Um encerramento marcado para depois do último pedido ainda encontra o processo aberto.
    await new Promise((resolve) => setTimeout(resolve, 200));
    return mode;
  }
  // Tempo de cada comando com a lista cheia.
  if (mode === "tempo") {
    await wait(() => document.querySelectorAll(".tarefas-abrir").length > 100, "lista cheia");
    for (let i = 1; i <= 5; i++) {
      await click("Nova tarefa");
      await fill('dialog[open] input[id$="-titulo"]', `Medir a prateleira ${i}`);
      await confirm(1, "Salvar tarefa", () => !!document.querySelector(".tarefa-salva"));
      await click("Voltar às tarefas");
      await wait(closed, "voltar à lista");
      const open = [...document.querySelectorAll('.tarefas-linha[data-situacao="open"]')][i];
      await conclude(open?.querySelector(".tarefas-abrir")?.textContent ?? "");
    }
    return mode;
  }
  // O que está no disco, com os recibos de cada tarefa, e a mesma lista na tela.
  if (mode === "confere") {
    await wait(() => !!document.querySelector(".tarefas-vazia, .tarefas-abrir"), "lista");
    await frame();
    const rows = await everything();
    /** @param {string} type */
    const fieldsOf = (type) =>
      rows
        .filter((item) => item.id.startsWith(`copia.${type}~`))
        .map((item) => ({ id: item.id.split("~")[1], ...Object(item.valor) }));
    const receipts = fieldsOf("recibo");
    const tasks = fieldsOf("tarefa").map(({ id, version, fields }) => ({
      id,
      title: fields.title,
      description: fields.description,
      status: fields.status,
      deleted: !!fields.deleted_at,
      version,
      receipts: receipts.filter((receipt) => receipt.fields.registro === id).length,
    }));
    const seen = [...document.querySelectorAll(".tarefas-linha")].map(
      (item) =>
        `${item.querySelector(".tarefas-abrir")?.textContent} ${item.getAttribute("data-situacao")}`,
    );
    const kept = tasks
      .filter((item) => !item.deleted)
      .map((item) => `${item.title} ${item.status}`);
    assert(seen.sort().join("|") === kept.sort().join("|"), "a tela difere do disco");
    mark(`estado ${JSON.stringify({ tasks, receipts: receipts.length })}`);
    // A marca sai antes do encerramento do processo.
    await read();
    return mode;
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
    const pages = Reflect.get(window, "webkit").messageHandlers.paginas;
    const header = { contract: "ponte-mac/v1", type: "copia" };
    const text = await pages.postMessage({
      ...header,
      action: "motorLer",
      depois: null,
      revisao: null,
    });
    assert(typeof text === "string", "transporte da página");
    const copy = JSON.parse(text);
    assert(
      copy.contract === header.contract &&
        copy.ok &&
        copy.data.revisao === snapshot.revisao &&
        copy.data.linhas.length === snapshot.linhas.length &&
        copy.data.proxima === snapshot.proxima,
      "leitura pelos dois canais",
    );
    const refused = await pages
      .postMessage({
        ...header,
        action: "motorGravar",
        revisao: snapshot.revisao,
        mudancas: [row(1)],
      })
      .then(
        () => false,
        () => true,
      );
    assert(refused && (await read()).data.revisao === snapshot.revisao, "leitura sem escrita");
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
