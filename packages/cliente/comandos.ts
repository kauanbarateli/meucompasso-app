/**
 * Os comandos pelo teclado (UX-01, ADR 0110). Cada módulo declara os seus na porta de interface e
 * marca com `data-comando` o botão que já faz aquilo: o comando aperta o botão, com o mesmo
 * bloqueio e a mesma confirmação. Onde não há botão na tela, um componente atende pelo nome.
 * A janela, o atalho e o menu do Mac só conhecem a declaração: comando novo não muda nenhum.
 */
import { useEffect, useRef } from "react";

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

/** Ir para uma tela é o comando que não tem botão: quem monta o app o deriva das telas. */
export const ehNavegacao = (id: string) => id.startsWith("ir.");

const atendentes = new Map<string, () => void>();
const chegadas = new Set<() => void>();
const PRAZO_DA_TELA = 10_000;

/** Atende pelo nome enquanto estiver montado. */
export function atenderComando(id: string, executar: () => void) {
  atendentes.set(id, executar);
  for (const chegou of [...chegadas]) chegou();
  return () => {
    if (atendentes.get(id) === executar) atendentes.delete(id);
  };
}

export function useComando(id: string, executar: (() => void) | null) {
  const atual = useRef(executar);
  atual.current = executar;
  const disponivel = executar !== null;
  useEffect(() => {
    if (!disponivel) return;
    return atenderComando(id, () => atual.current?.());
  }, [id, disponivel]);
}

/** O que o comando faria agora, ou nulo se nada na tela o faz. */
export function alvoDoComando(
  comando: ComandoDeTeclado,
  foco: Element | null = null,
): (() => void) | null {
  const proprio = atendentes.get(comando.id);
  if (proprio) return proprio;
  if (typeof document === "undefined") return null;
  const onde = comando.noFoco ? foco?.closest("li") : document;
  const botao = onde?.querySelector<HTMLElement>(`[data-comando="${comando.id}"]:not(:disabled)`);
  return botao ? () => botao.click() : null;
}

let largarEspera = () => {};

/** Executa já; se o botão está em outra tela, vai até ela e executa quando ele puder. */
export function pedirComando(
  comando: ComandoDeTeclado,
  irPara: (tela: string) => void,
  foco: Element | null = null,
) {
  largarEspera();
  if (ehNavegacao(comando.id)) {
    if (comando.tela) irPara(comando.tela);
    return;
  }
  const agora = alvoDoComando(comando, foco);
  if (agora) return agora();
  if (!comando.tela || comando.noFoco) return;
  const tentar = () => {
    const alvo = alvoDoComando(comando);
    if (!alvo) return;
    largarEspera();
    alvo();
  };
  // A tela ainda vai montar, e o botão só se libera com os dados dela.
  const observador = typeof document === "undefined" ? null : new MutationObserver(() => tentar());
  observador?.observe(document.body, {
    subtree: true,
    childList: true,
    attributeFilter: ["disabled", "data-comando"],
  });
  chegadas.add(tentar);
  const prazo = setTimeout(() => largarEspera(), PRAZO_DA_TELA);
  largarEspera = () => {
    observador?.disconnect();
    chegadas.delete(tentar);
    clearTimeout(prazo);
    largarEspera = () => {};
  };
  irPara(comando.tela);
}
