"use client";

/** O bloco "Tarefas de hoje" do Painel e o formulário da primeira tarefa. */
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, ItemLista, Lista, TelaEstado } from "@app/ui";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { respostaTarefasDeHoje } from "./contrato.ts";
import {
  type TarefasDeHoje as Hoje,
  montarTarefasDeHoje,
  type Situacao,
  type Tarefa,
  type TarefaDoDia,
} from "./dominio.ts";
import { NovaTarefa } from "./lib/nova-tarefa.tsx";
import { retomarEnvio } from "./lib/retomada.ts";
import "./lib/tarefas.css";

export { PrimeiraTarefa } from "./lib/primeira-tarefa.tsx";
/** Para quem sai da conta: os identificadores de envio guardados neste navegador. */
export { terminarEnvio as esquecerEnvios } from "./lib/retomada.ts";

const TITULO = "Tarefas de hoje";

function validarTarefasDeHoje(valor: unknown): Hoje {
  const resultado = respostaTarefasDeHoje.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler as tarefas.");
  return resultado.data as Hoje;
}

function emAberto(abertas: number) {
  if (abertas === 0) return "Nenhuma tarefa em aberto";
  return abertas === 1 ? "1 tarefa em aberto" : `${abertas} tarefas em aberto`;
}

function useEstadoDeTarefas(retomar: boolean) {
  const { dados: porta, ids, relogio, navegacao } = useCliente();
  const observarRetomada = navegacao.observarRetomada;
  const enderecoAnterior = useRef(navegacao.endereco);
  /**
   * Cada abertura é uma janela nova. O evento de fechar chega depois de ela sumir: com um
   * sim ou não, um clique nesse intervalo não abriria nada.
   */
  const [janela, setJanela] = useState<number | null>(null);
  const aberturas = useRef(0);
  const [recuperada, setRecuperada] = useState<Tarefa | null>(null);
  const criar = () => {
    setRecuperada(null);
    setJanela(++aberturas.current);
  };
  // Recarregado com um envio sem recibo: se ele chegou, a confirmação aparece agora.
  useEffect(() => {
    if (!retomar) return;
    let montado = true;
    void retomarEnvio(porta).then((antiga) => {
      if (!montado || !antiga?.tarefa || aberturas.current > 0) return;
      setRecuperada(antiga.tarefa);
      setJanela(++aberturas.current);
    });
    return () => {
      montado = false;
    };
  }, [porta, retomar]);
  const { dados, erro, tentarDeNovo, ler, alterar, revalidar, demorado, atualizadoEm } =
    useConsulta<Hoje>("tarefasDeHoje", {
      relerAoMontar: false,
      validar: validarTarefasDeHoje,
    });
  useEffect(() => {
    if (!observarRetomada) {
      void revalidar();
      return;
    }
    return observarRetomada(() => void revalidar());
  }, [observarRetomada, revalidar]);
  useEffect(() => {
    if (enderecoAnterior.current !== navegacao.endereco) {
      enderecoAnterior.current = navegacao.endereco;
      void revalidar();
    }
  }, [navegacao.endereco, revalidar]);
  /**
   * A última vontade de cada tarefa enquanto o serviço não responde. A tela a mostra por
   * cima do que está gravado; a memória da consulta só recebe o que foi confirmado.
   */
  const vontades = useRef(new Map<string, Situacao>());
  const [queridas, setQueridas] = useState<ReadonlyMap<string, Situacao>>(new Map());
  const querer = (id: string, situacao: Situacao | null) => {
    if (situacao) vontades.current.set(id, situacao);
    else vontades.current.delete(id);
    setQueridas(new Map(vontades.current));
  };
  /** O pedido que não se confirmou, e o que se queria por último quando ele falhou. */
  const [falha, setFalha] = useState<{
    id: string;
    enviada: Situacao;
    querida: Situacao;
    motivo?: string;
  } | null>(null);
  const adicionar = useRef<HTMLButtonElement>(null);
  const emAndamento = useRef(new Set<string>());
  /** Operações sem resposta, para o próximo clique reenviar a mesma. */
  const semRecibo = useRef(new Map<string, Operacao>());

  /** Pela mesma regra do serviço: contagem, ordem e quem sai do bloco. */
  function mostrar(tarefa: TarefaDoDia) {
    alterar(({ hoje, fuso, tarefas }) =>
      montarTarefasDeHoje({
        hoje,
        fuso,
        tarefas: [...tarefas.filter((outra) => outra.id !== tarefa.id), tarefa],
      }),
    );
  }

  const comSituacao = (tarefa: TarefaDoDia, status: Situacao): TarefaDoDia => ({
    ...tarefa,
    status,
    completed_at: status === "done" ? relogio.agora() : null,
  });

  /** Um comando por tarefa de cada vez, até o gravado alcançar a última vontade. */
  async function enviarVontade(inicial: TarefaDoDia) {
    const { id } = inicial;
    let gravada = inicial;
    emAndamento.current.add(id);
    try {
      for (;;) {
        const status = vontades.current.get(id);
        if (!status || status === gravada.status) return;
        const command = status === "done" ? "concluirTarefa" : "reabrirTarefa";
        const anterior = semRecibo.current.get(id);
        const operacao =
          anterior?.command === command && anterior.observed_version === gravada.version
            ? anterior
            : criarOperacao(
                {
                  command,
                  entity_id: id,
                  observed_version: gravada.version,
                  changes: { status: { seen: gravada.status, next: status } },
                },
                { ids, relogio },
              );
        const falhou = (motivo?: string) =>
          setFalha({
            id,
            enviada: status,
            querida: vontades.current.get(id) ?? status,
            ...(motivo && { motivo }),
          });
        try {
          const recibo = await porta.enviar(operacao);
          semRecibo.current.delete(id);
          if (recibo.result !== "applied" || recibo.version === null) {
            falhou(recibo.message ?? "A tarefa mudou em outro lugar.");
            return;
          }
          gravada = { ...comSituacao(gravada, status), version: recibo.version };
          mostrar(gravada);
        } catch (erro) {
          semRecibo.current.set(id, operacao);
          const semSessao = erro instanceof FalhaDeDados && erro.codigo === "sem_sessao";
          falhou(semSessao ? erro.message : undefined);
          return;
        }
      }
    } finally {
      emAndamento.current.delete(id);
      querer(id, null);
      await revalidar();
    }
  }

  function concluir(id: string, concluida: boolean) {
    const gravada = ler()?.tarefas.find((tarefa) => tarefa.id === id);
    if (!gravada) return;
    setFalha(null);
    querer(id, concluida ? "done" : "open");
    if (!emAndamento.current.has(id)) void enviarVontade(gravada);
  }

  const diaDoRelogio = useDiaDeHoje(dados?.fuso ?? null);

  return {
    dados,
    erro,
    tentarDeNovo,
    demorado,
    atualizadoEm,
    revalidar,
    janela,
    setJanela,
    recuperada,
    criar,
    queridas,
    falha,
    adicionar,
    mostrar,
    concluir,
    diaDoRelogio,
    comSituacao,
  };
}

