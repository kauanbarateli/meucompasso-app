/** A última coisa que a pessoa usou foi o teclado? Ao abrir, ainda não usou nada. */
let peloTeclado = false;
// :focus-visible inclui até campos de texto abertos pelo mouse. Digitar no
// mesmo campo não é uma mudança de foco. Tab volta ao teclado.
globalThis.addEventListener?.(
  "pointerdown",
  () => {
    peloTeclado = false;
    document.documentElement.setAttribute("data-mc-ponteiro", "");
  },
  true,
);
globalThis.addEventListener?.(
  "keydown",
  (event: KeyboardEvent) => {
    peloTeclado = true;
    const editing =
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable || event.target.matches("input, textarea"));
    if (
      !editing ||
      event.key === "Tab" ||
      event.key === "Escape" ||
      (event.key === "Enter" && event.target instanceof HTMLInputElement)
    )
      document.documentElement.removeAttribute("data-mc-ponteiro");
  },
  true,
);

/**
 * O foco vai ao título para o leitor de tela e para o Tab partir dali. O contorno é de quem anda
 * pelo teclado: sem ele, o título cercado parece erro. Quem chama esconde o contorno do título
 * marcado com `data-foco-quieto`.
 */
export function focarTitulo(titulo: HTMLElement) {
  titulo.tabIndex = -1;
  titulo.toggleAttribute("data-foco-quieto", !peloTeclado);
  titulo.focus();
}
