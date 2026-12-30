"use client";

/** O bloco "Tarefas de hoje" do Painel e o formulário da primeira tarefa. */
import { diaCivil, instante, fuso as lerFuso, somarDias } from "@app/base/tempo";
import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje } from "@app/cliente/interface";
import {
  avisoSemConcluir,
  Bloco,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  Esqueleto,
  Icone,
  ItemLista,
  Lista,
  TelaEstado,
  useCliqueAntesDaCarga,
} from "@app/ui";
import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { respostaTarefasDeHoje, respostaTarefasDoSeuDia } from "./contrato.ts";
import {
  contarConcluidasHoje,
  type TarefasDeHoje as Hoje,
  montarTarefasDeHoje,
  montarTarefasDoSeuDia,
  type Situacao,
  type Tarefa,
  type TarefaDoDia,
} from "./dominio.ts";
import {
  type AcaoRegistradaDaBarra,
  type AcaoRegistradaDaTarefa,
  type ColunaRegistradaDaTarefa,
  LimiteDaAcaoRegistrada,
} from "./lib/acoes-registradas.tsx";
import { AvisoDaOrigem } from "./lib/aviso-de-origem.tsx";
import type { EscritaDeTarefasNoPainel, EstadoDaTarefaNoMac } from "./lib/escrita-local.ts";
import { type AcoesDaOrigem, ListaDeTarefas as ListaDeTarefasInterna } from "./lib/lista.tsx";
import { NovaTarefa } from "./lib/nova-tarefa.tsx";
import { retomarEnvio } from "./lib/retomada.ts";
import "./lib/tarefas.css";

export type {
  AcaoRegistradaDaBarra,
  AcaoRegistradaDaTarefa,
  ColunaRegistradaDaTarefa,
} from "./lib/acoes-registradas.tsx";

/** Só no diagnóstico do MS-27: a ordem do que a página fez. Não vai para a construcao. */
const anotarMs27 = (nota: string) => {
  const global = globalThis as { __ms27?: string[] };
  global.__ms27 ??= [];
  if (global.__ms27.at(-1) !== nota) global.__ms27.push(nota);
};
const temMs27 = (valor: unknown) => (JSON.stringify(valor) ?? "").includes("Tarefa MS27");

export { RascunhoRecuperado, ResolverConflito } from "./lib/conflito-de-sincronizacao.tsx";
export type { EscritaDeTarefasNoPainel, EstadoDaTarefaNoMac } from "./lib/escrita-local.ts";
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

function textoDoEnvio(estado: EstadoDaTarefaNoMac | undefined): string | undefined {
  if (estado?.acao?.tipo === "corrigir") return "Precisa de correção";
  if (estado?.acao?.tipo === "conferir") return "Confira a tarefa antes de enviar.";
  switch (estado?.situacao) {
    case "salvo_neste_aparelho":
      return "Salvo neste Mac";
    case "aguardando_envio":
    case "envio_parado":
      return "Aguardando envio";
    case "recebido":
      return "Recebido";
    case "em_conflito":
      return "Envio em conflito";
    case "precisa_correcao":
    case "precisa_de_atencao":
    case "defeito":
      return "Envio interrompido";
  }
}

function AvisoDoEnvio({
  tarefa,
  escrita,
  corrigir,
}: {
  tarefa: Tarefa;
  escrita: EscritaDeTarefasNoPainel;
  corrigir: (acionador: HTMLButtonElement, tarefa: Tarefa) => void;
}) {
  const descricao = useId();
  const [confirmando, setConfirmando] = useState(false);
  const [falha, setFalha] = useState(false);
  const estado = escrita.estado(tarefa.id);
  const texto = textoDoEnvio(estado);
  const acao = estado?.acao;
  if (!texto) return null;
  if (acao?.tipo === "corrigir") {
    return (
      <Botao variante="texto" onClick={(evento) => corrigir(evento.currentTarget, tarefa)}>
        {texto}
      </Botao>
    );
  }
  if (acao?.tipo !== "conferir") return <span>{texto}</span>;

  async function confirmar(operacao: string) {
    setFalha(false);
    setConfirmando(true);
    try {
      await escrita.confirmarReenvio(tarefa.id, operacao);
    } catch {
      setFalha(true);
    } finally {
      setConfirmando(false);
    }
  }

  return (
    <span>
      <span id={descricao} role={falha ? "alert" : undefined}>
        {falha ? "Não foi possível confirmar. Confira a tarefa antes de enviar." : texto}
      </span>{" "}
      <Botao
        variante="texto"
        aria-describedby={descricao}
        disabled={confirmando}
        onClick={() => void confirmar(acao.operacao)}
      >
        Enviar de novo
      </Botao>
    </span>
  );
}

