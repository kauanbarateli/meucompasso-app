/** Ir para o original ou para o projeto, que ficam em outra tela. */
import { useCliente } from "@app/cliente/interface";
import type { MouseEvent } from "react";

export function useAbrirDestino() {
  const { navegacao } = useCliente();
  return (destino: string) => (evento: MouseEvent) => {
    // Com tecla junto, o navegador abre à parte, como em qualquer ligação.
    if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.button !== 0) return;
    // Endereços externos do Google são abertos pelo navegador, fora da navegação interna.
    try {
      const externo = new URL(destino);
      if (
        externo.protocol === "https:" &&
        externo.hostname === "drive.google.com" &&
        !externo.username &&
        !externo.password
      )
        return;
    } catch {
      /* Caminho interno. */
    }
    evento.preventDefault();
    // Projetos mantém o parâmetro no endereço: o roteador do site precisa recebê-lo junto.
    if (destino.startsWith("/projetos?")) return navegacao.irPara(destino);
    const [caminho = destino] = destino.split("?");
    navegacao.irPara(caminho);
    // A tela de destino lê o parâmetro quando nasce.
    history.replaceState(history.state, "", destino);
  };
}
