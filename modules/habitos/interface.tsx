"use client";

/** A tela Hábitos e o bloco "Hábitos" do Painel. */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import "./lib/habitos.css";

/** Os comandos pelo teclado desta área. Sem combinação de fábrica: a pessoa escolhe. */
export const COMANDOS_DOS_HABITOS: readonly ComandoDeTeclado[] = [
  {
    id: "habitos.novo",
    modulo: "habitos",
    nome: "Novo hábito",
    icone: "alvo",
    tela: "/habitos",
  },
];

export { blocoDeHabitos, HabitosDoPainel } from "./lib/bloco.tsx";
export {
  type EscritaDeHabitosNoMac,
  type EstadoDosHabitosNoMac,
  type MarcaPresa,
  ProvedorDeHabitosNoMac,
} from "./lib/escrita-no-mac.tsx";
export { TelaHabitos } from "./lib/tela.tsx";
