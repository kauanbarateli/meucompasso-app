import { lerProduto } from "@app/base/produto";
import type { ReactNode } from "react";
import "@app/ui/estilos.css";
import { MODULOS } from "../servidor/montagem.ts";
import { DiagnosticoDaWeb } from "../telas/diagnostico-da-web.tsx";
import { descricaoDoSite } from "../telas/frase.ts";

const produto = lerProduto();

export const metadata = {
  title: produto.nome,
  description: descricaoDoSite(MODULOS.map((modulo) => modulo.id)),
};

export default function Raiz({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        {children}
        <DiagnosticoDaWeb />
      </body>
    </html>
  );
}
