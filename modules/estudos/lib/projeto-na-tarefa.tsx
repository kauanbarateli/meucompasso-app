"use client";

import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemServico, Botao } from "@app/ui";
import { estadoDoCurso } from "../contrato.ts";
import { projetoDaSessaoPlanejada } from "../dominio.ts";
import { planoGuardado } from "./plano-contrato.ts";

type Linha = { id: string; state: string };

/** A sessão planejada aponta para o curso; o projeto é o que pertence a esse curso. */
export function ProjetoDaTarefaDeEstudo({
  tarefa,
  aposFechar,
}: {
  tarefa: { id: string };
  aposFechar?: ((acao: () => void) => void) | undefined;
}) {
  const cliente = useCliente();
  const planos = useConsulta<{ items: Linha[] }>("planos", { mudaComDia: false });
  const cursos = useConsulta<{ items: Linha[] }>("cursos", { mudaComDia: false });
  if (planos.erro || cursos.erro)
    return (
      <p role="alert">
        {[planos.erro, cursos.erro].some(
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
  const lidos = planos.dados.items.flatMap((linha) => {
    try {
      return [planoGuardado.parse(JSON.parse(linha.state))];
    } catch {
      return [];
    }
  });
  const estados = cursos.dados.items.flatMap((linha) => {
    try {
      return [{ id: linha.id, ...estadoDoCurso.parse(JSON.parse(linha.state)) }];
    } catch {
      return [];
    }
  });
  const projeto = projetoDaSessaoPlanejada(tarefa.id, lidos, estados);
  if (!projeto) return null;
  const destino = `/projetos?projeto=${encodeURIComponent(projeto)}`;
  return (
    <Botao
      onClick={() => {
        aposFechar?.(() => {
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
