/** O que um módulo declara de um comando de teclado (ADR 0110): dado puro, sem tela. */
export interface ComandoDeTeclado {
  /** `<módulo>.<verbo>`, como em `tarefas.nova`. */
  id: string;
  /** A área que o desativar apaga. Sem ela, o comando vale sempre. */
  modulo?: string;
  nome: string;
  icone?: string;
  /** A combinação de fábrica, como `Alt+Shift+KeyT`. */
  atalho?: string;
  /** A tela onde o botão mora. Sem ele à vista, vai até ela e então aperta. */
  tela?: string;
  /** Age sobre o item em foco: só se oferece quando o foco está num que o tem. */
  noFoco?: true;
}
