import { flushSync } from "react-dom";

export function movimentoReduzido() {
  return (
    document.documentElement.hasAttribute("data-mc-reduzir-movimento") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

let interromper: (() => void) | undefined;

/** Só o conteúdo participa da foto. Uma segunda escolha pode chegar antes do primeiro quadro. */
export function trocarPagina(clique: number, ir: () => void) {
  interromper?.();
  if (!clique || movimentoReduzido() || !document.startViewTransition || document.hidden) {
    ir();
    return;
  }

  const raiz = document.documentElement;
  raiz.dataset.mcTroca = "";
  let pendente = true;
  function atualizar() {
    if (!pendente) return;
    pendente = false;
    // Só a origem é uma imagem. A página que chega já deve receber o próximo clique.
    raiz.dataset.mcEntrada = "";
    flushSync(ir);
  }
  // A captura do documento inteiro pode desviar o segundo pointerdown para <html>.
  // Onde disponível, limitar a captura ao conteúdo deixa os links fora dela.
  const content = document.getElementById("conteudo") as
    | (HTMLElement & { startViewTransition?: (update: () => void) => ViewTransition })
    | null;
  const scoped = typeof content?.startViewTransition === "function";
  if (scoped) raiz.dataset.mcTroca = "conteudo";
  const troca =
    content?.startViewTransition?.(atualizar) ?? document.startViewTransition(atualizar);
  const encerrar = () => {
    if (interromper !== parar) return;
    interromper = undefined;
    delete raiz.dataset.mcTroca;
    delete raiz.dataset.mcEntrada;
    document.removeEventListener("keydown", parar, true);
    document.removeEventListener("pointerdown", parar, true);
    window.removeEventListener("popstate", parar);
  };
  function parar(event?: Event) {
    if (
      event &&
      event.type !== "popstate" &&
      !(event.target instanceof Element && event.target.closest("a[href]"))
    )
      atualizar();
    pendente = false;
    troca.skipTransition();
    encerrar();
  }
  interromper = parar;
  document.addEventListener("pointerdown", parar, true);
  document.addEventListener("keydown", parar, true);
  window.addEventListener("popstate", parar);
  void troca.ready.catch(() => {}); // Interromper antes da captura é uma saída normal.
  void troca.finished.then(() => {
    if (interromper !== parar) return;
    const entrada = content
      ?.getAnimations()
      .find((a) => a instanceof CSSAnimation && a.animationName === "entrar-pagina");
    if (entrada) void entrada.finished.then(encerrar, encerrar);
    else encerrar();
  }, encerrar);
}

export function allowsMotion() {
  return !document.documentElement.hasAttribute("data-mc-teclado") && !movimentoReduzido();
}

const effects = new Set<Animation>();
export function motionTiming() {
  const css = getComputedStyle(document.documentElement);
  const read = (key: string) => css.getPropertyValue(`--mc-${key}`).trim();
  // O CSS otimizado pode expressar 180ms como .18s.
  function milliseconds(key: string) {
    const value = read(key);
    return Math.round(Number.parseFloat(value) * (value.endsWith("ms") ? 1 : 1000));
  }
  return {
    duration: milliseconds("duracao-retorno"),
    profile: milliseconds("duracao-dialogo"),
    step: milliseconds("intervalo-blocos"),
    reserve: milliseconds("reserva-blocos"),
    distance: parseFloat(read("space-6")),
    easing: read("curva-padrao"),
    scale: read("escala-pressionado"),
  };
}

export function play(node: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
  const animation = node.animate(frames, options);
  effects.add(animation);
  const clear = () => effects.delete(animation);
  void animation.finished.then(clear, clear);
  return animation;
}

// O efeito nunca mantém um controle no documento nem captura o próximo gesto.
function accent(
  host: Element,
  rect: DOMRect,
  name: string,
  frames: Keyframe[],
  options: KeyframeAnimationOptions,
) {
  const layer = document.createElement("div");
  layer.className = name;
  layer.inert = true;
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  host.append(layer);
  const remove = () => layer.remove();
  void play(layer, frames, options).finished.then(remove, remove);
}

/** A janela nativa devolve o foco imediatamente. Só sua superfície termina de desaparecer. */
export function watchDialog(dialog: HTMLDialogElement) {
  let bounds: DOMRect | undefined;
  function measure() {
    if (!dialog.open || !dialog.offsetWidth) return;
    bounds = new DOMRect(
      dialog.offsetLeft,
      dialog.offsetTop,
      dialog.offsetWidth,
      dialog.offsetHeight,
    );
  }
  function close() {
    if (!bounds || !allowsMotion() || document.querySelector("dialog[open]")) return;
    const timing = motionTiming();
    accent(
      document.body,
      bounds,
      "saida-dialogo",
      [
        { opacity: 0.55, transform: "none" },
        { opacity: 0, transform: `scale(${timing.scale})` },
      ],
      { duration: timing.duration, easing: timing.easing },
    );
    bounds = undefined;
  }
  const observer = new ResizeObserver(measure);
  observer.observe(dialog);
  const toggle = new MutationObserver(() => {
    // O primeiro clique depois de Enter não deve repetir a abertura.
    dialog.toggleAttribute("data-sem-entrada", dialog.open && !allowsMotion());
    if (dialog.open) measure();
    else close();
  });
  toggle.observe(dialog, { attributeFilter: ["open"] });
  return () => {
    toggle.disconnect();
    observer.disconnect();
  };
}

export function followInput() {
  const root = document.documentElement;
  const stop = () => {
    for (const effect of effects) effect.cancel();
  };
  function keyboard() {
    root.dataset.mcTeclado = "";
    stop();
  }
  function pointer() {
    delete root.dataset.mcTeclado;
  }
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", stop);
  const observer = new MutationObserver(stop);
  observer.observe(root, { attributeFilter: ["data-mc-reduzir-movimento"] });
  document.addEventListener("keydown", keyboard, true);
  document.addEventListener("pointerdown", pointer, true);

  return () => {
    stop();
    pointer();
    observer.disconnect();
    media.removeEventListener("change", stop);
    document.removeEventListener("keydown", keyboard, true);
    document.removeEventListener("pointerdown", pointer, true);
  };
}

export function celebrateCompletion(input: HTMLInputElement) {
  if (!input.checked || !allowsMotion()) return;
  const timing = motionTiming();
  accent(
    input.closest("dialog") ?? document.body,
    input.getBoundingClientRect(),
    "tarefa-concluida",
    [
      { opacity: 1, transform: "scale(1)" },
      { opacity: 0, transform: "scale(1.9)" },
    ],
    { duration: timing.profile, easing: timing.easing },
  );
}
