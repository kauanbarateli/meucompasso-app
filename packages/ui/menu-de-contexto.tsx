"use client";

import {
  type KeyboardEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** As ações também devem ser oferecidas pela tela fora deste menu. */
export function MenuDeContexto({
  rotulo,
  acoes,
  children,
}: {
  rotulo: string;
  acoes: readonly {
    id: string;
    texto: string;
    executar: (origem: HTMLElement) => void;
    desabilitada?: boolean;
  }[];
  children: ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const [pedidos, setPedidos] = useState(0);
  const acionador = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const origem = useRef<HTMLElement | null>(null);
  const focoAoCancelar = useRef<HTMLElement | null>(null);
  const id = useId();

  useLayoutEffect(() => {
    // Esc já precisa chegar ao menu antes da primeira pintura, inclusive no WebKit.
    // Um novo pedido com o menu já aberto também devolve o foco à primeira ação.
    if (aberto && pedidos) {
      menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    }
  }, [aberto, pedidos]);

  function abrir(acionadoEm: HTMLElement | null, retorno: HTMLElement | null = acionador.current) {
    setPedidos((atual) => atual + 1);
    // A ação some ao fechar. Pedido feito em cima dela mantém a origem anterior.
    if (acionadoEm && menu.current?.contains(acionadoEm)) return;
    origem.current =
      acionadoEm ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    focoAoCancelar.current = retorno;
    setAberto(true);
  }
  function fechar() {
    setAberto(false);
    requestAnimationFrame(() => {
      const alvo = origem.current;
      if (document.activeElement === document.body || !document.activeElement?.isConnected)
        (alvo?.isConnected && alvo !== document.body ? alvo : acionador.current)?.focus();
    });
  }
  function teclado(evento: KeyboardEvent<HTMLDivElement>) {
    if (
      !evento.altKey &&
      !evento.ctrlKey &&
      !evento.metaKey &&
      (evento.key === "ContextMenu" || (evento.shiftKey && evento.key === "F10"))
    ) {
      evento.preventDefault();
      const alvo = evento.target instanceof HTMLElement ? evento.target : acionador.current;
      abrir(alvo, alvo);
      return;
    }
    if (!aberto) return;
    if (evento.key === "Tab") {
      setAberto(false);
      return;
    }
    evento.preventDefault();
    evento.stopPropagation();
    if (evento.altKey || evento.ctrlKey || evento.metaKey) return;
    if (evento.key === "Enter" || evento.key === " ") {
      if (document.activeElement instanceof HTMLButtonElement) document.activeElement.click();
      return;
    }
    if (evento.key === "Escape") {
      setAberto(false);
      // O botão direito também volta às opções. Shift+F10 volta ao controle de origem.
      (focoAoCancelar.current?.isConnected ? focoAoCancelar.current : acionador.current)?.focus();
      return;
    }
    if (evento.key !== "ArrowDown" && evento.key !== "ArrowUp") return;
    evento.preventDefault();
    const itens = Array.from(
      menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
    );
    if (!itens.length) return;
    const atual = itens.indexOf(document.activeElement as HTMLButtonElement);
    const passo = evento.key === "ArrowDown" ? 1 : -1;
    itens[(atual + passo + itens.length) % itens.length]?.focus();
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: o grupo envolve conteúdo arbitrário e não é um conjunto de campos.
    <div
      className="menu-contexto"
      // Sem nome: o botão das opções já o diz, e o grupo o faria ser lido duas vezes.
      role="group"
      onKeyDown={teclado}
      onContextMenu={(evento) => {
        evento.preventDefault();
        const alvo =
          evento.target instanceof Element
            ? evento.target.closest<HTMLElement>("button, a, input, [tabindex]")
            : null;
        abrir(alvo);
      }}
    >
      {children}
      <button
        ref={acionador}
        className="botao botao--texto botao-icone"
        type="button"
        aria-label={rotulo}
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? id : undefined}
        onClick={(evento) => (aberto ? fechar() : abrir(evento.currentTarget))}
      >
        ⋯
      </button>
      {aberto && (
        <div
          id={id}
          className="menu-contexto-lista"
          ref={menu}
          role="menu"
          aria-label={rotulo}
          onBlur={(evento) => {
            if (!evento.currentTarget.parentElement?.contains(evento.relatedTarget))
              setAberto(false);
          }}
        >
          {acoes.map((acao) => (
            <button
              key={acao.id}
              className="botao botao--texto"
              type="button"
              role="menuitem"
              disabled={acao.desabilitada}
              // No WebKit, perder o foco aqui desmontaria a opção antes do clique.
              onMouseDown={(evento) => evento.preventDefault()}
              onClick={() => {
                fechar();
                // A opção sai do DOM ao fechar. A janela precisa devolver o foco à origem.
                const alvo = origem.current;
                const retorno =
                  alvo?.isConnected && alvo !== document.body ? alvo : acionador.current;
                if (retorno) acao.executar(retorno);
              }}
            >
              {acao.texto}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
