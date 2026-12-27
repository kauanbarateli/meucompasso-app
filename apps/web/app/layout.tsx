import { lerProduto } from "@app/base/produto";
import { connection } from "next/server";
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

export default async function Raiz({ children }: { children: ReactNode }) {
  // Toda página é montada a cada pedido: a política de conteúdo libera script pelo número do
  // pedido, e uma página pronta desde a compilação não o teria. Vale também para a página nova.
  await connection();
  return (
    <html lang="pt-BR">
      <body>
        {children}
        <DiagnosticoDaWeb />
      </body>
    </html>
  );
}
