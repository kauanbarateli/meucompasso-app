"use client";

import { Botao } from "@app/ui";
import "./aviso-de-origem.css";

/**
 * A origem que não respondeu some da lista; sem dizer, parece que as tarefas dela acabaram. A
 * frase é a de Projetos, e as tarefas próprias continuam à vista (ADR 0045).
 */
export function AvisoDaOrigem({
  indisponiveis,
  tentar,
}: {
  indisponiveis: readonly string[] | undefined;
  tentar: () => void;
}) {
  if (!indisponiveis?.includes("clickup")) return null;
  return (
    <div className="tarefas-aviso-de-origem">
      <p role="status">ClickUp indisponível</p>
      <Botao variante="texto" onClick={tentar}>
        Tentar de novo
      </Botao>
    </div>
  );
}
