import { allowsMotion, motionTiming, play } from "@app/ui/movimento";
import { useLayoutEffect, useRef } from "react";

let origin: { id: string; box: DOMRect; time: number } | undefined;
export function rememberFolder(id: string, button: HTMLElement, click: number) {
  const folder = button.closest(".projetos-pasta");
  origin =
    click && folder && allowsMotion()
      ? { id, box: folder.getBoundingClientRect(), time: performance.now() }
      : undefined;
}

/** Mede a página já montada. A pasta original não precisa existir nem ser copiada. */
export function useFolderOpening(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = ref.current;
    const start = origin;
    origin = undefined;
    if (!page || start?.id !== id || !allowsMotion()) return;
    const timing = motionTiming();
    if (performance.now() - start.time > timing.profile * 2) return;
    const end = page.getBoundingClientRect();
    if (!end.width || !end.height) return;
    const { x, y, width, height } = start.box;
    const transform =
      "translate(" +
      (x - end.x) +
      "px," +
      (y - end.y) +
      "px) scale(" +
      width / end.width +
      "," +
      height / end.height +
      ")";
    play(
      page,
      [
        { transformOrigin: "top left", transform, opacity: 0.25 },
        { transformOrigin: "top left", transform: "none", opacity: 1 },
      ],
      { duration: timing.profile, easing: timing.easing },
    );
  }, [id]);
  return ref;
}
