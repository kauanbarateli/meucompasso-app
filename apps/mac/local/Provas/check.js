/** @typedef {{ id:string, valor:{index:number} }} Row */
/** @typedef {{ok:boolean, data:{revisao:string, linhas: Row[]}, error?:{code:string}}} Reply */
/**
 * @param {string} mode
 * @param {string} port
 */
const _check = async (mode, port) => {
  // Corpo de callAsyncJavaScript em compilações exclusivas do Mac descartável.
  /** @param {() => boolean} condition @param {string} step */
  const wait = async (condition, step) => {
    for (let i = 0; i < 400; i++) {
      if (condition()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw Error(document.querySelector('[role="alert"]')?.textContent ?? step);
  };
  /** @param {unknown} ok @param {string} step */
  const assert = (ok, step) => {
    if (!ok) throw Error(step);
  };
  const text = () => document.querySelector('[role="status"]')?.textContent;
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
  if (mode === "first") {
    await wait(() => text() === "Nenhum exemplo salvo.", "primeira leitura");
    const button = document.querySelector("button");
    if (!button) throw Error("falta botão de gravar");
    button.click();
  }
  await wait(() => text() === "Regar a samambaia", "exemplo reaberto");
  const snapshot = (await read()).data;
  assert(snapshot?.revisao, "revisão");
  // O exemplo é uma tarefa de verdade: passou pelo executor e deixou o recibo na mesma gravação.
  for (const type of ["tarefa", "recibo"])
    assert(
      snapshot.linhas.some((line) => line.id.startsWith(`copia.${type}~`)),
      `linha de ${type}`,
    );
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