function useEstadoDeTarefas(
  retomar: boolean,
  somenteLeitura: boolean,
  escrita?: EscritaDeTarefasNoPainel,
) {
  const { dados: porta, ids, relogio, navegacao } = useCliente();
  const observarRetomada = navegacao.observarRetomada;
  const enderecoAnterior = useRef(navegacao.endereco);
  /**
   * Cada abertura é uma janela nova. O evento de fechar chega depois de ela sumir: com um
   * sim ou não, um clique nesse intervalo não abriria nada.
   */
  const [janela, setJanela] = useState<{
    abertura: number;
    acionador: HTMLButtonElement | null;
    corrigida?: Tarefa;
  } | null>(null);
  const aberturas = useRef(0);
  const [recuperada, setRecuperada] = useState<Tarefa | null>(null);
  function abrir(acionador: HTMLButtonElement, corrigida?: Tarefa) {
    setRecuperada(null);
    setJanela({ abertura: ++aberturas.current, acionador, ...(corrigida && { corrigida }) });
  }
  const criar = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    if (!somenteLeitura) abrir(currentTarget);
  };
  const criarNoPainel = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    if (!somenteLeitura || escrita) abrir(currentTarget);
  };
  // Recarregado com um envio sem recibo: se ele chegou, a confirmação aparece agora.
  useEffect(() => {
    if (!retomar || somenteLeitura) return;
    let montado = true;
    void retomarEnvio(porta).then((antiga) => {
      if (!montado || !antiga?.tarefa || aberturas.current > 0) return;
      setRecuperada(antiga.tarefa);
      setJanela({ abertura: ++aberturas.current, acionador: null });
    });
    return () => {
      montado = false;
    };
  }, [porta, retomar, somenteLeitura]);
  const { dados, erro, tentarDeNovo, ler, alterar, revalidar, demorado, atualizadoEm } =
    useConsulta<Hoje>(blocoDeTarefasDeHoje.acompanhamento.consulta, {
      relerAoMontar: false,
      segurarEntrada: janela !== null,
      validar: validarTarefasDeHoje,
    });
  const prioridades = useConsulta("tarefasDoSeuDia", {
    validar(valor) {
      const resposta = respostaTarefasDoSeuDia.safeParse(valor);
      if (!resposta.success)
        throw new FalhaDeDados("formato_invalido", "Não foi possível ler as tarefas.");
      return {
        ...resposta.data,
        hoje: diaCivil(resposta.data.hoje),
        fuso: lerFuso(resposta.data.fuso),
        tarefas: resposta.data.tarefas.map((tarefa) => ({
          ...tarefa,
          id: tarefa.id as TarefaDoDia["id"],
          due_on: tarefa.due_on ? diaCivil(tarefa.due_on) : null,
          completed_at: tarefa.completed_at ? instante(tarefa.completed_at) : null,
        })),
      };
    },
  });
  const guardadasDoSeuDia = useRef(new Map<string, TarefaDoDia>());
  useEffect(() => {
    if (dados) anotarMs27(`P${temMs27(dados) ? "+" : "-"}`);
  }, [dados]);
  useEffect(() => {
    anotarMs27(`Pe${Number(!!escrita)}`);
    if (!escrita) return;
    const parar = escrita.observar(() => {
      void revalidar();
      void prioridades.revalidar();
    });
    // A fila pode terminar a primeira leitura antes de o Painel começar a observá-la.
    void revalidar();
    return parar;
  }, [escrita, revalidar, prioridades.revalidar]);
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
    causa?: unknown;
  } | null>(null);
  const adicionar = useRef<HTMLButtonElement>(null);
  const emAndamento = useRef(new Set<string>());
  /** Operações sem resposta, para o próximo clique reenviar a mesma. */
  const semRecibo = useRef(new Map<string, Operacao>());

  /** Pela mesma regra do serviço: contagem, ordem e quem sai do bloco. */
  function mostrar(tarefa: TarefaDoDia) {
    prioridades.alterar((atual) => ({
      ...atual,
      tarefas: montarTarefasDoSeuDia(
        [...atual.tarefas.filter((outra) => outra.id !== tarefa.id), tarefa],
        relogio.agora(),
        atual.fuso,
      ),
    }));
    guardadasDoSeuDia.current.set(tarefa.id, tarefa);
    alterar(({ hoje, fuso, tarefas, indisponiveis }) =>
      montarTarefasDeHoje({
        hoje,
        fuso,
        indisponiveis,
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
        const falhou = (motivo?: string, causa?: unknown) =>
          setFalha({
            id,
            enviada: status,
            querida: vontades.current.get(id) ?? status,
            ...(motivo && { motivo }),
            causa,
          });
        const gravarNoMac = escrita && (somenteLeitura || textoDoEnvio(escrita.estado(id)));
        try {
          if (gravarNoMac) {
            await escrita.concluir(gravada, status === "done");
            gravada = comSituacao(gravada, status);
            mostrar(gravada);
            continue;
          }
          const recibo = await porta.enviar(operacao);
          semRecibo.current.delete(id);
          if (recibo.result !== "applied" || recibo.version === null) {
            falhou(recibo.message ?? "A tarefa mudou em outro lugar.");
            return;
          }
          gravada = { ...comSituacao(gravada, status), version: recibo.version };
          mostrar(gravada);
        } catch (erro) {
          if (erro instanceof FalhaGuardadaNaFila && erro.entityId === id) {
            semRecibo.current.delete(id);
            gravada = comSituacao(gravada, status);
            mostrar(gravada);
            continue;
          }
          if (!gravarNoMac) semRecibo.current.set(id, operacao);
          const semSessao = erro instanceof FalhaDeDados && erro.codigo === "sem_sessao";
          falhou(semSessao ? erro.message : undefined, erro);
          return;
        }
      }
    } finally {
      emAndamento.current.delete(id);
      querer(id, null);
      await revalidar();
      await prioridades.revalidar();
    }
  }

  function concluir(id: string, concluida: boolean) {
    if (somenteLeitura && !escrita) return;
    const gravada =
      ler()?.tarefas.find((tarefa) => tarefa.id === id) ??
      prioridades.ler()?.tarefas.find((tarefa) => tarefa.id === id) ??
      guardadasDoSeuDia.current.get(id);
    if (!gravada || gravada.source) return;
    guardadasDoSeuDia.current.set(id, gravada);
    setFalha(null);
    querer(id, concluida ? "done" : "open");
    if (!emAndamento.current.has(id)) void enviarVontade(gravada);
  }

  const diaDoRelogio = useDiaDeHoje(dados?.fuso ?? null);
  // Na virada sem rede, todos usam o dia do relógio com as tarefas da última leitura.
  const hoje =
    dados &&
    montarTarefasDeHoje({
      hoje: diaDoRelogio && diaDoRelogio > dados.hoje ? diaDoRelogio : dados.hoje,
      fuso: dados.fuso,
      indisponiveis: dados.indisponiveis,
      tarefas: dados.tarefas.map((tarefa) => {
        const querida = queridas.get(tarefa.id);
        return querida && querida !== tarefa.status ? comSituacao(tarefa, querida) : tarefa;
      }),
    });

  return {
    dados,
    hoje,
    erro,
    tentarDeNovo,
    demorado,
    atualizadoEm,
    prioridades,
    queridas,
    revalidar,
    janela,
    setJanela,
    recuperada,
    criar,
    criarNoPainel,
    escrita,
    corrigir: abrir,
    falha,
    adicionar,
    mostrar,
    concluir,
    somenteLeitura,
  };
}

