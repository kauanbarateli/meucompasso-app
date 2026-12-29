import type { Page } from "@playwright/test";

export type Achado = { tipo: string; elemento: string; detalhe: string };

/** Examina os elementos renderizados, sem manter inventário de componentes. */
export async function auditarPagina(page: Page, seletor = "html"): Promise<Achado[]> {
  return page.evaluate((seletorRaiz) => {
    const raiz = document.querySelector(seletorRaiz);
    if (!raiz) return [{ tipo: "raiz", elemento: seletorRaiz, detalhe: "não encontrada" }];
    const achados: Achado[] = [];
    const elementos = [raiz, ...raiz.querySelectorAll("*")];
    const amostraFoco = document.createElement("span");
    amostraFoco.style.color = "var(--mc-controle-foco)";
    document.body.append(amostraFoco);
    const corFoco = getComputedStyle(amostraFoco).color;
    amostraFoco.remove();
    const id = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}`;
    const visivel = (el: Element) => {
      const estilo = getComputedStyle(el);
      const caixa = el.getBoundingClientRect();
      return (
        caixa.width > 0 &&
        caixa.height > 0 &&
        estilo.visibility !== "hidden" &&
        estilo.display !== "none"
      );
    };
    const lerCor = (cor: string): number[] => {
      // getComputedStyle devolve rgb() em bytes e color(srgb ...) em frações.
      // O alfa já é uma fração nos dois formatos.
      const escala = /^color\(\s*srgb\s/i.test(cor) ? 255 : 1;
      const [r = 0, g = 0, b = 0, alfa = 1] =
        cor.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
      const canal = (valor: number) => Math.min(255, Math.max(0, valor * escala));
      return [canal(r), canal(g), canal(b), alfa];
    };
    const sobre = (frente: number[], tras: number[]): number[] => {
      const alfa = frente[3] ?? 1;
      return [0, 1, 2].map((i) => (frente[i] ?? 0) * alfa + (tras[i] ?? 0) * (1 - alfa));
    };
    const fundo = (el: Element | null): number[] => {
      const camadas: number[][] = [];
      for (let atual = el; atual; atual = atual.parentElement)
        camadas.push(lerCor(getComputedStyle(atual).backgroundColor));
      return camadas.reverse().reduce((base, camada) => sobre(camada, base), [255, 255, 255]);
    };
    const opacidade = (el: Element): number => {
      let valor = 1;
      for (let atual: Element | null = el; atual; atual = atual.parentElement)
        valor *= Number(getComputedStyle(atual).opacity);
      return valor;
    };
    const luminancia = (cor: number[]) =>
      cor.slice(0, 3).reduce((total, canal, indice) => {
        const x = canal / 255;
        return (
          total +
          (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) *
            ([0.2126, 0.7152, 0.0722][indice] ?? 0)
        );
      }, 0);
    const razao = (frente: number[], tras: number[], alfa = 1) => {
      const cor = sobre(
        [frente[0] ?? 0, frente[1] ?? 0, frente[2] ?? 0, (frente[3] ?? 1) * alfa],
        tras,
      );
      const valores = [luminancia(cor), luminancia(tras)].sort((a, b) => b - a);
      return ((valores[0] ?? 0) + 0.05) / ((valores[1] ?? 0) + 0.05);
    };
    const registrar = (tipo: string, el: Element, detalhe: string) =>
      achados.push({ tipo, elemento: id(el), detalhe });
    const desabilitado = (el: Element) => Boolean(el.closest(":disabled"));
    const limite = (
      el: Element,
      cor: string,
      base: Element | null,
      minimo: number,
      tipo: string,
    ) => {
      const valor = razao(lerCor(cor), fundo(base), opacidade(el));
      if (valor < minimo) registrar(tipo, el, valor.toFixed(3));
    };
    const tempo = (valor: string) =>
      valor.split(",").some((parte) => {
        const texto = parte.trim();
        const numero = Number.parseFloat(texto);
        return Number.isFinite(numero) && numero > 0;
      });
    for (const el of elementos) {
      if (!visivel(el)) continue;
      const estilo = getComputedStyle(el);
      if (opacidade(el) < 0.5) registrar("opacidade", el, estilo.opacity);
      if (tempo(estilo.transitionDuration) || tempo(estilo.animationDuration))
        registrar("movimento", el, `${estilo.transitionDuration}/${estilo.animationDuration}`);
      const tag = el.tagName.toLowerCase();
      const papel = el.getAttribute("role") ?? "";
      const nativo =
        ["button", "input", "select", "textarea", "summary"].includes(tag) ||
        (tag === "a" && el.hasAttribute("href"));
      const interativo =
        nativo ||
        ["button", "checkbox", "link", "radio", "switch", "textbox", "combobox", "tab"].includes(
          papel,
        ) ||
        el.hasAttribute("tabindex");
      if (interativo && !desabilitado(el) && el instanceof HTMLElement && !el.closest("[inert]")) {
        const tituloSemPapel = /^h[1-6]$/.test(tag) && !el.hasAttribute("role");
        const destinoDeFoco = tituloSemPapel && el.getAttribute("tabindex") === "-1";
        const tituloNoTab = tituloSemPapel && el.getAttribute("tabindex") === "0";
        if (destinoDeFoco) {
          el.focus({ preventScroll: true });
          if (document.activeElement !== el) registrar("foco", el, "não recebe foco programático");
        } else if (tituloNoTab) registrar("foco", el, "título não interativo na ordem de Tab");
        else if (el.tabIndex < 0) registrar("foco", el, "fora da navegação por teclado");
        else {
          el.focus({ preventScroll: true });
          const foco = getComputedStyle(el);
          if (
            document.activeElement !== el ||
            Number.parseFloat(foco.outlineWidth) < 3 ||
            Number.parseFloat(foco.outlineOffset) < 1 ||
            foco.outlineStyle === "none" ||
            foco.outlineColor !== corFoco
          )
            registrar(
              "foco",
              el,
              `${foco.outlineWidth}/${foco.outlineOffset}/${foco.outlineColor}`,
            );
        }
        const escolhaEmLinha = tag === "select" && Boolean(el.closest(".campo--linha"));
        if (escolhaEmLinha) {
          const seta = el.parentElement?.querySelector("svg");
          if (!seta || !visivel(seta))
            registrar("contorno", el, "seta ausente na escolha em linha");
        }
        const precisaBorda =
          !escolhaEmLinha &&
          (["input", "select", "textarea"].includes(tag) ||
            ["checkbox", "radio", "switch", "textbox", "combobox"].includes(papel));
        const largura = Number.parseFloat(estilo.borderTopWidth);
        const borda = lerCor(estilo.borderTopColor);
        if (precisaBorda && (largura <= 0 || estilo.borderTopStyle === "none"))
          registrar("contorno", el, "borda ausente");
        else if (largura > 0 && estilo.borderTopStyle !== "none" && (borda[3] ?? 1) > 0)
          limite(el, estilo.borderTopColor, el.parentElement, 3, "contorno");
      }
      if (
        !desabilitado(el) &&
        (tag === "input" || tag === "textarea") &&
        el.hasAttribute("placeholder")
      )
        limite(el, getComputedStyle(el, "::placeholder").color, el, 4.5, "texto");
      if (
        !desabilitado(el) &&
        (tag === "input" || tag === "textarea" || tag === "select") &&
        !["checkbox", "radio"].includes(el.getAttribute("type") ?? "")
      )
        limite(el, estilo.color, el, 4.5, "texto");
      if (tag === "svg" && !desabilitado(el)) {
        const pai = el.parentElement;
        const anterior = pai?.previousElementSibling;
        const sobreposto =
          anterior && visivel(anterior) && getComputedStyle(pai as Element).position === "absolute"
            ? anterior
            : null;
        limite(el, estilo.color, sobreposto ?? el, 3, "ícone");
      }
    }
    const textos = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    while (textos.nextNode()) {
      const no = textos.currentNode;
      const pai = no.parentElement;
      if (!no.textContent?.trim() || !pai || !visivel(pai) || desabilitado(pai)) continue;
      const estilo = getComputedStyle(pai);
      if (estilo.clipPath !== "none" && pai.getBoundingClientRect().width <= 1) continue;
      limite(pai, estilo.color, pai, 4.5, "texto");
    }
    return achados;
  }, seletor);
}
