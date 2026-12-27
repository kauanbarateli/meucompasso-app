"use client";

/** As telas da captura. Os destinos vêm de quem monta. */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import "./lib/captura.css";
import { OrigemDaCaptura, OrigemDaNota } from "./lib/origem.tsx";

export { AtalhoDePendentes, BotaoCapturar } from "./lib/botoes.tsx";
export { type CampoDoDestino, camposDoDestino, type DestinoNaTela } from "./lib/destinos.ts";
export { ProvedorDeCaptura } from "./lib/provedor.tsx";
export { TelaCapturas } from "./lib/tela.tsx";

/** Os comandos pelo teclado desta área. */
export const COMANDOS_DA_CAPTURA: readonly ComandoDeTeclado[] = [
  {
    id: "captura.capturar",
    modulo: "captura",
    nome: "Capturar",
    icone: "mais",
    atalho: "Alt+Shift+KeyC",
  },
];

/** O registro que o detalhe de uma tarefa recebe de quem monta. */
export const origemDaTarefa = { id: "origem-da-captura", Acao: OrigemDaCaptura };
/** O mesmo, para o topo de uma nota. */
export const origemDaNota = { id: "origem-da-captura", Acao: OrigemDaNota };
