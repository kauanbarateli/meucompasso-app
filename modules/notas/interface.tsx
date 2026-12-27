"use client";

/** A tela de Notas. O editor fica atrás dela, e nada de fora o alcança. */
import "./lib/notas.css";

/** As notas em edição na memória da conta, para a casca provar o que a fila dela faz com elas. */

export { useEdicoes } from "./lib/edicoes.ts";
export type { ExtraDaNota } from "./lib/nota.tsx";
export { primeiraNota } from "./lib/primeiro-acesso.ts";
export { TelaNotas } from "./lib/tela.tsx";
export { TrechoDaNota } from "./lib/trecho.tsx";

import { useRef } from "react";
import { useEdicoes as usarEdicoes } from "./lib/edicoes.ts";
import { JanelaDeNotaRapida } from "./lib/janelas.tsx";

/** A casca encaixa a criação em outra tela; a nota continua pertencendo a Notas. */
export function CriarNotaRapida({ aoFechar }: { aoFechar: (id: string | null) => void }) {
  const edicoes = usarEdicoes();
  const criada = useRef<string | null>(null);
  return (
    <JanelaDeNotaRapida
      edicoes={edicoes}
      aoCriar={(id) => {
        criada.current = id;
      }}
      aoFechar={() => aoFechar(criada.current)}
    />
  );
}
