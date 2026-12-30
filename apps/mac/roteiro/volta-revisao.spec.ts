/** A volta da rede no Mac: o Painel é o mesmo de antes, e em quanto tempo o botão responde? A falha é de propósito. */
import { expect, test } from "@playwright/test";

type Ponte = { ponteSimulada: { semInternet: boolean; pedidosDeRede?: string[]; consultas?: string[] } };
for (const relogio of ["falso", "real"] as const)
  for (const disco of [false, true])
    test(`volta da rede relogio ${relogio} disco cheio ${disco}`, async ({ browser, baseURL }) => {
      test.setTimeout(240_000);
      const linhas: string[] = [];
      for (let vez = 1; vez <= 6; vez++) {
        const contexto = await browser.newContext({ ...(baseURL && { baseURL }), viewport: { width: 1440, height: 900 } });
        const page = await contexto.newPage();
        if (relogio === "falso") await page.clock.install();
        if (disco)
          await page.addInitScript(() => {
            let instalada: unknown;
            Object.defineProperty(window, "webkit", {
              configurable: true,
              get: () => instalada,
              set: (valor: { messageHandlers: { ponte: { postMessage: (p: unknown) => Promise<unknown> } } }) => {
                instalada = valor;
                const ponte = valor.messageHandlers.ponte;
                const original = ponte.postMessage;
                ponte.postMessage = (pedido: unknown) => {
                  const m = pedido as { type: string; action: string };
                  if (m.type === "copia" && (window as unknown as Ponte).ponteSimulada.semInternet)
                    return Promise.resolve(
                      m.action === "situacao"
                        ? { contract: "ponte-mac/v1", ok: true, data: { situacao: "sem_espaco" } }
                        : { contract: "ponte-mac/v1", ok: false, error: { code: "sem_internet", message: "Sem internet." } },
                    );
                  return original(pedido);
                };
              },
            });
          });
        await page.goto("/?semInternet=sim&consumo=sim&hora=2026-03-16T14:00:00.000Z");
        await expect(page.getByText(disco ? "Sem espaço no Mac" : "Disponível sem internet", { exact: true })).toBeVisible();
        await page.locator(".painel").first().waitFor({ state: "attached" });
        await page.evaluate(() => {
          const g = window as unknown as { nos: Set<Element>; esperas: string[] };
          g.nos = new Set(document.querySelectorAll(".painel"));
          g.esperas = [];
          new MutationObserver(() => {
            for (const n of document.querySelectorAll(".painel")) g.nos.add(n);
            const e = document.querySelector(".painel-espera")?.textContent ?? "-";
            if (g.esperas.at(-1) !== e) g.esperas.push(e);
          }).observe(document, { childList: true, subtree: true, characterData: true });
          (window as unknown as Ponte).ponteSimulada.semInternet = false;
        });
        const t0 = Date.now();
        if (relogio === "falso") await page.clock.runFor(4_000);
        else await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        const botao = page.getByRole("button", { name: "Adicionar tarefa" }).first();
        const ok = await expect(botao).toBeEnabled({ timeout: 12_000 }).then(() => true, () => false);
        const f = await page.evaluate(() => {
          const g = window as unknown as { nos: Set<Element>; esperas: string[] };
          return {
            nos: g.nos.size,
            esperas: g.esperas.join(">"),
            painel: curto(document.querySelector(".painel")?.textContent),
            topo: curto(document.querySelector(".painel-controles-topo")?.textContent),
          };
          function curto(t?: string | null) {
            return (t ?? "nenhum").slice(0, 45);
          }
        });
        linhas.push(`${ok ? "" : "PRESO "}${Date.now() - t0}ms paineis ${f.nos} [${f.esperas}]${ok ? "" : ` painel=${f.painel} topo=${f.topo}`}`);
        await contexto.close();
      }
      throw new Error(`DIAGNOSTICO ${linhas.join(" | ")}`);
    });