const ContextoDeTarefas = createContext<ReturnType<typeof useEstadoDeTarefas> | null>(null);

export function ProvedorDeTarefas({
  children,
  retomar = true,
}: {
  children: ReactNode;
  retomar?: boolean;
}) {
  const estado = useEstadoDeTarefas(retomar);
  return <ContextoDeTarefas.Provider value={estado}>{children}</ContextoDeTarefas.Provider>;
}

export function useTarefasDeHoje() {
  const estado = useContext(ContextoDeTarefas);
  if (!estado) throw new Error("Falta o ProvedorDeTarefas.");
  return estado;
}

export function ContadorDeTarefas() {
  const { dados, erro, queridas, diaDoRelogio, comSituacao } = useTarefasDeHoje();
  if (!dados || erro) return null;
  const { abertas } = montarTarefasDeHoje({
    hoje: diaDoRelogio && diaDoRelogio > dados.hoje ? diaDoRelogio : dados.hoje,
    fuso: dados.fuso,
    tarefas: dados.tarefas.map((tarefa) => {
      const querida = queridas.get(tarefa.id);
      return querida && querida !== tarefa.status ? comSituacao(tarefa, querida) : tarefa;
    }),
  });
  return abertas ? (
    <span className="menu-contador" role="status" aria-label={emAberto(abertas)}>
      {abertas}
    </span>
  ) : null;
}

