"use client";

import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  paredeDe,
  somarDias,
} from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useJanelaAberta,
  useJanelaComRascunho,
} from "@app/cliente/interface";
import {
  avisoSemServico,
  Bloco,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  PerguntaDeDescarte,
} from "@app/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { novaReserva, respostaAgendaDoPainel, respostaAgendaDoSeuDia } from "./contrato.ts";
import { DURACAO_MAXIMA_MINUTOS } from "./dominio.ts";
import { useAbertura } from "./lib/abertura.ts";
import { DetalheExterno } from "./lib/detalhe-externo.tsx";
import { JanelaDaAgenda } from "./lib/janela-evento.tsx";

export {
  type EscritaDaAgendaNoMac,
  type EstadoDaAgendaNoMac,
  type MudancaPresa,
  ProvedorDaAgendaNoMac,
} from "./lib/no-mac.tsx";

import { useAgendaLocal, useSaidaDaAgenda } from "./lib/local.tsx";

export { AgendaLocal } from "./lib/local.tsx";

import { reconhecerFiltroLido, useMascaraDoFiltro } from "./lib/mascara-filtro.ts";
import { Participantes } from "./lib/participantes.tsx";
import { HorariosJaReservados, useReservasDaTarefa } from "./lib/reservas-da-tarefa.tsx";
import {
  avisoDaReservaIncerta,
  prepararReserva,
  reservaPendente,
} from "./lib/reservas-pendentes.ts";
import { faltaRespostaDaAgenda, type HorarioDaSemana } from "./lib/semana.ts";
import { solicitarAberturaDoPainel, telaDaAgenda } from "./lib/tela-agenda.tsx";

export {
  type AcaoRegistradaDoEvento,
  type EventoParaAcao,
  ProvedorDeAcoesDaAgenda,
} from "./lib/acoes-registradas.tsx";
export { telaDaAgenda };

import "./lib/agenda.css";

const CONSULTA_DO_PAINEL = "agendaDoPainel";
const nomesDasCategorias = {
  meetings: "Reuniões",
  work: "Trabalho",
  study: "Estudos",
  personal: "Pessoal",
};
const duracoes = [15, 30, 45, 60, 75, 90, 105, 120];
const diaCurto = new Intl.DateTimeFormat("pt-BR", { weekday: "narrow", timeZone: "UTC" });
const diaCompleto = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

function useAgendaDoPainel() {
  return useConsulta(CONSULTA_DO_PAINEL, {
    validar(valor) {
      const resposta = respostaAgendaDoPainel.safeParse(valor);
      if (!resposta.success)
        throw new FalhaDeDados("formato_invalido", "Não foi possível ler a Agenda.");
      return resposta.data;
    },
  });
}

export function useAgendaDisponivel() {
  return !!useAgendaDoPainel().dados;
}

