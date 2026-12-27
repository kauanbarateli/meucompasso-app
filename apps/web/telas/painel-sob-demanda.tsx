"use client";

/**
 * O código do Painel só é baixado por quem tem sessão: a raiz também é a página pública. A divisão
 * precisa estar num componente de cliente, porque importar sob demanda dentro de um Server
 * Component não separa o código.
 */
import dynamic from "next/dynamic";

export const PainelWeb = dynamic(() => import("./casca-web.tsx").then((casca) => casca.PainelWeb));
export const PainelIndisponivel = dynamic(() =>
  import("./casca-web.tsx").then((casca) => casca.PainelIndisponivel),
);
