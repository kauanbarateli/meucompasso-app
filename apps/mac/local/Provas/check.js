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

  // --- Fotografia de prova da junção de Hábitos. Nunca entra na construção.
  if (/^(golpe-\d+-habitos|habitos-.+)$/.test(mode)) {
    const nome = `Regar as plantas ${port}`;
    const visivel = () => !document.querySelector("dialog[open]");
    /** @param {string} rotulo @param {ParentNode} [onde] */
    const achar = (rotulo, onde = document) =>
      [...onde.querySelectorAll("button")].find(
        (b) =>
          (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === rotulo &&
          !b.disabled &&
          b.getClientRects().length,
      );
    /** @param {string} rotulo */
    const tocar = async (rotulo) => {
      await wait(() => !!achar(rotulo), rotulo);
      achar(rotulo)?.click();
    };
    const linha = () =>
      [...document.querySelectorAll(".habitos-tabela tbody tr")].find(
        (tr) => tr.querySelector(".habito-editar")?.textContent === nome,
      );
    const caixas = () => [...(linha()?.querySelectorAll("button.habito-caixa") ?? [])];
    /** @param {number} volta */
    const caixa = (volta) => caixas().at(-1 - volta);
    /** @param {number} volta */
    const marcada = (volta) => caixa(volta)?.getAttribute("aria-pressed") === "true";
    const arquivado = () => !!achar(`Desarquivar ${nome}`);
    await wait(() => !!document.querySelector('aside a[href="#habitos"]'), "menu");
    const menu = () => [...document.querySelectorAll("aside a")].map((a) => a.textContent?.trim());
    const itens = menu().join(",");
    document.querySelector('aside a[href="#habitos"]')?.click();
    await wait(() => !!document.querySelector("#habitos .habito-saudacao h2"), "tela de Hábitos");
    await wait(() => !!achar("Personagem"), "rotina lida");
    await frame();
    const limite = mode.startsWith("golpe-") ? 99 : Number(mode.split("-")[1]);
    /** @param {number} numero @param {() => void} agir @param {() => boolean} pronto */
    const passo = async (numero, agir, pronto) => {
      assert(!pronto(), `já estava pronto ${numero}`);
      mark(`pede ${numero}`);
      agir();
      await shown(pronto, `passo ${numero}`);
      mark(`mostrou ${numero} 0`);
      await new Promise((ok) => setTimeout(ok, 120));
    };
    if (mode === "habitos-confere") {
      const rows = await everything();
      const habitos = rows
        .filter((r) => r.id.startsWith("copia.habito~"))
        .map((r) => ({ id: r.id.split("~")[1], ...Object(r.valor) }))
        .map(({ id, version, fields }) => ({
          id,
          version,
          nome: fields.name,
          campos: Object.keys(fields)
            .filter((c) => /^(day|archive|pause)_/.test(c))
            .sort()
            .map((c) => `${c}=${fields[c]}`),
          recibos: rows.filter(
            (r) => r.id.startsWith("copia.recibo~") && Object(r.valor).fields.registro === id,
          ).length,
        }));
      const tela = [...document.querySelectorAll(".habitos-tabela tbody tr")].map((tr) => ({
        nome: tr.querySelector(".habito-editar")?.textContent,
        marcados: [...tr.querySelectorAll('button.habito-caixa[aria-pressed="true"]')].length,
      }));
      const arquivados = [...document.querySelectorAll(".habito-arquivado-nome")].map(
        (e) => e.textContent,
      );
      mark(`estado ${JSON.stringify({ itens, habitos, tela, arquivados })}`);
      await read();
      return mode;
    }
    if (mode.startsWith("habitos-foto")) {
      const [, , tema, nomeDaFoto] = mode.split("-");
      if (tema) document.documentElement.dataset.mcTheme = tema;
      if (nomeDaFoto === "menu") document.querySelector(".menu-assinatura button, aside button")?.click();
      await new Promise((ok) => setTimeout(ok, 1200));
      mark(`foto ${tema}-${nomeDaFoto}`);
      await new Promise((ok) => setTimeout(ok, 1800));
      return mode;
    }
    await wait(() => !!(achar("Criar hábito") ?? achar("Novo hábito")), "criar");
    (achar("Criar hábito") ?? achar("Novo hábito"))?.click();
    await fill('dialog[open] input[id$="-nome"]', nome);
    await passo(1, () => achar("Salvar", document.querySelector("dialog[open]") ?? document)?.click(), () => !!linha());
    await wait(visivel, "fechar a janela");
    if (limite >= 2) await passo(2, () => caixa(0)?.click(), () => marcada(0) && !!achar("Desfazer"));
    if (limite >= 3) await passo(3, () => caixa(1)?.click(), () => marcada(1));
    if (limite >= 4) await passo(4, () => caixa(0)?.click(), () => !marcada(0));
    if (limite >= 5) {
      await tocar(`${nome}: editar`);
      await wait(() => !!button("Arquivar"), "arquivar");
      await passo(5, () => button("Arquivar")?.click(), () => visivel() && arquivado());
    }
    if (limite >= 6) await passo(6, () => achar(`Desarquivar ${nome}`)?.click(), () => !!linha());
    await new Promise((ok) => setTimeout(ok, 200));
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