interface AcoesExtras {
  acoesExtras?: readonly AcaoRegistradaDaTarefa[] | undefined;
  acoesDaBarra?: readonly AcaoRegistradaDaBarra[] | undefined;
  colunaExtra?: ColunaRegistradaDaTarefa | undefined;
}

const ContextoDeTarefas = createContext<
  | (ReturnType<typeof useEstadoDeTarefas> &
      AcoesExtras & { motivoIndisponivel?: string | undefined })
  | null
>(null);

export function ProvedorDeTarefas({
  children,
  retomar = true,
  somenteLeitura = false,
  motivoIndisponivel,
  acoesExtras,
  acoesDaBarra,
  colunaExtra,
  escrita,
}: {
  children: ReactNode;
  escrita?: EscritaDeTarefasNoPainel | undefined;
  retomar?: boolean;
  somenteLeitura?: boolean;
  motivoIndisponivel?: string | undefined;
} & AcoesExtras) {
  const estado = useEstadoDeTarefas(retomar, somenteLeitura, escrita);
  return (
    <ContextoDeTarefas.Provider
      value={{ ...estado, acoesExtras, acoesDaBarra, colunaExtra, motivoIndisponivel }}
    >
      {children}
    </ContextoDeTarefas.Provider>
  );
}

export function useTarefasDeHoje() {
  const estado = useContext(ContextoDeTarefas);
  if (!estado) throw new Error("Falta o ProvedorDeTarefas.");
  return estado;
}

