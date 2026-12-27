"use client";

/** A tela Projetos, o bloco do Painel e o que se registra nas outras telas. */
import type { ComandoDeTeclado } from "@app/cliente/comandos";
import "./lib/projetos.css";

/** Os comandos pelo teclado desta área. */
export const COMANDOS_DOS_PROJETOS: readonly ComandoDeTeclado[] = [
  {
    id: "projetos.novo",
    modulo: "projetos",
    nome: "Novo projeto",
    icone: "pastas",
    atalho: "Alt+Shift+KeyP",
    tela: "/projetos",
  },
];

export { blocoDeProjetos, ProjetosDoPainel } from "./lib/bloco.tsx";
export { ProvedorDeCapaDeProjeto } from "./lib/imagem.tsx";
export { campoDoProjeto, colunaDoProjeto } from "./lib/na-tarefa.tsx";
export { JanelaDoRegistro, ProjetosDoRegistro } from "./lib/no-registro.tsx";
export { TelaProjetos } from "./lib/tela.tsx";
