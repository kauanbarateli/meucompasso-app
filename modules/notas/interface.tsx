"use client";

/** A tela de Notas. O editor fica atrás dela, e nada de fora o alcança. */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import "./lib/notas.css";

/** As notas em edição na memória da conta, para a casca provar o que a fila dela faz com elas. */
/** Os comandos pelo teclado desta área. */
export const COMANDOS_DAS_NOTAS: readonly ComandoDeTeclado[] = [
  {
    id: "notas.nova",
    modulo: "notas",
    nome: "Nova nota",
    icone: "nota",
    atalho: "Alt+Shift+KeyN",
    tela: "/notas",
  },
];

export { useEdicoes } from "./lib/edicoes.ts";
export type { ExtraDaNota } from "./lib/nota.tsx";
export { TelaNotas } from "./lib/tela.tsx";
export { TrechoDaNota } from "./lib/trecho.tsx";
