"use client";

/** A tarefa projetada abre o mesmo registro de sessão que a matéria usa. */
import type { Fuso } from "@app/base/tempo";
import {
  ContextoDeProtecaoDeFechamento,
  useConsulta,
  useHistoricoDoDialogo,
} from "@app/cliente/interface";
import { Botao, Dialogo } from "@app/ui";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useDescarteDeSessao } from "./descarte-de-sessao.tsx";
import { planoGuardado } from "./plano-contrato.ts";
import { SessaoDoPlano } from "./sessao-tela.tsx";

function JanelaDaAcao({
  fechar,
  rascunho,
  children,
}: {
  fechar: () => void;
  rascunho: { current: boolean };
  children: (salvo: () => void) => ReactNode;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const acionador = useRef(
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const descarte = useDescarteDeSessao();
  const autorizado = useRef(false);
  const { fechar: fecharNoHistorico, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    segurar: () => !autorizado.current && rascunho.current,
    aoImpedirVolta: () =>
      descarte.perguntar(rascunho.current, () => {
        autorizado.current = true;
        fecharNoHistorico();
      }),
    aoFechar: fechar,
  });
  const pedirFechar = () =>
    descarte.perguntar(rascunho.current, () => {
      autorizado.current = true;
      fecharNoHistorico();
    });
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador.current}
      aria-label="Sessão de estudo"
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechar();
      }}
    >
      <div inert={descarte.perguntando}>
        <h2>Sessão de estudo</h2>
        {children(() => {
          rascunho.current = false;
          autorizado.current = true;
          fecharNoHistorico();
        })}
        <Botao variante="texto" onClick={pedirFechar}>
          Voltar
        </Botao>
      </div>
      {descarte.pergunta}
    </Dialogo>
  );
}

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
  const rascunho = useRef(false);
  const avisarAoFechar = useRef(false);
  const descarte = useDescarteDeSessao();
  const protecao = useContext(ContextoDeProtecaoDeFechamento);
  useLayoutEffect(() => {
    if (!protecao || aoFechar) return;
    const guarda = {
      temRascunho: () => rascunho.current,
      pedir: (fechar: () => void) =>
        descarte.perguntar(rascunho.current, () => {
          rascunho.current = false;
          fechar();
        }),
    };
    protecao.current = guarda;
    return () => {
      if (protecao.current === guarda) protecao.current = null;
    };
  }, [protecao, aoFechar, descarte.perguntar]);
  useEffect(() => {
    const mudou = (evento: Event) => {
      const comando = evento instanceof CustomEvent ? evento.detail?.command : null;
      if (
        aoFechar &&
        ["registrarSessaoEstudo", "corrigirSessaoEstudo", "encerrarSessaoEstudo"].includes(comando)
      )
        avisarAoFechar.current = true;
      else aoMudar();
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
  const conteudo = (aoSalvar?: () => void) =>
    planos.erro ? (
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
        aoFechar={aoSalvar}
        aoAlterarRascunho={(tem) => {
          rascunho.current = tem;
        }}
      />
    ) : (
      <p>Esta sessão não está disponível.</p>
    );
  return aoFechar ? (
    <JanelaDaAcao
      fechar={() => {
        aoFechar();
        if (avisarAoFechar.current) {
          avisarAoFechar.current = false;
          aoMudar();
        }
      }}
      rascunho={rascunho}
    >
      {(salvo) => conteudo(salvo)}
    </JanelaDaAcao>
  ) : (
    <>
      {conteudo()}
      {descarte.pergunta}
    </>
  );
}
