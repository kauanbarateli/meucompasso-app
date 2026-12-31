"use client";

import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";

export interface EstadoDaSelecao {
  escolhidos: ReadonlySet<string>;
  ancora: string | null;
}

/** A ordem é a que a pessoa vê; a âncora sobrevive a mudanças com Command. */
export function selecionar(
  estado: EstadoDaSelecao,
  ordem: readonly string[],
  id: string,
  opcoes: { intervalo?: boolean; adicionar?: boolean } = {},
): EstadoDaSelecao {
  const destino = ordem.indexOf(id);
  if (destino < 0) return estado;
  const inicio = estado.ancora === null ? -1 : ordem.indexOf(estado.ancora);
  if (opcoes.intervalo && inicio >= 0) {
    const escolhidos = new Set(opcoes.adicionar ? estado.escolhidos : []);
    for (const item of ordem.slice(Math.min(inicio, destino), Math.max(inicio, destino) + 1)) {
      escolhidos.add(item);
    }
    return { escolhidos, ancora: estado.ancora };
  }
  const escolhidos = new Set(opcoes.adicionar ? estado.escolhidos : []);
  if (opcoes.adicionar && escolhidos.has(id)) escolhidos.delete(id);
  else escolhidos.add(id);
  return { escolhidos, ancora: id };
}

export function useSelecaoMultipla(ordem: readonly string[]) {
  const [estado, setEstado] = useState<EstadoDaSelecao>({ escolhidos: new Set(), ancora: null });
  const elementos = useRef(new Map<string, HTMLElement>());
  const escolhidos = new Set(ordem.filter((id) => estado.escolhidos.has(id)));
  function escolher(id: string, opcoes?: { intervalo?: boolean; adicionar?: boolean }) {
    setEstado((atual) => selecionar(atual, ordem, id, opcoes));
  }
  function limpar() {
    setEstado({ escolhidos: new Set(), ancora: null });
  }
  function teclado(evento: KeyboardEvent<HTMLElement>, id: string) {
    if (evento.altKey) return;
    const comando = evento.metaKey || evento.ctrlKey;
    const naCaixa = evento.currentTarget instanceof HTMLInputElement;
    // Num botão, o Espaço sozinho é o do botão, que abre. Marcar pede Command (ou Ctrl) ou Shift.
    if (evento.key === " " && (naCaixa || comando || evento.shiftKey)) {
      evento.preventDefault();
      escolher(id, { intervalo: evento.shiftKey, adicionar: !evento.shiftKey });
      return;
    }
    if (comando) return;
    if (evento.key === "Escape" && escolhidos.size) {
      evento.preventDefault();
      limpar();
    } else if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
      const indice = ordem.indexOf(id);
      const proximo = ordem[indice + (evento.key === "ArrowDown" ? 1 : -1)];
      if (!proximo) return;
      evento.preventDefault();
      if (evento.shiftKey) {
        setEstado((atual) =>
          selecionar({ ...atual, ancora: atual.ancora ?? id }, ordem, proximo, { intervalo: true }),
        );
      }
      elementos.current.get(proximo)?.focus();
    }
  }
  return { escolhidos, escolher, limpar, teclado, elementos };
}

export function SelecaoMultipla({
  ordem,
  children,
}: {
  ordem: readonly string[];
  children: (selecao: ReturnType<typeof useSelecaoMultipla>) => ReactNode;
}) {
  const selecao = useSelecaoMultipla(ordem);
  return (
    <>
      <span role="status">
        {selecao.escolhidos.size === 1
          ? "1 item selecionado"
          : `${selecao.escolhidos.size} itens selecionados`}
      </span>
      {children(selecao)}
    </>
  );
}

export function contagemDoLote(total: number, singular: string, plural: string) {
  return `${total} ${total === 1 ? singular : plural}`;
}

/** Mantém a região viva antes da primeira seleção. Mudar a contagem não relê os controles. */
export function BarraDeLote({
  texto,
  aviso,
  falhas,
  tituloFalhas = "Confira estes registros:",
  children,
}: {
  texto: string | undefined;
  aviso?: string | undefined;
  falhas?: readonly { id: string; texto: string }[] | undefined;
  tituloFalhas?: string;
  children: ReactNode;
}) {
  return (
    <div className={texto ? "barra-lote" : "leitor"}>
      <div className="barra-lote-resumo" role="status" aria-atomic="true">
        {texto}
        {texto && aviso && <p>{aviso}</p>}
        {falhas && falhas.length > 0 && (
          <>
            <p>{tituloFalhas}</p>
            <ul>
              {falhas.map((item) => (
                <li key={item.id}>{item.texto}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      {texto && <div className="barra-lote-acoes">{children}</div>}
    </div>
  );
}
