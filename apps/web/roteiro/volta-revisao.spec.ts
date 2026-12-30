import { expect, test } from "@playwright/test";

for (const caso of [
  { nome: "cópia pronta", situacao: null, titulo: "Disponível sem internet" },
  {
    nome: "recarga recusada",
    situacao: { situacao: "carregando", aviso: "copia_perdida" },
    titulo: "A cópia deste Mac foi perdida",
  },
  {
    nome: "chave bloqueada",
    situacao: { situacao: "chave_bloqueada" },
    titulo: "O macOS bloqueou a chave da cópia",
  },
  {
    nome: "disco cheio",
    situacao: { situacao: "sem_espaco" },
    titulo: "Sem espaço no Mac",
  },
]) {
  test(`o Mac lê a cópia e percebe a rede voltar sozinho com ${caso.nome}`, async ({ browser, baseURL }) => {
    test.setTimeout(280_000);
    const linhas: string[] = [];
    for (let vez = 1; vez <= 10; vez++) {
    const contexto = await browser.newContext({ ...(baseURL && { baseURL }) });
    const page = await contexto.newPage();
    await page.clock.install();
    if (caso.situacao) {
      await page.addInitScript((situacao) => {
        let instalada: unknown;
        Object.defineProperty(window, "webkit", {
          configurable: true,
          get: () => instalada,
          set: (valor: {
            messageHandlers: { ponte: { postMessage: (pedido: unknown) => Promise<unknown> } };
          }) => {
            instalada = valor;
            const ponte = valor.messageHandlers.ponte;
            const original = ponte.postMessage;
            ponte.postMessage = (pedido: unknown) => {
              const mensagem = pedido as { type: string; action: string };
              if (mensagem.type === "copia" && window.ponteSimulada.semInternet) {
                if (mensagem.action === "situacao") {
                  return Promise.resolve({ contract: "ponte-mac/v1", ok: true, data: situacao });
                }
                return Promise.resolve({
                  contract: "ponte-mac/v1",
                  ok: false,
                  error: { code: "sem_internet", message: "Sem internet." },
                });
              }
              return original(pedido);
            };
          },
        });
      }, caso.situacao);
    }
    await page.goto("/?semInternet=sim&hora=2026-03-16T14:00:00.000Z");
    await expect(page.getByText(caso.titulo, { exact: true })).toBeVisible();
    await page.evaluate(() => {
      window.ponteSimulada.semInternet = false;
    });

    await page.clock.runFor(4_000);

    const t0 = Date.now();
    const botao = page.getByRole("button", { name: "Adicionar tarefa" }).first();
    const estado = () =>
      page.evaluate(() => ({
        relogio: Date.now(),
        espera: document.querySelector(".painel-espera")?.textContent ?? "-",
        painel: (document.querySelector(".painel")?.textContent ?? "nenhum").slice(0, 40),
        aviso: (document.querySelector(".casca-situacao")?.textContent ?? "-").slice(0, 60),
        ultimos: window.ponteSimulada.pedidos.slice(-4).join(","),
        total: window.ponteSimulada.pedidos.length,
      }));
    const ok = await expect(botao).toBeEnabled({ timeout: 5_000 }).then(() => true, () => false);
    if (ok) linhas.push(`ok ${Date.now() - t0}ms`);
    else {
      const e1 = await estado();
      const real = await expect(botao).toBeEnabled({ timeout: 6_000 }).then(() => true, () => false);
      const e2 = await estado();
      await page.clock.runFor(1_000);
      const curto = await expect(botao).toBeEnabled({ timeout: 2_000 }).then(() => true, () => false);
      await page.clock.runFor(35_000);
      const longo = await expect(botao).toBeEnabled({ timeout: 2_000 }).then(() => true, () => false);
      linhas.push(`PRESO ${JSON.stringify(e1)} mais6s=${real} relogioAndou=${e2.relogio - e1.relogio} pedidos=${e2.total - e1.total} mais1s=${curto} mais35s=${longo}`);
    }
    await contexto.close();
    }
    throw new Error(`DIAGNOSTICO ${linhas.join(" | ")}`);
  });
}
