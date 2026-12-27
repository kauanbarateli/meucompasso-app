"use client";

/** A tela Hábitos e o bloco "Hábitos" do Painel. */
import "./lib/habitos.css";

export { blocoDeHabitos, HabitosDoPainel } from "./lib/bloco.tsx";
export {
  type EscritaDeHabitosNoMac,
  type EstadoDosHabitosNoMac,
  type MarcaPresa,
  ProvedorDeHabitosNoMac,
} from "./lib/escrita-no-mac.tsx";
export { primeiroHabito } from "./lib/primeiro-acesso.ts";
export { TelaHabitos } from "./lib/tela.tsx";
