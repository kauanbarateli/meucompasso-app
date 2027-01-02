// Executado exclusivamente pelo WebKit da prova, com marcadores de etapa, sem imprimir entradas.
/** @typedef {{id:string,title:string,version:number,source?:{id:string,outdated?:boolean}}} ImportedTask */
/** @typedef {{id:string,kind:string,loaded_at?:string,version:number,selected:boolean}} CatalogRow */
/** @param {string} mode @param {string} pendingID */
async function _verifyClickUp(mode, pendingID) {
  const port = Reflect.get(window, "webkit").messageHandlers;
  /** @param {string} name */
  const log = (name) => port.prova.postMessage(name);
  /** @param {number} ms */
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  /** @param {string} s */
  const one = (s) => /** @type {HTMLElement|null} */ (document.querySelector(s));
  /** @param {unknown} condition @param {string} name */
  const check = (condition, name) => {
    if (!condition) throw Error(name);
  };
  /** @template T @param {string} name @param {() => T|Promise<T>} test @param {number} [ms] */
  const until = async (name, test, ms = 15000) => {
    const start = Date.now();
    do {
      const result = await test();
      if (result) return result;
      await wait(90);
    } while (Date.now() - start < ms);
    throw Error(name);
  };
  const marker = "Fixture_";
  /** @param {unknown} value */
  const safe = (value) => check(!JSON.stringify(value ?? "").includes(marker), "marcador indevido");
  const audit = () => {
    safe([
      location.href,
      history.state,
      document.documentElement.outerHTML,
      ...Array.from(document.querySelectorAll("input, textarea"), (el) => Reflect.get(el, "value")),
    ]);
  };
  /** @param {string} name */
  const shot = async (name) => {
    await wait(350);
    audit();
    log(`foto ${name}`);
    await wait(700);
  };
  /** @param {string} id */
  const menu = async (id) => (await until("menu", () => one(`a[href="#${id}"]`))).click();
  /** @param {string} name */
  const button = async (name) =>
    (
      await until(`botão ${name}`, () =>
        Array.from(document.querySelectorAll("button")).find(
          (b) =>
            !b.disabled &&
            b.getClientRects().length &&
            (b.getAttribute("aria-label") || b.textContent.trim()) === name,
        ),
      )
    ).click();
  const { dados, send, ids } = await until("porta", () => Reflect.get(window, "cuTrial"));
  /** @param {string} name @param {Record<string,string>} [input] */
  const read = async (name, input) => {
    const data = await dados.consultar(name, input);
    safe(data);
    return data;
  };
  /** @param {string} name @param {Record<string,unknown>} values */
  const create = (name, values) =>
    send(
      name,
      ids.novo(),
      null,
      Object.fromEntries(Object.entries(values).map(([k, next]) => [k, { next }])),
    );
  const account = async () => (await read("contasConectadas")).conexoes[0];
  const tasks = async () => {
    /** @type {ImportedTask[]} */
    const items = (await read("listaDeTarefas")).tarefas;
    return items.filter((t) => t.source?.id === "clickup");
  };
  /** @param {string} name */
  const target = async (name) =>
    until("tarefa", async () => (await tasks()).find((t) => t.title === name));
  /** @returns {Promise<{itens: CatalogRow[],cargas: unknown[], descobrindo:boolean,esperando:boolean}>} */
  const catalog = async () => read("catalogoClickUp", { conexao: (await account()).id });
  const loaded = async () => {
    const data = await catalog();
    return (
      !data.descobrindo &&
      !data.cargas.length &&
      data.itens.some((i) => i.kind === "workspace" && i.loaded_at)
    );
  };
  const queue = async () => {
    const response = await port.localNotifications.postMessage("proof");
    safe(response);
    return response.rows;
  };
  const search = async () => {
    /** @type {{grupos: {itens: unknown[]}[]}} */
    const result = await read("buscar", { termo: "Cartografia" });
    return result.grupos.flatMap((group) => group.itens);
  };
  /** @param {string} id */
  const detail = (id) => read("detalheDaOperacao", { id });
  /** @param {string} id @param {string} kind @param {string} [status] */
  const confirm = async (id, kind, status = "done") => {
    const item = await until(`proposta ${kind}`, async () => {
      const op = await detail(id);
      return op.status === "proposed" && op.seal && op;
    });
    await dados.aguardarClickUp();
    await wait(200);
    log(`confirmar ${kind}`);
    await send("confirmarOperacao", id, item.version, {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: item.seal, next: item.seal },
      expired: { seen: false, next: false },
    });
    await until(`resultado ${kind}`, async () => {
      const op = await detail(id);
      if (["refused", "manual_review"].includes(op.status))
        throw Error(`recusa ${kind} ${op.reason}`);
      return op.status === status;
    });
    log(`${kind} ${status}`);
  };
  /** @param {string} name */
  const edit = async (name) => {
    const task = await target(name);
    await send("conferirTarefaClickUp", task.id, task.version, {
      check: { seen: null, next: { requested: true } },
    });
    await until(
      "conferir origem",
      async () => (await read("alteracaoClickUp", { tarefa: task.id })).lida,
    );
    return create("proporAlteracaoClickUp", { task_id: task.id, status: "complete" });
  };
  const comment = async () => {
    const task = await target("Cartografia");
    const people = await read("pessoasComentarioClickUp", { tarefa: task.id });
    return create("proporComentarioClickUp", {
      task_id: task.id,
      text: "Traçado revisto",
      notify_all: false,
      responsaveis_avisados: people.responsaveis ?? null,
      acompanhantes_avisados: people.acompanhantes ?? null,
    });
  };
  try {
    await until("tarefas", () => one(".tarefas-locais"));
    if (mode === "cuStart") {
      await create("criarTarefa", { title: "Guardar o mapa", description: "", due_on: null });
      await menu("ajustes");
      await button("ClickUp");
      /** @param {string} suffix */
      const paste = async (suffix) => {
        const field = await until("campo da chave", () => one("#cu-key:enabled"));
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", {
          value: { getData: () => `pk_${marker}${suffix}` },
        });
        field.dispatchEvent(event);
        check(
          event.defaultPrevented && field instanceof HTMLInputElement && !field.value,
          "campo retido",
        );
        audit();
      };
      check(!(await account()), "conta inicial");
      for (const [suffix, hint, shotName] of /** @type {const} */ ([
        ["Invalid", "recusou", "recusada"],
        ["Offline", "Sem internet", "sem-rede"],
      ])) {
        await paste(suffix);
        await until(`recusa ${shotName}`, () =>
          one(".cu-key [role=alert]")?.textContent.includes(hint),
        );
        check(!(await account()), "conta recusada");
        await shot(shotName);
      }
      log("ligar");
      await paste("Origin_101");
      await until("conta ligada", account);
      await until("limite", async () => (await catalog()).esperando);
      await shot("limite");
      await until("carga vazia", loaded);
      check((await tasks()).length === 0, "zero");
      await until("vazia na janela", () =>
        one(".cu-state")?.textContent.includes("Nenhuma tarefa atribuída"),
      );
      await shot("sem-tarefas");
    } else if (mode === "cuRestored") {
      await until("sem chave", async () => (await account())?.situacao === "precisa_reconectar");
      const items = await tasks();
      check(
        items.length >= 99 &&
          items.some((i) => i.title === "Cartografia") &&
          items.every((i) => i.source?.outdated),
        "tarefas restauradas",
      );
      check(pendingID && (await detail(pendingID)).status === "proposed", "confirmação restaurada");
      await menu("ajustes");
      await button("ClickUp");
      await shot("restaurada");
    } else {
      await until(
        "carga da conta",
        async () =>
          (await tasks()).length >= (mode === "cuDisconnect" ? 99 : 101) && (await loaded()),
      );
      await dados.aguardarClickUp();
      log(`tarefas em aberto ${(await tasks()).length}`);
      if (mode === "cuLoad" || mode === "cuFilter") {
        // A permissão simulada do sistema não ativa a preferência dentro do app.
        check((await port.localNotifications.postMessage("enable")) === "on", "ativação simulada");
        await window.flushNotices?.();
      }
      if (mode === "cuLoad") {
        check(
          (await tasks()).length === 101 && (await search()).length === 1,
          "101 na lista, uma na busca",
        );
        const item = await target("Cartografia");
        await send("marcarAviso", item.id, null, {
          item_type: { next: "tarefa" },
          lead: { next: "na_hora" },
          hour: { next: "15:00" },
        });
        await window.flushNotices?.();
        await until("primeiro aviso", async () => (await queue()).length === 1);
        await shot("tarefas");
        log("101 tarefas, uma ocorrência na busca e na fila");
      } else if (mode === "cuFilter") {
        await until("fila reaberta", async () => (await queue()).length === 1);
        await menu("ajustes");
        await button("ClickUp");
        await until("total na janela", () =>
          one(".cu-state")?.textContent.startsWith("101 tarefas"),
        );
        await shot("antes-do-filtro");
        for (const selected of [false, true]) {
          const list = (await catalog()).itens.find((i) => i.kind === "list");
          if (!list) throw Error("lista");
          await send("escolherListaClickUp", list.id, list.version, {
            selected: { seen: list.selected, next: selected },
          });
          const expected = selected ? 1 : 0;
          await until("filtro na fila", async () => (await queue()).length === expected);
          check((await search()).length === expected, "filtro na busca");
          await until("seleção na janela", () =>
            one(".cu-state")?.textContent.startsWith(
              selected ? "101 tarefas" : "Escolha as listas",
            ),
          );
          if (!selected) await shot("sem-listas");
          log(`lista, busca e fila ${expected}`);
        }
      } else if (mode === "cuWrite") {
        await confirm(await edit("Roteiro 2"), "alterar");
        await confirm(await comment(), "comentar");
        const list = (await read("destinosCriacaoClickUp")).listas[0].id;
        const config = await read("configuracaoCriacaoClickUp", { lista: list });
        const proposal = await create("proporCriacaoClickUp", {
          list_id: list,
          title: "Nova rota",
          description: "Rascunho",
          assignees: [],
          due_on: null,
          fields: [],
          acompanhantes_avisados: config.acompanhantes ?? null,
          responsaveis_da_lista: config.responsaveisDaLista ?? null,
        });
        await confirm(proposal, "criar");
        const id = await edit("Roteiro 3");
        await confirm(id, "perder", "uncertain");
        await until(
          "conferência após perda",
          async () => (await detail(id)).status === "done",
          82000,
        );
        log("perda conferida");
        await dados.aguardarClickUp();
        const unapproved = await comment();
        check((await detail(unapproved)).status === "proposed", "nova proposta");
        log(`pendente ${unapproved}`);
      } else if (mode === "cuDisconnect") {
        const a = await account();
        await send("desconectarServico", a.id, a.version, {
          connected: { seen: true, next: false },
        });
        check(
          !(await account()) &&
            (await tasks()).length >= 99 &&
            (await tasks()).every((i) => i.source?.outdated),
          "desconectar",
        );
        const answer = await port.clickUp.postMessage({
          action: "pedir",
          conta: "101",
          pedido: { metodo: "GET", caminho: "/api/v2/user", corpo: null },
        });
        check(answer.situacao === "sem_chave", "chave não apagada");
        log("desligado sem chave");
      }
    }
    await dados.aguardarClickUp();
    audit();
    return true;
  } catch (error) {
    const detail =
      error instanceof Error ? String("codigo" in error ? error.codigo : error.message) : "etapa";
    if (!detail.includes(marker) && /^[\p{L}\p{N} ,_-]{1,80}$/u.test(detail))
      log(`falha ${detail}`);
    return false;
  }
}
