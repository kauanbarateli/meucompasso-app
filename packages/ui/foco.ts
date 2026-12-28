/** A última coisa que a pessoa usou foi o teclado? Ao abrir, ainda não usou nada. */
let peloTeclado = false;
const anotar = (valor: boolean) => () => {
  peloTeclado = valor;
};
globalThis.addEventListener?.("keydown", anotar(true), true);
globalThis.addEventListener?.("pointerdown", anotar(false), true);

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