export function useItensDeTarefasDoSeuDia() {
  const { prioridades, queridas, concluir, somenteLeitura, escrita, falha } = useTarefasDeHoje();
  const { navegacao } = useCliente();
  const semPermissao =
    prioridades.erro instanceof FalhaDeDados && prioridades.erro.codigo === "sem_permissao";
  const itens = (semPermissao ? [] : (prioridades.dados?.tarefas ?? [])).flatMap((tarefa) => {
    if (!tarefa.due_on || (queridas.get(tarefa.id) ?? tarefa.status) === "done") return [];
    return [
      {
        id: tarefa.id,
        registro: `tarefa:${tarefa.id}`,
        titulo: tarefa.title,
        dia: tarefa.due_on,
        hora: tarefa.due_time ?? null,
        origem: tarefa.source?.name ?? "Tarefas",
        selecionar: () => {
          navegacao.irPara("/tarefas");
          const endereco = new URL(location.href);
          endereco.searchParams.set("tarefa", tarefa.id);
          history.replaceState(history.state, "", endereco);
        },
        ...(!tarefa.source &&
          !(somenteLeitura && !escrita) && {
            concluir: (valor: boolean) => concluir(tarefa.id, valor),
          }),
      },
    ];
  });
  return {
    id: "tarefas",
    fuso: prioridades.dados?.fuso ?? null,
    mensagem:
      prioridades.erro instanceof FalhaDeDados && prioridades.erro.codigo === "sem_permissao"
        ? "Você não tem acesso às tarefas."
        : "Não foi possível atualizar as tarefas.",
    itens,
    erro: prioridades.erro || falha,
    carregando: !prioridades.dados && !prioridades.erro,
    tentarDeNovo: prioridades.tentarDeNovo,
  };
}

