"use client";

/** A tela de Notas. O editor fica atrás dela, e nada de fora o alcança. */
import "./lib/notas.css";

/** As notas em edição na memória da conta, para a casca provar o que a fila dela faz com elas. */

export { useEdicoes } from "./lib/edicoes.ts";
export type { ExtraDaNota } from "./lib/nota.tsx";
export { primeiraNota } from "./lib/primeiro-acesso.ts";
export { TelaNotas } from "./lib/tela.tsx";
export { TrechoDaNota } from "./lib/trecho.tsx";
