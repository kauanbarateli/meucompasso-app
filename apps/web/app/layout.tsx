import { lerProduto } from "@app/base/produto";
import fonteLocal from "next/font/local";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { CSSProperties, ReactNode } from "react";
import "@app/ui/estilos.css";
import { lerCookieDeAparencia } from "../servidor/aparencia.ts";
import { MODULOS } from "../servidor/montagem.ts";
import { usoLocal } from "../servidor/uso-local.ts";
import { AmbienteDeUso } from "../telas/ambiente-de-uso.tsx";
import { DiagnosticoDaWeb } from "../telas/diagnostico-da-web.tsx";
import { descricaoDoSite } from "../telas/frase.ts";

const produto = lerProduto();
const fonte = fonteLocal({
  src: "../../../packages/ui/dm-sans.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["system-ui", "sans-serif"],
});

export const metadata = {
  title: produto.nome,
  description: descricaoDoSite(MODULOS.map((modulo) => modulo.id)),
};

export default async function Raiz({ children }: { children: ReactNode }) {
  // Toda página é montada a cada pedido: a política de conteúdo libera script pelo número do
  // pedido, e uma página pronta desde a compilação não o teria. Vale também para a página nova.
  await connection();
  const escolha = lerCookieDeAparencia((await cookies()).get("aparencia")?.value);
  return (
    <html
      lang="pt-BR"
      style={{ "--mc-font": fonte.style.fontFamily } as CSSProperties}
      suppressHydrationWarning
      data-mc-theme={escolha && escolha.theme !== "sistema" ? escolha.theme : undefined}
      data-mc-sem-transparencia={escolha && !escolha.transparency ? "" : undefined}
      data-mc-reduzir-movimento={escolha?.reduce_motion ? "" : undefined}
    >
      <body>
        <AmbienteDeUso ligado={usoLocal()}>{children}</AmbienteDeUso>
        <DiagnosticoDaWeb />
      </body>
    </html>
  );
}
