/** A moldura das telas sem sessão: a marca, o conteúdo e o rodapé legal. */
import "@app/ui/entrada.css";
import type { ReactNode } from "react";
import { RodapeLegal } from "./rodape-legal.tsx";

export function CascaDaEntrada({
  nome,
  frase = null,
  rodapeEmOutraAba = false,
  children,
}: {
  nome: string;
  frase?: string | null;
  rodapeEmOutraAba?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <main className="entrada">
        <header className="entrada-marca">
          <h1>{nome}</h1>
          {frase && <p>{frase}</p>}
        </header>
        {children}
      </main>
      <RodapeLegal emOutraAba={rodapeEmOutraAba} />
    </>
  );
}
