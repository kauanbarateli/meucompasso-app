"use client";

import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemServico, Botao } from "@app/ui";
import type { ReactNode } from "react";
import { estadoDoCurso } from "../contrato.ts";
import { projetoDaSessaoPlanejada } from "../dominio.ts";
import { useEstudosNoMac } from "./no-mac.tsx";
import { planoGuardado } from "./plano-contrato.ts";

type Linha = { id: string; state: string };

/** A sessão planejada aponta para o curso; o projeto é o que pertence a esse curso. */
function useProjetoDoEstudo(tarefa: string) {
  const planos = useConsulta<{ items: Linha[] }>("planos", { mudaComDia: false });
  const cursos = useConsulta<{ items: Linha[] }>("cursos", { mudaComDia: false });
  return { planos, cursos, projeto: lerProjeto(tarefa, planos.dados, cursos.dados) };
}

function lerProjeto(tarefa: string, planos?: { items: Linha[] }, cursos?: { items: Linha[] }) {
  if (!planos || !cursos) return null;
  const lidos = planos.items.flatMap((linha) => {
    try {
      return [planoGuardado.parse(JSON.parse(linha.state))];
    } catch {
      return [];
    }
  });
  const estados = cursos.items.flatMap((linha) => {
    try {
      return [{ id: linha.id, ...estadoDoCurso.parse(JSON.parse(linha.state)) }];
    } catch {
      return [];
    }
  });
  return projetoDaSessaoPlanejada(tarefa, lidos, estados);
}

/** Entrega o projeto do curso a quem sabe escrever o nome dele; sem projeto, nada. */
export function ComProjetoDoEstudo({
  tarefa,
  escrever,
}: {
  tarefa: { id: string };
  escrever: (projeto: string) => ReactNode;
}) {
  const { projeto } = useProjetoDoEstudo(tarefa.id);
  return projeto ? escrever(projeto) : null;
}

export function ProjetoDaTarefaDeEstudo({
  tarefa,
  aposFechar,
}: {
  tarefa: { id: string };
  aposFechar?: ((acao: () => void) => void) | undefined;
}) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const { planos, cursos, projeto } = useProjetoDoEstudo(tarefa.id);
  if (planos.erro || cursos.erro)
    return (
      <p role="alert">
        {local
          ? "Não foi possível ler o projeto do curso."
          : [planos.erro, cursos.erro].some(
                (erro) => erro instanceof FalhaDeDados && erro.codigo === "sem_permissao",
              )
            ? "Você não tem permissão para ver o projeto do curso."
            : avisoSemServico(
                "Não foi possível consultar o projeto do curso. Confira a conexão.",
                planos.erro ?? cursos.erro,
              )}{" "}
        <Botao
          variante="texto"
          onClick={() => {
            planos.tentarDeNovo();
            cursos.tentarDeNovo();
          }}
        >
          Tentar novamente
        </Botao>
      </p>
    );
  if (!planos.dados || !cursos.dados) return <p role="status">Carregando projeto…</p>;
  if (!projeto) return null;
  const destino = `/projetos?projeto=${encodeURIComponent(projeto)}`;
  return (
    <Botao
      onClick={() => {
        aposFechar?.(() => {
          if (local) return local.abrirProjeto(projeto);
          cliente.navegacao.irPara("/projetos");
          history.replaceState(history.state, "", destino);
          dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
        });
      }}
    >
      Ver projeto
    </Botao>
  );
}

export const projetoDaTarefaDeEstudo = {
  id: "projeto-do-estudo",
  origens: ["estudos"],
  posicao: "rodape" as const,
  somenteOrigem: true,
  Acao: ProjetoDaTarefaDeEstudo,
};
