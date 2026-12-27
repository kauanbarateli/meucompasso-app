import { useRef, useState } from "react";

interface Abertura<T> {
  numero: number;
  dados: T;
}

export function useAbertura<T>() {
  const proximo = useRef(0);
  const [atual, setAtual] = useState<Abertura<T> | null>(null);
  return {
    atual,
    abrir(dados: T) {
      setAtual({ numero: ++proximo.current, dados });
    },
    encerrar(esta: Abertura<T>) {
      // O evento close pode chegar quando uma nova abertura já tomou o lugar da anterior.
      setAtual((aberta) => (aberta === esta ? null : aberta));
    },
  };
}