/** Resumo aberto pelo Painel; a origem das tarefas continua sendo o provedor compartilhado. */
export function JanelaDeTarefasDoPainel({
  acionador,
  aoFechar,
}: {
  acionador: HTMLButtonElement | null;
  aoFechar: () => void;
}) {
  const { navegacao } = useCliente();
  const { prioridades, dados, escrita, somenteLeitura, motivoIndisponivel, mostrar, revalidar } =
    useTarefasDeHoje();
  const lista = useConsulta<{ tarefas: Tarefa[]; indisponiveis?: string[] }>("listaDeTarefas");
  const dialogo = useRef<HTMLDialogElement>(null);
  const nome = useId();
  const retorno = useRef<HTMLButtonElement | null>(acionador);
  const [prazo, setPrazo] = useState<"hoje" | "amanha" | null>(null);
  useEffect(() => {
    if (prazo === null && dialogo.current && !dialogo.current.open) dialogo.current.showModal();
  }, [prazo]);
  const bloqueada = somenteLeitura && !escrita;
  const abertas = (lista.dados?.tarefas ?? []).filter(
    (tarefa) => tarefa.status !== "done" && tarefa.status !== "cancelled",
  );
  const externas = abertas.filter((tarefa) => tarefa.source?.id === "clickup").slice(0, 2);
  const dia = prioridades.dados?.hoje;
  const amanha = dia && abertas.find((tarefa) => tarefa.due_on === somarDias(dia, 1));
  function abrirTarefa(id: Tarefa["id"]) {
    aoFechar();
    navegacao.irPara("/tarefas");
    const endereco = new URL(location.href);
    endereco.searchParams.set("tarefa", id);
    history.replaceState(history.state, "", endereco);
  }
  if (prazo !== null && dados) {
    return (
      <NovaTarefa
        prazoInicial={prazo}
        fuso={dados.fuso}
        voltar="Voltar ao painel"
        acionador={acionador}
        retorno={retorno}
        indisponivel={bloqueada}
        motivoIndisponivel={motivoIndisponivel}
        salvarNesteMac={
          escrita && somenteLeitura
            ? (pedido, zona, manterPrazo) => escrita.salvar(pedido, zona, undefined, manterPrazo)
            : undefined
        }
        aoSalvar={(salva) => mostrar({ ...salva, completed_at: salva.completed_at ?? null })}
        aoMudar={() => void revalidar()}
        aoFechar={aoFechar}
      />
    );
  }
  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      aria-labelledby={nome}
      className="resumo-tarefas"
      onClose={aoFechar}
    >
      <DialogoCabecalho>
        <h2 id={nome}>Tarefas</h2>
        <Botao
          variante="suave"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={() => dialogo.current?.close()}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>Tarefas do ClickUp e próximos prazos.</p>
        {!lista.dados && !lista.erro && <Esqueleto rotulo="Carregando tarefas…" />}
        {lista.erro && (
          <p role="status">
            Não foi possível atualizar as tarefas.{" "}
            <Botao variante="texto" onClick={lista.tentarDeNovo}>
              Tentar de novo
            </Botao>
          </p>
        )}
        <AvisoDaOrigem indisponiveis={lista.dados?.indisponiveis} tentar={lista.tentarDeNovo} />
        <ul className="resumo-tarefas-lista">
          {externas.map((tarefa) => (
            <li key={tarefa.id}>
              <Botao variante="texto" onClick={() => abrirTarefa(tarefa.id)}>
                <Icone nome="vinculo" />
                <span>{tarefa.title}</span>
                <Icone nome="avancar" />
              </Botao>
            </li>
          ))}
          <li>
            <Botao
              variante="texto"
              disabled={bloqueada || !dados}
              aria-describedby={bloqueada ? motivoIndisponivel : undefined}
              onClick={() => setPrazo("hoje")}
            >
              <Icone nome="mais" />
              <span>Nova tarefa</span>
              <Icone nome="avancar" />
            </Botao>
          </li>
        </ul>
        {amanha && (
          <Botao variante="texto" onClick={() => abrirTarefa(amanha.id)}>
            Amanhã · {amanha.title}
          </Botao>
        )}
        <Botao
          variante="texto"
          disabled={bloqueada || !dados}
          aria-describedby={bloqueada ? motivoIndisponivel : undefined}
          onClick={() => setPrazo("amanha")}
        >
          Adicionar para amanhã
        </Botao>
      </DialogoCorpo>
    </Dialogo>
  );
}

export function ContadorDeTarefas() {
  const { hoje, erro } = useTarefasDeHoje();
  if (!hoje || erro) return null;
  const { abertas } = hoje;
  return abertas ? (
    <span className="menu-contador" role="status" aria-label={emAberto(abertas)}>
      {abertas}
    </span>
  ) : null;
}

