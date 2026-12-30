import type { Page, Request } from "@playwright/test";

/** Remove endereço completo e dados de autenticação dos diagnósticos sintéticos. */
export function limparDiagnostico(texto: string): string {
  return texto
    .replace(/https?:\/\/[^\s)]+/gi, "[endereço]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[e-mail]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [oculto]")
    .trim();
}

/** Observa desde antes da navegação, inclusive pedidos que começaram antes da espera. */
export function observarPagina(page: Page, registrar: (mensagem: string) => void) {
  const pedidos = new Map<Request, number>();
  const caminho = () => {
    try {
      return new URL(page.url()).pathname;
    } catch {
      return "página inicial";
    }
  };
  page.on("request", (pedido) => {
    if (new URL(pedido.url()).pathname.startsWith("/api/")) pedidos.set(pedido, Date.now());
  });
  page.on("requestfinished", (pedido) => pedidos.delete(pedido));
  page.on("requestfailed", (pedido) => pedidos.delete(pedido));
  page.on("console", (mensagem) => {
    if (mensagem.type() === "error" || mensagem.type() === "warning")
      registrar(`console · ${caminho()} · ${limparDiagnostico(mensagem.text())}`);
  });
  page.on("pageerror", (erro) =>
    registrar(`pageerror · ${caminho()} · ${limparDiagnostico(erro.message)}`),
  );

  return {
    async aguardarPronta() {
      const inicio = Date.now();
      let quietaDesde: number | undefined;
      let carregando: string[] = [];
      while (Date.now() - inicio < 15_000) {
        carregando = await page.evaluate(() => {
          const visivel = (elemento: Element) => {
            const estilo = getComputedStyle(elemento);
            return (
              estilo.display !== "none" &&
              estilo.visibility !== "hidden" &&
              elemento.getClientRects().length > 0
            );
          };
          const esperas = Array.from(
            document.querySelectorAll(
              '[role="progressbar"]:not([aria-valuenow]), progress:not([value]), [aria-busy="true"]',
            ),
          )
            .filter(visivel)
            .map((elemento) => elemento.getAttribute("aria-label") || "barra de espera");
          const textos = Array.from(document.querySelectorAll("body *"))
            .filter((elemento) => elemento.children.length === 0 && visivel(elemento))
            .map((elemento) => elemento.textContent?.trim() ?? "")
            .filter((texto) => /^(carregando|conferindo)(?:\b|…|\.\.\.)/i.test(texto));
          return [...new Set([...esperas, ...textos])];
        });
        if (!pedidos.size && !carregando.length) {
          quietaDesde ??= Date.now();
          if (Date.now() - quietaDesde >= 400) return;
        } else quietaDesde = undefined;
        await page.waitForTimeout(200);
      }
      const agora = Date.now();
      for (const [pedido, desde] of pedidos)
        registrar(
          `espera · ${caminho()} · ${pedido.method()} ${new URL(pedido.url()).pathname} · ${((agora - desde) / 1000).toFixed(1)} s`,
        );
      for (const texto of carregando)
        registrar(
          `espera · ${caminho()} · indicador visível: ${limparDiagnostico(texto)} · 15 s de espera`,
        );
    },
    async lerPainelDoNext() {
      const portal = page.locator("nextjs-portal");
      const abrir = portal.locator("[data-issues-open]").first();
      if (!(await abrir.isVisible().catch(() => false))) return;
      let painelAberto = false;
      try {
        await abrir.click({ timeout: 1_000 });
        const painel = portal.locator("[data-nextjs-dialog]").first();
        await painel.waitFor({ state: "visible", timeout: 1_000 });
        painelAberto = true;
        const texto = limparDiagnostico(await painel.innerText());
        if (texto) registrar(`painel Next · ${caminho()} · ${texto}`);
      } catch (erro) {
        registrar(
          `painel Next · ${caminho()} · não foi possível ler o detalhe: ${limparDiagnostico(String(erro).split("\n")[0] ?? "falha")}`,
        );
      } finally {
        if (painelAberto) {
          await page.keyboard.press("Escape").catch(() => {});
          const fechar = portal.getByRole("button", { name: "Close devtools panel" });
          if (await fechar.isVisible().catch(() => false))
            await fechar.click({ timeout: 500 }).catch(() => {});
        }
      }
    },
  };
}
