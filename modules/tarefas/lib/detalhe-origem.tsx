"use client";

import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "@app/ui";
import { type ReactNode, useEffect, useRef } from "react";
import type { Tarefa } from "../dominio.ts";

/** A origem fornece o conteúdo de leitura; o que se altera nela a casca encaixa em `acoes`. */
export function DetalheDeOrigem({
  tarefa,
  acoes,
  acoesRodape,
  aoFechar,
}: {
  tarefa: Tarefa;
  acoes?: ReactNode;
  acoesRodape?: ReactNode;
  aoFechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);
  const origem = tarefa.source;
  const endereco = origem?.url && URL.canParse(origem.url) ? new URL(origem.url) : null;
  const link =
    endereco?.protocol === "https:" && !endereco.username && !endereco.password
      ? endereco.href
      : null;
  return (
    <Dialogo
      ref={dialogo}
      aria-label={`Tarefa de ${origem?.name ?? "origem externa"}`}
      onClose={aoFechar}
    >
      <DialogoCabecalho>
        <h2>{tarefa.title}</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>{[origem?.name, origem?.space, origem?.list].filter(Boolean).join(" / ")}</p>
        <p>Situação: {origem?.original_status}</p>
        {origem?.pending && (
          <p role="status">Delegação pendente: aguardando confirmação do ClickUp.</p>
        )}
        <p>Prazo: {tarefa.due_on ?? "Sem data"}</p>
        <p>A situação é definida na origem.</p>
        {link && (
          <a href={link} target="_blank" rel="noopener noreferrer">
            Abrir no {origem?.name}
          </a>
        )}
        {acoes}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" onClick={() => dialogo.current?.close()}>
          Voltar
        </Botao>
        {acoesRodape}
      </DialogoRodape>
    </Dialogo>
  );
}
