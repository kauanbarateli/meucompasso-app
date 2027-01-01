import { flushSync } from "react-dom";

export function movimentoReduzido() {
  return (
    document.documentElement.hasAttribute("data-mc-reduzir-movimento") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

let interromper: (() => void) | undefined;

/**
 * Uma foto de View Transitions cobre o destino até acabar, mesmo com pointer-events: none.
 * Anime o próprio conteúdo. A navegação seguinte interrompe a saída anterior sem esperar.
 */
export function trocarPagina(clique: number, ir: () => void) {
  interromper?.();
  const content = document.getElementById("conteudo");
  if (!clique || movimentoReduzido() || !content || content.inert || document.hidden) {
    ir();
    return;
  }

  const root = document.documentElement;
  function stop() {
    if (interromper !== stop) return;
    interromper = undefined;
    if (root.dataset.mcTroca === "saida" && content) content.inert = false;
    delete root.dataset.mcTroca;
    document.removeEventListener("pointerdown", interrupt, true);
    document.removeEventListener("keydown", finishOnKey, true);
    window.removeEventListener("popstate", stop);
  }
  function finishOnKey() {
    // A tecla encerra o efeito, mas preserva o destino já escolhido no menu.
    const pending = root.dataset.mcTroca === "saida";
    stop();
    if (pending) flushSync(ir);
  }
  function interrupt(event: PointerEvent) {
    // Uma nova escolha cancela a anterior. Dentro da página, preserve o alvo até soltar.
    if (event.target instanceof Element && event.target.closest("a[href]")) stop();
  }
  function phase(name: string, next: () => void) {
    const animation = content
      ?.getAnimations()
      .find((effect) => effect instanceof CSSAnimation && effect.animationName === name);
    if (!animation) next();
    else void animation.finished.then(next, next);
  }
  interromper = stop;
  document.addEventListener("pointerdown", interrupt, true);
  document.addEventListener("keydown", finishOnKey, true);
  window.addEventListener("popstate", stop);
  // O Painel e a Biblioteca têm um botão "Registrar leitura". O que sai não deve
  // receber a ação destinada ao que chega. O menu continua disponível.
  content.inert = true;
  root.dataset.mcTroca = "saida";
  phase("sair-pagina", () => {
    if (interromper !== stop) return;
    content.inert = false;
    root.dataset.mcTroca = "entrada";
    flushSync(ir);
    phase("entrar-pagina", stop);
  });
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
