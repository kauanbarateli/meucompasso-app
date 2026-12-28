import { lerProduto } from "@app/base/produto";
import fonteLocal from "next/font/local";
import { cookies } from "next/headers";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "@app/ui/estilos.css";
import { lerCookieDeAparencia } from "../servidor/aparencia.ts";
import { MODULOS } from "../servidor/montagem.ts";
import { enviaEmail, usoLocal } from "../servidor/uso-local.ts";
import { AmbienteDeUso } from "../telas/ambiente-de-uso.tsx";
import { DiagnosticoDaWeb } from "../telas/diagnostico-da-web.tsx";
import { descricaoDoSite } from "../telas/frase.ts";

const produto = lerProduto();
// O desenho do produto.json, com os PNG que saem dele ao lado.
const desenho = produto.marca.icone?.replace(/^\./, "").replace(/\.svg$/, "");
const fonte = fonteLocal({
  src: "../../../packages/ui/dm-sans.woff2",
  weight: "100 900",
  style: "normal",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["system-ui", "sans-serif"],
  variable: "--fonte-do-servico",
});

export const metadata = {
  title: produto.nome,
  description: descricaoDoSite(MODULOS.map((modulo) => modulo.id)),
  ...(desenho && {
    icons: {
      icon: [
        { url: `${desenho}.svg`, type: "image/svg+xml" },
        { url: `${desenho}.png`, type: "image/png", sizes: "1024x1024" },
      ],
      apple: `${desenho}-atalho.png`,
    },
  }),
};

export default async function Raiz({ children }: { children: ReactNode }) {
  // Toda página é montada a cada pedido: a política de conteúdo libera script pelo número do
  // pedido, e uma página pronta desde a compilação não o teria. Vale também para a página nova.
  await connection();
  const escolha = lerCookieDeAparencia((await cookies()).get("aparencia")?.value);
  return (
    <html
      lang="pt-BR"
      className={fonte.variable}
      suppressHydrationWarning
      data-mc-theme={escolha && escolha.theme !== "sistema" ? escolha.theme : undefined}
      data-mc-sem-transparencia={escolha && !escolha.transparency ? "" : undefined}
      data-mc-reduzir-movimento={escolha?.reduce_motion ? "" : undefined}
    >
      <body>
        <AmbienteDeUso
          ligado={usoLocal()}
          semEmail={!enviaEmail()}
          google={Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)}
        >
          {children}
        </AmbienteDeUso>
        <DiagnosticoDaWeb />
      </body>
    </html>
  );
}