export function TarefasDeHoje() {
  const {
    dados,
    erro,
    tentarDeNovo,
    revalidar,
    janela,
    setJanela,
    recuperada,
    criar,
    queridas,
    falha,
    adicionar,
    mostrar,
    concluir,
    diaDoRelogio,
    comSituacao,
  } = useTarefasDeHoje();
  const botaoAdicionar = (
    <Botao
      ref={adicionar}
      variante="suave"
      className="botao-icone"
      aria-label="Adicionar tarefa"
      onClick={criar}
    >
      <Icone nome="mais" />
    </Botao>
  );

  if (!dados) {
    return erro ? (
      <TelaEstado titulo={TITULO} descricao="Não foi possível carregar as tarefas." icone="erro">
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    ) : (
      <Bloco titulo={TITULO} icone="tarefas" className="tarefas-de-hoje">
        <Esqueleto rotulo="Carregando tarefas…" />
      </Bloco>
    );
  }

  const { fuso } = dados;
  const { tarefas, abertas, concluidas } = montarTarefasDeHoje({
    // Passada a meia-noite, a tela vira o dia com o que tem, mesmo sem a releitura.
    hoje: diaDoRelogio && diaDoRelogio > dados.hoje ? diaDoRelogio : dados.hoje,
    fuso,
    tarefas: dados.tarefas.map((tarefa) => {
      const querida = queridas.get(tarefa.id);
      return querida && querida !== tarefa.status ? comSituacao(tarefa, querida) : tarefa;
    }),
  });
  // Compara com o gravado: a leitura seguinte pode mostrar que o pedido chegou.
  const gravada = dados.tarefas.find((tarefa) => tarefa.id === falha?.id);
  const negada =
    falha && gravada && gravada.status !== falha.querida
      ? falha.querida
      : falha && gravada && gravada.status !== falha.enviada
        ? falha.enviada
        : null;
  const aviso =
    negada &&
    (falha?.motivo ??
      `Não foi possível ${negada === "done" ? "concluir" : "reabrir"}. Confira a conexão e tente de novo.`);
  return (
    <>
      <Bloco
        titulo={TITULO}
        icone="tarefas"
        className="tarefas-de-hoje"
        acao={botaoAdicionar}
        {...(tarefas.length > 0 && {
          contador: emAberto(abertas),
          progresso: {
            valor: concluidas,
            total: tarefas.length,
            rotulo: `${concluidas} de ${tarefas.length} concluídas`,
          },
        })}
      >
        {aviso ? (
          <p role="alert" className="erro">
            {aviso}
          </p>
        ) : (
          erro && (
            <p role="status" className="tarefas-desatualizadas">
              Não foi possível atualizar.
              <Botao variante="texto" onClick={tentarDeNovo}>
                Tentar de novo
              </Botao>
            </p>
          )
        )}
        {tarefas.length === 0 ? (
          <div className="tarefas-vazio">
            <p>Nenhuma tarefa para hoje.</p>
            <Botao variante="suave" onClick={criar}>
              Adicionar tarefa
            </Botao>
          </div>
        ) : (
          <Lista compacta aria-label={TITULO}>
            {tarefas.map((tarefa) => (
              <ItemLista
                key={tarefa.id}
                compacta
                titulo={tarefa.title}
                origem="Pessoal"
                detalhe={tarefa.status === "done" ? "Feita" : tarefa.atrasada ? "Atrasada" : "Hoje"}
                concluida={tarefa.status === "done"}
                onConcluir={(concluida) => concluir(tarefa.id, concluida)}
              />
            ))}
          </Lista>
        )}
      </Bloco>
      {janela !== null && (
        <NovaTarefa
          key={janela}
          fuso={fuso}
          recuperada={recuperada}
          retorno={adicionar}
          aoSalvar={(salva) => mostrar({ ...salva, completed_at: null })}
          aoMudar={() => void revalidar()}
          aoFechar={() => setJanela(null)}
        />
      )}
    </>
  );
}

/** O registro leva a leitura que o Painel acompanha sem conhecer tarefas. */
function useLeituraDoBloco() {
  const { dados, demorado, tentarDeNovo, atualizadoEm } = useTarefasDeHoje();
  return {
    disponivel: Boolean(dados),
    fuso: dados?.fuso ?? null,
    demorado,
    tentarDeNovo,
    atualizadoEm,
  };
}
export const blocoDeTarefasDeHoje = {
  id: "tarefas",
  titulo: TITULO,
  Bloco: TarefasDeHoje,
  acompanhamento: { consulta: "tarefasDeHoje", useLeitura: useLeituraDoBloco },
};