/** Origem registrada pela casca para o Painel; não usa cópia sem rede. */
export function useItensDaAgendaDoSeuDia() {
  const { relogio, navegacao, dados } = useCliente();
  const leitura = useConsulta("agendaDoSeuDia", {
    validar(valor) {
      const resposta = respostaAgendaDoSeuDia.safeParse(valor);
      if (!resposta.success)
        throw new FalhaDeDados("formato_invalido", "Não foi possível ler a Agenda.");
      return resposta.data;
    },
  });
  const [agora, setAgora] = useState(() => relogio.agora());
  useEffect(() => {
    const futuros =
      leitura.dados?.occurrences
        .map((oc) => Date.parse(oc.ends_at))
        .filter((fim) => fim > Date.parse(agora)) ?? [];
    if (!futuros.length) return;
    const espera = Math.max(1, Math.min(...futuros) - Date.parse(agora));
    const timer = setTimeout(
      () => {
        setAgora(relogio.agora());
        void leitura.revalidar();
      },
      Math.min(espera, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [agora, leitura.dados, leitura.revalidar, relogio]);
  const fuso = leitura.dados?.time_zone;
  const itens =
    !fuso || leitura.erro
      ? []
      : (leitura.dados?.occurrences ?? []).flatMap((oc) => {
          if ("busy" in oc || oc.ends_at <= agora) return [];
          const parede = paredeDe(oc.starts_at, fuso);
          const inicio = diaCivilDe(oc.starts_at, fuso);
          const hoje = diaCivilDe(agora, fuso);
          return [
            {
              id: `${oc.event_id}:${oc.original_date}`,
              registro: oc.task_id
                ? `tarefa:${oc.task_id}`
                : `agenda:${oc.event_id}:${oc.original_date}`,
              titulo: oc.title,
              dia: [inicio, hoje].sort().at(-1) ?? hoje,
              hora: oc.schedule.time === null ? null : parede.slice(11, 16),
              origem: "Agenda",
              selecionar: () => {
                const { task_id, location, ...resto } = oc;
                solicitarAberturaDoPainel(dados.conta, {
                  ...resto,
                  ...(task_id && { task_id }),
                  ...(location !== undefined && { location }),
                });
                navegacao.irPara("/agenda");
              },
            },
          ];
        });
  return {
    id: "agenda",
    fuso: fuso ?? null,
    mensagem:
      leitura.erro instanceof FalhaDeDados && leitura.erro.codigo === "sem_permissao"
        ? "Você não tem acesso à Agenda."
        : faltaRespostaDaAgenda(leitura.erro)
          ? avisoSemServico("A Agenda precisa de internet para carregar os compromissos.")
          : "Não foi possível atualizar a Agenda.",
    itens,
    erro: leitura.erro,
    carregando: !leitura.dados && !leitura.erro,
    tentarDeNovo: leitura.tentarDeNovo,
  };
}

function useLeituraDoBloco() {
  const { dados, atualizadoEm, demorado, tentarDeNovo } = useAgendaDoPainel();
  return {
    disponivel: Boolean(dados),
    fuso: dados?.time_zone ?? null,
    atualizadoEm,
    demorado,
    tentarDeNovo,
  };
}

function AgendaDoPainel() {
  const local = useAgendaLocal();
  const { dados, erro, tentarDeNovo } = useAgendaDoPainel();
  const { navegacao, dados: clienteDados } = useCliente();
  const mascara = useMascaraDoFiltro(clienteDados.conta);
  useEffect(() => {
    if (mascara && dados?.google)
      reconhecerFiltroLido(clienteDados.conta, dados.google.filter, dados.google.version);
  }, [clienteDados.conta, dados, mascara]);
  const nova = useJanelaAberta<HTMLElement>();
  const acaoNova = useRef<HTMLButtonElement>(null);
  const externa = useJanelaAberta<{
    ocorrencia: HorarioDaSemana;
    acionador: HTMLElement;
  }>();
  const verAgenda = (
    <a
      className="agenda-ver"
      href={telaDaAgenda.endereco}
      aria-label="Ver agenda"
      onClick={(evento) => {
        if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
        evento.preventDefault();
        navegacao.irPara(telaDaAgenda.endereco);
      }}
    >
      <Icone nome="seta-diagonal" />
    </a>
  );
  if (!dados && !erro) {
    return (
      <Bloco titulo="Agenda" icone="calendario" className="agenda-do-painel" acao={verAgenda}>
        <Esqueleto
          rotulo="Carregando Agenda…"
          modelo={
            <>
              <ol className="agenda-dias">
                {["seg", "ter", "qua", "qui", "sex", "sáb", "dom"].map((dia) => (
                  <li key={dia}>
                    <time>
                      <span>{dia}.</span>
                      <strong>00</strong>
                    </time>
                  </li>
                ))}
              </ol>
              <Botao variante="texto">
                <Icone nome="mais" tamanho={16} /> Adicionar compromisso
              </Botao>
            </>
          }
        />
      </Bloco>
    );
  }
  const semPermissao = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const semConexao = !local && faltaRespostaDaAgenda(erro);
  if (!dados) {
    return (
      <Bloco titulo="Agenda" icone="calendario">
        <p role="status">
          {semPermissao
            ? "Você não tem acesso à Agenda."
            : semConexao
              ? avisoSemServico("A Agenda precisa de internet para carregar os compromissos.")
              : "Não foi possível ler a Agenda."}
        </p>
        {!semPermissao && (
          <Botao variante="texto" onClick={tentarDeNovo}>
            Tentar novamente
          </Botao>
        )}
      </Bloco>
    );
  }
  const ocorrencias = mascara
    ? dados.occurrences.filter((item) => {
        if ("busy" in item) return false;
        if (item.external)
          return !item.external.sources.some((origem) =>
            mascara.hidden_connections.includes(origem.connection_id),
          );
        return mascara.own_visible;
      })
    : dados.occurrences;
  const semana = Array.from({ length: 7 }, (_, indice) => somarDias(dados.starts_on, indice));
  const horario = new Intl.DateTimeFormat("pt-BR", {
    timeZone: dados.time_zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  return (
    <Bloco titulo="Agenda" icone="calendario" className="agenda-do-painel" acao={verAgenda}>
      {dados.google?.accounts
        .filter(
          (conta) => !(mascara ?? dados.google?.filter)?.hidden_connections.includes(conta.id),
        )
        .map((conta) =>
          conta.status === "needs_reconnect" ? (
            <p role="status" key={conta.id}>
              {conta.label}: precisa reconectar.{" "}
              <Botao variante="texto" onClick={() => navegacao.irPara("/ajustes/conexoes")}>
                Reconectar
              </Botao>
            </p>
          ) : conta.delayed_since ? (
            <p role="status" key={conta.id}>
              {conta.label} sem atualizar desde {horario.format(new Date(conta.delayed_since))}.
            </p>
          ) : null,
        )}
      {erro && (
        <p role="status">
          {semConexao
            ? avisoSemServico("A Agenda precisa de internet para atualizar.")
            : "Não foi possível atualizar a Agenda."}
        </p>
      )}
      <ol className="agenda-dias" aria-label="Dias da semana">
        {semana.map((dia) => {
          const data = new Date(`${dia}T00:00:00Z`);
          return (
            <li key={dia}>
              <time dateTime={dia} aria-current={dia === dados.today ? "date" : undefined}>
                <span aria-hidden="true">{diaCurto.format(data)}</span>
                <strong aria-hidden="true">{Number(dia.slice(8))}</strong>
                <span className="leitor">{diaCompleto.format(data)}</span>
              </time>
            </li>
          );
        })}
      </ol>
      {ocorrencias.length === 0 ? (
        <Botao
          ref={acaoNova}
          variante="texto"
          onClick={(evento) => nova.abrir(evento.currentTarget)}
        >
          <Icone nome="mais" tamanho={16} /> Adicionar compromisso
        </Botao>
      ) : (
        <ol className="agenda-proximos" aria-label="Próximos compromissos">
          {ocorrencias.map((ocorrencia, indice) => {
            const ocupado = "busy" in ocorrencia;
            const inicio = new Date(ocorrencia.starts_at);
            const dia = diaCivilDe(ocorrencia.starts_at, dados.time_zone);
            const diaExtenso = diaCompleto.format(new Date(`${dia}T00:00:00Z`));
            const textoDoDia =
              dia === somarDias(dados.today, 1) ? `Amanhã, ${diaExtenso}` : diaExtenso;
            return (
              <li
                key={
                  ocupado
                    ? `ocupado-${indice}`
                    : `${ocorrencia.event_id}-${ocorrencia.original_date}`
                }
              >
                <time dateTime={ocorrencia.starts_at}>
                  {dia !== dados.today && <span>{textoDoDia}</span>}
                  <strong>
                    {!ocupado && ocorrencia.schedule.time === null
                      ? "Dia inteiro"
                      : horario.format(inicio)}
                  </strong>
                  {(ocupado || ocorrencia.schedule.time !== null) && (
                    <span>{horario.format(new Date(ocorrencia.ends_at))}</span>
                  )}
                </time>
                {!ocupado && ocorrencia.external ? (
                  <button
                    type="button"
                    className="agenda-compromisso agenda-externo-no-painel"
                    data-categoria={ocorrencia.category}
                    data-recusado={ocorrencia.external.response === "recusado" || undefined}
                    onClick={(evento) =>
                      externa.abrir({
                        ocorrencia: ocorrencia as HorarioDaSemana,
                        acionador: evento.currentTarget,
                      })
                    }
                  >
                    <strong>{ocorrencia.title}</strong>
                    <Participantes ocorrencia={ocorrencia as HorarioDaSemana} limite={3} />
                    <span>
                      {ocorrencia.external.sources
                        .map((origem) => origem.connection_label)
                        .join(", ")}{" "}
                      ·{" "}
                      {ocorrencia.external.response === "sem_resposta"
                        ? "Sem resposta"
                        : ocorrencia.external.response}
                    </span>
                  </button>
                ) : local && !ocupado ? (
                  <button
                    type="button"
                    className="agenda-compromisso agenda-externo-no-painel"
                    data-categoria={ocorrencia.category}
                    onClick={() => {
                      solicitarAberturaDoPainel(clienteDados.conta, ocorrencia as HorarioDaSemana);
                      navegacao.irPara(telaDaAgenda.endereco);
                    }}
                  >
                    <strong>{ocorrencia.title}</strong>
                    <span>
                      {ocorrencia.task_id
                        ? "Reserva de tempo"
                        : nomesDasCategorias[ocorrencia.category]}
                    </span>
                  </button>
                ) : (
                  <div
                    className="agenda-compromisso"
                    data-categoria={ocupado ? undefined : ocorrencia.category}
                  >
                    <strong>{ocupado ? "Ocupado" : ocorrencia.title}</strong>
                    {!ocupado && (
                      <span>
                        {ocorrencia.task_id
                          ? "Reserva de tempo"
                          : nomesDasCategorias[ocorrencia.category]}
                      </span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {nova.montar((acionador, fechar) => (
        <JanelaDaAgenda
          janela={{ modo: "nova", posicao: { dia: diaCivil(dados.today), minuto: 480 }, acionador }}
          fuso={dados.time_zone}
          avisoDaSemana={null}
          focoAlternativo={acaoNova}
          aoFechar={fechar}
          aoSalvar={() => tentarDeNovo()}
          aoReler={tentarDeNovo}
        />
      ))}
      {externa.montar(({ ocorrencia, acionador }, fechar) => (
        <DetalheExterno
          ocorrencia={ocorrencia}
          acionador={acionador}
          fuso={dados.time_zone}
          versao={dados.google?.version}
          aoAtualizar={tentarDeNovo}
          aoFechar={() => {
            fechar();
            tentarDeNovo();
          }}
        />
      ))}
    </Bloco>
  );
}

export const blocoDaAgenda = {
  id: "agenda",
  titulo: "Agenda",
  Bloco: AgendaDoPainel,
  acompanhamento: { consulta: CONSULTA_DO_PAINEL, useLeitura: useLeituraDoBloco },
  lugar: { coluna: "estreita" as const, ordem: 1 },
};

type TarefaDaReserva = { id: string; title: string };

function CamposDaReserva({
  tarefa,
  fuso,
  hoje,
  fechar,
  ocupada,
  setOcupada,
  aoReservar,
  aoSalvar,
}: {
  tarefa: TarefaDaReserva;
  fuso: Fuso;
  hoje: DiaCivil;
  fechar: () => void;
  ocupada: boolean;
  setOcupada: (ocupada: boolean) => void;
  aoReservar: () => void;
  aoSalvar: () => void;
}) {
  const cliente = useCliente();
  const id = useId();
  const enviando = useRef(false);
  const concluida = useRef(false);
  const local = useAgendaLocal();
  const [pedido, setPedido] = useState(() => reservaPendente(cliente.dados, tarefa.id));
  const [horarioInicial] = useState(pedido?.horario);
  const [duracao, setDuracao] = useState(() => {
    const minutos = horarioInicial?.duration_minutes ?? 30;
    return duracoes.includes(minutos) ? String(minutos) : "custom";
  });
  const [falha, setFalha] = useState<string | null>(null);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando.current || concluida.current) return;
    const formulario = new FormData(evento.currentTarget);
    const lido = novaReserva.safeParse({
      task_id: tarefa.id,
      quando: {
        date: formulario.get("date"),
        time: formulario.get("time"),
        time_zone: fuso,
        duration_minutes: Number(duracao === "custom" ? formulario.get("custom") : duracao),
      },
    });
    const paraEnviar =
      pedido ??
      reservaPendente(cliente.dados, tarefa.id) ??
      (lido.success ? prepararReserva(cliente, lido.data.task_id, lido.data.quando) : undefined);
    if (!paraEnviar) {
      setFalha("Confira a data, o horário e a duração.");
      return;
    }

    enviando.current = true;
    setOcupada(true);
    setFalha(null);
    setPedido(paraEnviar);
    try {
      const recibo = await paraEnviar.enviar();
      setPedido(undefined);
      if (recibo.result !== "applied") {
        setFalha(recibo.message ?? "Não foi possível reservar o horário.");
        return;
      }
      concluida.current = true;
      setOcupada(false);
      aoReservar();
      aoSalvar();
    } catch (erro) {
      const aguardando = reservaPendente(cliente.dados, tarefa.id);
      setPedido(aguardando);
      setFalha(
        erro instanceof FalhaDeDados && erro.codigo !== "sem_resposta"
          ? erro.message
          : aguardando
            ? null
            : "Não foi possível reservar o horário.",
      );
    } finally {
      enviando.current = false;
      setOcupada(false);
    }
  }

  return (
    <form onSubmit={enviar}>
      <DialogoCorpo>
        <p>{tarefa.title}</p>
        <fieldset disabled={ocupada || Boolean(pedido)} className="agenda-campos">
          <Campo
            id={`${id}-data`}
            name="date"
            rotulo="Data"
            type="date"
            defaultValue={horarioInicial?.date ?? hoje}
            required
          />
          <Campo
            id={`${id}-hora`}
            name="time"
            rotulo="Horário"
            type="time"
            defaultValue={horarioInicial?.time}
            required
          />
          <CampoEscolha
            id={`${id}-duracao`}
            rotulo="Duração"
            value={duracao}
            onChange={(evento) => setDuracao(evento.currentTarget.value)}
          >
            {duracoes.map((minutos) => (
              <option key={minutos} value={minutos}>
                {minutos} minutos
              </option>
            ))}
            <option value="custom">Outra duração</option>
          </CampoEscolha>
          {duracao === "custom" && (
            <Campo
              id={`${id}-outra`}
              name="custom"
              type="number"
              min={1}
              max={DURACAO_MAXIMA_MINUTOS}
              defaultValue={horarioInicial?.duration_minutes ?? 30}
              rotulo="Duração em minutos"
              required
            />
          )}
        </fieldset>
        {!local && <p>A reserva fica na sua agenda pessoal, sem convites.</p>}
        {pedido && !ocupada && (
          <p role="status">
            {local ? "A gravação não foi confirmada. Tente de novo." : avisoDaReservaIncerta}
          </p>
        )}
        {falha && (
          <p role="alert" className="erro">
            {falha}
          </p>
        )}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" className="dialogo-cancelar" disabled={ocupada} onClick={fechar}>
          Cancelar
        </Botao>
        <Botao type="submit" variante="principal" carregando={ocupada}>
          {pedido ? "Confirmar novamente" : "Reservar horário"}
        </Botao>
      </DialogoRodape>
    </form>
  );
}

function JanelaDaReserva({
  tarefa,
  acionador,
  aoReservar,
  aoFechar,
}: {
  tarefa: TarefaDaReserva;
  acionador: HTMLButtonElement;
  aoReservar: () => void;
  aoFechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const emAndamento = useRef(false);
  const [ocupada, setOcupada] = useState(false);
  const { revalidar } = useAgendaDoPainel();
  const cliente = useCliente();
  const pedido = reservaPendente(cliente.dados, tarefa.id);
  const leitura = useReservasDaTarefa(pedido ? undefined : tarefa.id);
  const [outroHorario, reservarOutro] = useState(false);
  const zona = pedido?.horario.time_zone ?? leitura.dados?.time_zone;
  const oferecerCampos =
    pedido || (leitura.dados && (outroHorario || !leitura.dados.occurrences.length));
  const titulo = useId();
  const mudou = () => {
    if (reservaPendente(cliente.dados, tarefa.id)) return false;
    const d = dialogo.current;
    const data = d?.querySelector<HTMLInputElement>('input[name="date"]');
    const hora = d?.querySelector<HTMLInputElement>('input[name="time"]');
    const duracao = d?.querySelector<HTMLSelectElement>('select[id$="-duracao"]');
    const inicial = pedido?.horario.duration_minutes ?? 30;
    const duracaoInicial = duracoes.includes(inicial) ? String(inicial) : "custom";
    const extra = d?.querySelector<HTMLInputElement>('input[name="custom"]');
    return Boolean(
      (data && data.value !== data.defaultValue) ||
        (hora && hora.value !== hora.defaultValue) ||
        (duracao && duracao.value !== duracaoInicial) ||
        (extra && extra.value !== extra.defaultValue),
    );
  };
  const protecao = useJanelaComRascunho({
    dialogoRef: dialogo,
    ocupado: () => emAndamento.current,
    mudou,
    aoFechar,
  });
  useSaidaDaAgenda(() => {
    if (emAndamento.current || protecao.perguntando || reservaPendente(cliente.dados, tarefa.id))
      return true;
    if (!mudou()) return false;
    protecao.fechar();
    return true;
  });
  const { fechar, finalizar } = protecao;
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);

  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      className="agenda-janela"
      aria-labelledby={titulo}
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
    >
      <DialogoCabecalho>
        <h2 id={titulo}>Reservar tempo</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          disabled={ocupada}
          onClick={fechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      {protecao.perguntando && (
        <DialogoCorpo>
          <PerguntaDeDescarte
            continuarRef={protecao.continuarRef}
            continuar={protecao.continuar}
            descartar={protecao.descartar}
          />
        </DialogoCorpo>
      )}
      <div hidden={protecao.perguntando}>
        {oferecerCampos && zona ? (
          <CamposDaReserva
            tarefa={tarefa}
            fuso={zona}
            hoje={diaCivilDe(cliente.relogio.agora(), zona)}
            fechar={fechar}
            aoSalvar={protecao.salvo}
            ocupada={ocupada}
            setOcupada={(valor) => {
              emAndamento.current = valor;
              setOcupada(valor);
            }}
            aoReservar={() => {
              aoReservar();
              void revalidar();
            }}
          />
        ) : (
          <>
            <DialogoCorpo>
              <HorariosJaReservados leitura={leitura} aoContinuar={() => reservarOutro(true)} />
            </DialogoCorpo>
            <DialogoRodape>
              <Botao variante="texto" className="dialogo-cancelar" onClick={fechar}>
                Cancelar
              </Botao>
            </DialogoRodape>
          </>
        )}
      </div>
    </Dialogo>
  );
}

function ReservarNaTarefa({
  tarefa,
  contexto,
}: {
  tarefa: TarefaDaReserva;
  contexto?: "painel" | undefined;
}) {
  const { atual: abertura, abrir, encerrar } = useAbertura<HTMLButtonElement>();
  const [salva, setSalva] = useState(false);
  return (
    <>
      <Botao
        variante="texto"
        onClick={(evento) => {
          setSalva(false);
          abrir(evento.currentTarget);
        }}
      >
        <Icone nome="calendario-marcado" />
        {contexto === "painel" ? "Reservar um horário" : "Reservar tempo"}
      </Botao>
      {salva && <span role="status">Horário reservado.</span>}
      {abertura && (
        <JanelaDaReserva
          key={abertura.numero}
          tarefa={tarefa}
          acionador={abertura.dados}
          aoReservar={() => setSalva(true)}
          aoFechar={() => encerrar(abertura)}
        />
      )}
    </>
  );
}

export const acaoDeReservarTempo = { id: "reservar-tempo", Acao: ReservarNaTarefa };