export function TarefasDeHoje({
  aoAbrir,
}: {
  aoAbrir?: ((acionador: HTMLButtonElement) => void) | undefined;
} = {}) {
  const [ocultarReserva, setOcultarReserva] = useState(false);
  const { abrirEntradaAoPerderSessao, navegacao } = useCliente();
  const {
    dados,
    hoje,
    erro,
    tentarDeNovo,
    revalidar,
    janela,
    setJanela,
    recuperada,
    criarNoPainel,
    escrita,
    corrigir,
    falha,
    adicionar,
    mostrar,
    concluir,
    somenteLeitura,
    motivoIndisponivel,
    acoesExtras,
    prioridades,
  } = useTarefasDeHoje();
  const bloqueada = somenteLeitura && !escrita;
  const antesDaCarga = useCliqueAntesDaCarga(adicionar, "adicionar-tarefa");
  function abrirNoPainel(id: Tarefa["id"]) {
    navegacao.irPara("/tarefas");
    const endereco = new URL(location.href);
    endereco.searchParams.set("tarefa", id);
    history.replaceState(history.state, "", endereco);
  }
  const botaoAdicionar = (
    <Botao
      ref={adicionar}
      variante="suave"
      className="botao-icone"
      aria-label="Adicionar tarefa"
      aria-describedby={bloqueada ? motivoIndisponivel : undefined}
      disabled={bloqueada}
      onClick={criarNoPainel}
      {...antesDaCarga}
    >
      <Icone nome="mais" />
    </Botao>
  );

  if (!dados || !hoje) {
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

  const { fuso, tarefas } = hoje;
  const concluidas = contarConcluidasHoje(hoje);
  const paraReserva = tarefas.find((tarefa) => !tarefa.source && tarefa.status !== "done");
  const reserva = acoesExtras?.find((acao) => acao.id === "reservar-tempo");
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
      avisoSemConcluir(
        `Não foi possível ${negada === "done" ? "concluir" : "reabrir"}. Confira a conexão e tente de novo.`,
        falha?.causa,
      ));
  return (
    <>
      <Bloco
        titulo={TITULO}
        icone="tarefas"
        className="tarefas-de-hoje"
        aoAbrirTitulo={aoAbrir}
        acao={botaoAdicionar}
        {...(tarefas.length > 0 && {
          contador: `${concluidas} de ${tarefas.length} concluídas`,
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
        <AvisoDaOrigem
          indisponiveis={hoje.indisponiveis}
          tentar={() => {
            tentarDeNovo();
            void prioridades.revalidar();
          }}
        />
        {tarefas.length === 0 ? (
          <div className="tarefas-vazio">
            <p>Nenhuma tarefa para hoje.</p>
            <Botao
              variante="suave"
              disabled={bloqueada}
              aria-describedby={bloqueada ? motivoIndisponivel : undefined}
              onClick={criarNoPainel}
              {...antesDaCarga}
            >
              Adicionar tarefa
            </Botao>
          </div>
        ) : (
          <Lista compacta aria-label={TITULO}>
            {tarefas.map((tarefa) => {
              if (tarefa.source)
                return (
                  <li key={tarefa.id} className="item-lista item-lista--compacta">
                    <button
                      type="button"
                      className="item-lista-conteudo"
                      onClick={() => abrirNoPainel(tarefa.id)}
                    >
                      <span className="item-lista-titulo">{tarefa.title}</span>
                      <span className="item-lista-origem item-lista-origem--externa">
                        {tarefa.source.name} · {tarefa.source.original_status}
                        {tarefa.source.pending && " · Delegação pendente"}
                      </span>
                    </button>
                    <span className="item-lista-detalhe">
                      {tarefa.atrasada ? "Atrasada" : (tarefa.due_time ?? "Hoje")}
                    </span>
                  </li>
                );
              return (
                <ItemLista
                  comandoDaCaixa="tarefas.concluir"
                  {...(!bloqueada && { chaveAntesDaCarga: `marcar-tarefa:${tarefa.id}` })}
                  key={tarefa.id}
                  compacta
                  titulo={tarefa.title}
                  origem=""
                  detalhe={
                    tarefa.status === "done"
                      ? "Feita"
                      : tarefa.atrasada
                        ? "Atrasada"
                        : (tarefa.due_time ?? "Hoje")
                  }
                  concluida={tarefa.status === "done"}
                  motivoIndisponivel={bloqueada ? motivoIndisponivel : undefined}
                  vinculo={
                    escrita &&
                    textoDoEnvio(escrita.estado(tarefa.id)) && (
                      <AvisoDoEnvio tarefa={tarefa} escrita={escrita} corrigir={corrigir} />
                    )
                  }
                  {...(!bloqueada && {
                    onConcluir: (concluida: boolean) => concluir(tarefa.id, concluida),
                  })}
                  {...(acoesExtras?.length && { onSelecionar: () => abrirNoPainel(tarefa.id) })}
                />
              );
            })}
          </Lista>
        )}
        {!bloqueada &&
          !erro &&
          !ocultarReserva &&
          tarefas.length === 1 &&
          paraReserva &&
          reserva && (
            <div className="tarefas-sugestao-reserva">
              <p>Quer reservar um horário para essa tarefa?</p>
              <p>Separe 30 minutos na sua agenda pessoal.</p>
              <LimiteDaAcaoRegistrada>
                <reserva.Acao tarefa={paraReserva} contexto="painel" />
              </LimiteDaAcaoRegistrada>
              <Botao variante="texto" onClick={() => setOcultarReserva(true)}>
                Agora não
              </Botao>
            </div>
          )}
      </Bloco>
      {janela !== null && (
        <NovaTarefa
          voltar="Voltar ao painel"
          key={janela.abertura}
          acionador={janela.acionador}
          fuso={fuso}
          recuperada={recuperada}
          indisponivel={bloqueada}
          motivoIndisponivel={motivoIndisponivel}
          tarefaInicial={janela.corrigida}
          motivoDaCorrecao={janela.corrigida && escrita?.estado(janela.corrigida.id)?.motivo}
          salvarNesteMac={
            escrita && (somenteLeitura || janela.corrigida)
              ? (pedido, zona, manterPrazo) =>
                  escrita.salvar(pedido, zona, janela.corrigida, manterPrazo)
              : undefined
          }
          avisoDaSessao={
            abrirEntradaAoPerderSessao &&
            erro instanceof FalhaDeDados &&
            erro.codigo === "sem_sessao"
              ? erro.message
              : undefined
          }
          retorno={adicionar}
          aoSalvar={(salva) => mostrar({ ...salva, completed_at: salva.completed_at ?? null })}
          aoMudar={() => void revalidar()}
          aoFechar={() => setJanela((atual) => (atual === janela ? null : atual))}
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
  lugar: { coluna: "larga" as const, ordem: 1 },
};

/** Lista e Painel usam a mesma leitura e a mesma atualização em memória. */
export function ListaDeTarefas({
  acoesExtras,
  acoesDaBarra,
  acoesDaOrigem,
}: AcoesExtras & { acoesDaOrigem?: AcoesDaOrigem | undefined }) {
  const {
    dados,
    hoje,
    erro,
    tentarDeNovo,
    acoesExtras: acoesDoProvedor,
    acoesDaBarra: barraDoProvedor,
    colunaExtra,
    escrita,
    corrigir,
    mostrar,
    criar,
    criarNoPainel,
    adicionar,
    janela,
    setJanela,
    recuperada,
    revalidar,
    somenteLeitura,
    motivoIndisponivel,
  } = useTarefasDeHoje();
  const [criada, setCriada] = useState<Tarefa | null>(null);
  return (
    <>
      <ListaDeTarefasInterna
        observarAlteracoes={escrita?.observar}
        acoesExtras={acoesExtras ?? acoesDoProvedor}
        acoesDaOrigem={acoesDaOrigem}
        acoesDaBarra={acoesDaBarra ?? barraDoProvedor}
        colunaExtra={colunaExtra}
        avisoDoEnvio={
          escrita
            ? (tarefa) =>
                textoDoEnvio(escrita.estado(tarefa.id)) && (
                  <span className="tarefas-envio">
                    <AvisoDoEnvio tarefa={tarefa} escrita={escrita} corrigir={corrigir} />
                  </span>
                )
            : undefined
        }
        hoje={hoje ?? null}
        erroDoDia={erro}
        relerDia={tentarDeNovo}
        mostrar={mostrar}
        relerHoje={revalidar}
        criar={somenteLeitura && escrita ? criarNoPainel : criar}
        criada={criada}
        retorno={adicionar}
        somenteLeitura={somenteLeitura}
        escritaLocal={escrita}
        motivoIndisponivel={motivoIndisponivel}
      />
      {janela !== null && dados && (
        <NovaTarefa
          voltar="Voltar às tarefas"
          key={janela.abertura}
          acionador={janela.acionador}
          fuso={dados.fuso}
          recuperada={recuperada}
          indisponivel={somenteLeitura && !escrita && !janela.corrigida}
          motivoIndisponivel={motivoIndisponivel}
          tarefaInicial={janela.corrigida}
          motivoDaCorrecao={janela.corrigida && escrita?.estado(janela.corrigida.id)?.motivo}
          salvarNesteMac={
            escrita && (somenteLeitura || janela.corrigida)
              ? (pedido, zona, manterPrazo) =>
                  escrita.salvar(pedido, zona, janela.corrigida, manterPrazo)
              : undefined
          }
          retorno={adicionar}
          aoSalvar={(salva) => {
            setCriada(salva);
            mostrar({ ...salva, completed_at: salva.completed_at ?? null });
          }}
          aoMudar={() => void revalidar()}
          aoFechar={() => setJanela((atual) => (atual === janela ? null : atual))}
        />
      )}
    </>
  );
}
