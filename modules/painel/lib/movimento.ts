import { allowsMotion, motionTiming, play } from "@app/ui/movimento";
import { useLayoutEffect, useRef } from "react";

const presented = new WeakSet<Document>();
type Point = { x: number; y: number };

// Posições de layout, independentes da rolagem e da animação ainda em curso.
function position(node: HTMLElement) {
  let x = 0,
    y = 0;
  for (
    let current: HTMLElement | null = node;
    current;
    current = current.offsetParent as HTMLElement | null
  ) {
    x += current.offsetLeft;
    y += current.offsetTop;
  }
  return { x, y };
}

export function useBlockMotion(layout: string, waiting: boolean) {
  const grid = useRef<HTMLDivElement>(null);
  const previous = useRef<{ layout: string; points: Map<string, Point> } | null>(null);
  useLayoutEffect(() => {
    const container = grid.current;
    if (waiting || !container) return;
    const mode = location.hash.slice(1);
    if (mode === "sem-hook") return;
    const defer = !previous.current && (mode === "medida-adiada" || mode === "sem-efeito");
    const nodes = [...container.querySelectorAll<HTMLElement>("[data-bloco]")];
    const blocks = defer ? nodes : nodes.filter((node) => node.offsetWidth);

    if (!blocks.length) return;
    const before = previous.current;
    const points = new Map<string, Point>();
    function measure() {
      for (const node of blocks) points.set(node.dataset.bloco ?? "", position(node));
    }
    if (!defer) measure();
    previous.current = { layout, points };
    const observer = new ResizeObserver(measure);
    for (const node of blocks) observer.observe(node);
    const main = container.closest("main");
    const first = !presented.has(document);
    const timing = motionTiming();
    // A ordem já é a do perfil. Enquanto chega o aviso da conta ou a medida
    // dos primeiros cartões, preserve a grade e seu espaço. Não espere a rede lenta.
    const loading = () =>
      main?.querySelector(
        '.conta-email-espera,.painel-topo[aria-busy="true"],.painel-blocos .esqueleto',
      );
    const changes = new MutationObserver(() => {
      if (!loading()) enter();
    });
    let deadline: number | undefined;
    function clear() {
      changes.disconnect();
      window.clearTimeout(deadline);
      container?.removeAttribute("data-reserva");
    }
    function enter() {
      clear();
      presented.add(document);
      if (!allowsMotion() || (!first && (!before || before.layout === layout))) return;
      if (!defer) measure();
      if (mode === "sem-efeito") return;
      const header = main?.querySelector<HTMLElement>(".painel-cabecalho");
      const order = first && header ? [header, ...blocks] : blocks;
      for (const [index, node] of order.entries()) {
        const key = node.dataset.bloco ?? "";
        const start = before?.points.get(key);
        const end = points.get(key);
        const x = start && end ? start.x - end.x : 0;
        const y = start && end ? start.y - end.y : timing.distance;
        if (!x && !y) continue;
        play(
          node,
          [
            { transform: `translate(${x}px,${y}px)`, opacity: start ? 0.8 : 0.15 },
            { transform: "none", opacity: 1 },
          ],
          {
            duration: first ? timing.duration : timing.profile,
            delay: first ? Math.min(5, index) * timing.step : 0,
            fill: "backwards",
            easing: timing.easing,
          },
        );
      }
    }

    if (!before && main && loading()) {
      container.setAttribute("data-reserva", "");
      changes.observe(main, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-busy", "class"],
      });
      deadline = window.setTimeout(enter, timing.reserve);
    } else enter();
    return () => {
      observer.disconnect();
      clear();
    };
  }, [layout, waiting]);
  return grid;
}

// Durante o arraste as zonas de destino continuam nos lugares originais.
export function useRowMotion() {
  const list = useRef<HTMLOListElement>(null);
  const hold = useRef(0);
  const previous = useRef(new Map<HTMLElement, number>());
  const shifts = useRef(new Map<HTMLElement, Animation>());
  const rows = () =>
    Array.from(list.current?.querySelectorAll<HTMLElement>("[data-movable]") ?? []);
  function region(row: HTMLElement) {
    const rect = row.getBoundingClientRect();
    const transform = getComputedStyle(row).transform;
    const dy = transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
    return { node: row, top: rect.top - dy, height: rect.height };
  }
  function begin(index: number, y: number) {
    const target = rows()[index];
    if (target) hold.current = y - region(target).top;
  }
  function track(from: number, y: number, release = false) {
    const boxes = rows().map(region);
    const to = boxes.findIndex(({ top, height }) => y >= top && y < top + height);
    const source = boxes[from];
    if (!source || release || !allowsMotion()) return to;
    for (const [index, { node, top }] of boxes.entries()) {
      if (index === from) {
        shifts.current.get(node)?.cancel();
        node.style.transform = `translateY(${y - hold.current - top}px)`;
      } else {
        const step =
          to < 0 ? 0 : index > from && index <= to ? -1 : index < from && index >= to ? 1 : 0;
        const dest = boxes[index + step];
        node.style.transform = step && dest ? `translateY(${dest.top - top}px)` : "";
      }
    }
    return to;
  }
  function remember() {
    const items = rows();
    previous.current = new Map(items.map((row) => [row, row.getBoundingClientRect().top]));
    for (const row of items) {
      shifts.current.get(row)?.cancel();
      row.style.transform = "";
    }
  }
  useLayoutEffect(() => {
    if (!previous.current.size) return;
    const timing = motionTiming();
    const offsets = Array.from(previous.current, ([row, start]) => ({
      row,
      dy: start - region(row).top,
    }));
    previous.current.clear();
    if (!allowsMotion()) return;
    for (const { row, dy } of offsets) {
      if (!dy) continue;
      shifts.current.set(
        row,
        play(row, [{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
          duration: timing.duration,
          easing: timing.easing,
        }),
      );
    }
  });
  return { list, begin, track, remember };
}
