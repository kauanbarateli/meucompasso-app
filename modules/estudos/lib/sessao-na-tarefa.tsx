"use client";

/** A tarefa projetada abre o mesmo registro de sessão que a matéria usa. */
import type { Fuso } from "@app/base/tempo";
import { useConsulta } from "@app/cliente/interface";
import { Botao, Dialogo } from "@app/ui";
import { useEffect, useRef } from "react";
import { planoGuardado } from "./plano-contrato.ts";
import { SessaoDoPlano } from "./sessao-tela.tsx";

type Linha = { id: string; version: number; state: string };
export function AcaoDaSessaoEmTarefas({
  id,
  fuso,
  aoMudar,
  aoFechar,
}: {
  id: string;
  fuso: Fuso | null;
  aoMudar: () => void;
  aoFechar?: (() => void) | undefined;
}) {
  const planos = useConsulta<{ items: Linha[] }>("planos", { mudaComDia: false });
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (aoFechar && dialogo.current && !dialogo.current.open) dialogo.current.showModal();
  }, [aoFechar]);
  useEffect(() => {
    const mudou = () => {
      aoMudar();
      aoFechar?.();
    };
    window.addEventListener("sessao-de-estudo-atualizada", mudou);
    return () => window.removeEventListener("sessao-de-estudo-atualizada", mudou);
  }, [aoMudar, aoFechar]);
  const achado = (planos.dados?.items ?? []).flatMap((linha) => {
    try {
      const plano = planoGuardado.parse(JSON.parse(linha.state));
      const sessao = plano.sessions.find((item) => item.id === id);
      return sessao ? [{ linha, plano, sessao }] : [];
    } catch {
      return [];
    }
  })[0];
  const conteudo = planos.erro ? (
    <p role="alert">Não foi possível abrir a sessão de estudo.</p>
  ) : !planos.dados ? (
    <p role="status">Carregando a sessão de estudo…</p>
  ) : achado ? (
    <SessaoDoPlano
      curso={achado.plano.course_id}
      materia={achado.plano.subject_id}
      plano={achado.linha.id}
      planejada={achado.sessao}
      fuso={fuso}
    />
  ) : (
    <p>Esta sessão não está disponível.</p>
  );
  return aoFechar ? (
    <Dialogo ref={dialogo} aria-label="Sessão de estudo" onClose={aoFechar}>
      <h2>Sessão de estudo</h2>
      {conteudo}
      <Botao variante="texto" onClick={aoFechar}>
        Voltar
      </Botao>
    </Dialogo>
  ) : (
    conteudo
  );
}
