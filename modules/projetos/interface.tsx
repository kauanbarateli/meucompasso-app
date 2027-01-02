"use client";

/** A tela Projetos, o bloco do Painel e o que se registra nas outras telas. */
import "./lib/projetos.css";

export { blocoDeProjetos, ProjetosDoPainel } from "./lib/bloco.tsx";
export type { PortaNativaDeCapaDeProjeto } from "./lib/imagem.tsx";
export { ProvedorDeCapaDeProjeto } from "./lib/imagem.tsx";
export {
  campoDoProjeto,
  colunaDoProjeto,
  NomeDoProjeto,
  useColunaLocal,
  verProjetoDaTarefa,
} from "./lib/na-tarefa.tsx";
export { ProjetosNoMac } from "./lib/no-mac.tsx";
export { JanelaDoRegistro, ProjetosDoRegistro } from "./lib/no-registro.tsx";
export { TelaProjetos } from "./lib/tela.tsx";
