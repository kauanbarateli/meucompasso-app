"use client";

import {
  ContextoDeProtecaoDeFechamento,
  type ProtecaoDeFechamento,
  useHistoricoDoDialogo,
} from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape, Icone } from "@app/ui";
import { type ReactNode, useEffect, useRef } from "react";
import type { Tarefa } from "../dominio.ts";
import "./detalhe-origem.css";

/** A origem fornece o conteúdo de leitura; o que se altera nela a casca encaixa em `acoes`. */
export function DetalheDeOrigem({
  tarefa,
  acoes,
  acoesRodape,
  aoFechar,
}: {
  tarefa: Tarefa;
  acoes?: ((aposFechar: (acao: () => void) => void) => ReactNode) | undefined;
  acoesRodape?: ((aposFechar: (acao: () => void) => void) => ReactNode) | undefined;
  aoFechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const destino = useRef<(() => void) | null>(null);
  const protecao = useRef<ProtecaoDeFechamento | null>(null);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    segurar: () => protecao.current?.temRascunho() ?? false,
    aoImpedirVolta: () => protecao.current?.pedir(fechar),
    aoFechar: () => {
      const acao = destino.current;
      destino.current = null;
      aoFechar();
      if (acao) setTimeout(acao);
    },
  });
  const pedirFechamento = (acao: () => void = fechar) => {
    const guarda = protecao.current;
    if (guarda?.temRascunho()) guarda.pedir(acao);
    else acao();
  };
  const aposFechar = (acao: () => void) => {
    pedirFechamento(() => {
      destino.current = acao;
      fechar();
    });
  };
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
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
      className="tarefas-origem"
      aria-label={`Tarefa de ${origem?.name ?? "origem externa"}`}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechamento();
      }}
      onClose={finalizar}
    >
      <DialogoCabecalho>
        <h2>{tarefa.title}</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p className="tarefas-origem-caminho" data-origem={origem?.name}>
          <Icone nome="vinculo" tamanho={17} />
          {[origem?.name, origem?.space, origem?.list].filter(Boolean).join(" / ")}
        </p>
        <p className="tarefas-origem-dado">Situação: {origem?.original_status}</p>
        {origem?.pending && (
          <p role="status">Delegação pendente: aguardando confirmação do ClickUp.</p>
        )}
        <p className="tarefas-origem-dado">Prazo: {tarefa.due_on ?? "Sem data"}</p>
        <p>A situação é definida na origem.</p>
        {link && (
          <a className="tarefas-origem-link" href={link} target="_blank" rel="noopener noreferrer">
            Abrir no {origem?.name}
          </a>
        )}
        <ContextoDeProtecaoDeFechamento.Provider value={protecao}>
          {acoes?.(aposFechar)}
        </ContextoDeProtecaoDeFechamento.Provider>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" onClick={() => pedirFechamento()}>
          Voltar
        </Botao>
        {acoesRodape?.(aposFechar)}
      </DialogoRodape>
    </Dialogo>
  );
}
