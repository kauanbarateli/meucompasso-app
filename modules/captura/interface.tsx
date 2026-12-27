"use client";

/** As telas da captura. Os destinos vêm de quem monta. */
import "./lib/captura.css";
import { OrigemDaCaptura } from "./lib/origem.tsx";

export { AtalhoDePendentes, BotaoCapturar } from "./lib/botoes.tsx";
export { type CampoDoDestino, camposDoDestino, type DestinoNaTela } from "./lib/destinos.ts";
export { ProvedorDeCaptura } from "./lib/provedor.tsx";
export { TelaCapturas } from "./lib/tela.tsx";

/** O registro que o detalhe de uma tarefa recebe de quem monta. */
export const origemDaTarefa = { id: "origem-da-captura", Acao: OrigemDaCaptura };
