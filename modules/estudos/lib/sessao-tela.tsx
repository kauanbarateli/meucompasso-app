"use client";

/** Os comandos da sessão usam o mesmo registro em qualquer entrada; o relógio chega da casca. */
import { diaCivil, diaCivilDe, type Fuso, instante } from "@app/base/tempo";
import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente, useConsulta, useProtegerRascunho } from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape, Icone } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { encerrarCronometro, pausarCronometro, retomarCronometro } from "../dominio.ts";
import { type EstadoDaSessao, estadoDaSessao } from "./sessao-contrato.ts";

type Linha = { id: string; version: number; state: string };
function sondar(texto: string) {
  if (typeof window === "undefined") return;
  const w = window as unknown as { sonda?: string[] };
  w.sonda ??= [];
  if (w.sonda[w.sonda.length - 1] !== texto) w.sonda.push(texto);
}
type Planejada = { id: string; lesson_id: string | null; date: string };

export function SessaoDoPlano({
  curso,
  materia,
  plano,
  planejada,
  fuso,
  registro,
  abrirResumo,
  modoJanela = false,
  aoFechar,
  aoAlterarRascunho,
  aoAlterarOcupacao,
  aoPedirFechamento,
}: {
  curso: string;
  materia: string;
  plano: string;
  planejada: Planejada & { minutes?: number };
  fuso: Fuso | null;
  registro?: string | undefined;
  abrirResumo?: ((acionador: HTMLElement) => void) | undefined;
  modoJanela?: boolean | undefined;
  aoFechar?: (() => void) | undefined;
  aoAlterarRascunho?: ((alterado: boolean) => void) | undefined;
  aoAlterarOcupacao?: ((ocupado: boolean) => void) | undefined;
  aoPedirFechamento?: (() => void) | undefined;
}) {
  const cliente = useCliente();
  const registros = useConsulta<{ items: Linha[] }>("sessoesDeEstudo", { mudaComDia: false });
  const [aberta, setAberta] = useState<"encerrar" | "registrar" | "corrigir" | null>(
    modoJanela ? "registrar" : null,
  );
  const [observacao, setObservacao] = useState("");
  const minutosIniciais = String(modoJanela ? (planejada.minutes ?? 30) : 30);
  const [minutos, setMinutos] = useState(minutosIniciais);
  const [mostrarCampos, setMostrarCampos] = useState(false);
  const diaInicial = useRef(
    modoJanela && fuso ? diaCivilDe(cliente.relogio.agora(), fuso) : planejada.date,
  ).current;
  const [dia, setDia] = useState(diaInicial);
  const minutosTocados = useRef(false);
  const diaTocado = useRef(false);
  const observacaoTocada = useRef(false);
  const referencia = useRef({ minutos: minutosIniciais, dia: diaInicial, observacao: "" });
  const abriuAtual = useRef(false);
  const [, atualizarRelogio] = useState(0);
  const [confirmar, setConfirmar] = useState(false);
  const [concluirAula, setConcluirAula] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const preparado = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const enviandoAgora = useRef(false);
  const inicioPendente = useRef<EstadoDaSessao | null>(null);
  const entradas = (registros.dados?.items ?? []).flatMap((linha) => {
    try {
      const estado = estadoDaSessao.safeParse(JSON.parse(linha.state));
      return estado.success &&
        (registro ? linha.id === registro : estado.data.planned_id === planejada.id)
        ? [{ ...linha, estado: estado.data }]
        : [];
    } catch {
      return [];
    }
  });
  const atual = entradas.find(
    ({ estado }) => estado.status === "andando" || estado.status === "pausada",
  );
  const ultima = entradas.findLast(({ estado }) => estado.status === "concluida");
  useEffect(() => {
    if (!modoJanela || !atual || abriuAtual.current) return;
    abriuAtual.current = true;
    const cronometro =
      atual.estado.status === "andando" && atual.estado.started_at
        ? {
            situacao: "andando" as const,
            acumuladoMs: atual.estado.accumulated_ms,
            inicio: instante(atual.estado.started_at),
          }
        : { situacao: "pausado" as const, acumuladoMs: atual.estado.accumulated_ms, inicio: null };
    try {
      const duracao = String(encerrarCronometro(cronometro, cliente.relogio.agora()));
      referencia.current = {
        minutos: duracao,
        dia: atual.estado.day,
        observacao: atual.estado.note,
      };
      setMinutos(duracao);
      setDia(atual.estado.day);
      setObservacao(atual.estado.note);
    } catch {
      setErro("Confira o relógio e corrija a duração antes de encerrar.");
      setMostrarCampos(true);
    }
  }, [modoJanela, atual, cliente.relogio]);
  const temRascunho =
    aberta !== null &&
    (observacao !== referencia.current.observacao ||
      minutos !== referencia.current.minutos ||
      dia !== referencia.current.dia ||
      concluirAula);
  useProtegerRascunho(temRascunho);
  if (modoJanela)
    sondar(`r${Number(temRascunho)}:${aberta}:o${observacao.length}/${referencia.current.observacao.length}`);
  useEffect(() => {
    if (aoAlterarRascunho) sondar(`avisa${Number(temRascunho)}`);
    aoAlterarRascunho?.(temRascunho);
  }, [aoAlterarRascunho, temRascunho]);
  useEffect(() => aoAlterarOcupacao?.(enviando), [aoAlterarOcupacao, enviando]);
  useEffect(() => {
    if (atual?.estado.status !== "andando") return;
    const relogio = window.setInterval(() => atualizarRelogio((valor) => valor + 1), 1000);
    return () => window.clearInterval(relogio);
  }, [atual?.estado.status]);
  const decorrido = atual
    ? Math.max(
        0,
        atual.estado.accumulated_ms +
          (atual.estado.started_at
            ? Math.max(0, Date.parse(cliente.relogio.agora()) - Date.parse(atual.estado.started_at))
            : 0),
      )
    : 0;
  const segundos = Math.floor(decorrido / 1000);
  const tempoNaTela = `${String(Math.floor(segundos / 3600)).padStart(2, "0")}:${String(Math.floor((segundos % 3600) / 60)).padStart(2, "0")}:${String(segundos % 60).padStart(2, "0")}`;
  useEffect(() => {
    const reler = () => void registros.revalidar();
    window.addEventListener("sessao-de-estudo-atualizada", reler);
    return () => window.removeEventListener("sessao-de-estudo-atualizada", reler);
  }, [registros.revalidar]);

  async function gravar(command: string, estado: EstadoDaSessao, anterior?: Linha) {
    if (enviandoAgora.current) return false;
    enviandoAgora.current = true;
    setEnviando(true);
    setErro(null);
    const state = JSON.stringify(estado);
    const chave = JSON.stringify({
      command,
      state,
      id: anterior?.id ?? null,
      version: anterior?.version ?? null,
    });
    const operacao =
      preparado.current?.chave === chave
        ? preparado.current.operacao
        : criarOperacao(
            {
              command,
              entity_id: anterior?.id ?? cliente.ids.novo(),
              observed_version: anterior?.version ?? null,
              changes: {
                state: anterior ? { seen: anterior.state, next: state } : { next: state },
              },
            },
            cliente,
          );
    preparado.current = { chave, operacao };
    try {
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied") {
        setErro("A sessão mudou. Confira e tente de novo.");
        return false;
      }
      preparado.current = null;
      await registros.revalidar().catch(() => {});
      window.dispatchEvent(new Event("sessao-de-estudo-atualizada"));
      return true;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) {
        preparado.current = null;
        await registros.revalidar().catch(() => {});
        window.dispatchEvent(new Event("sessao-de-estudo-atualizada"));
        return true;
      }
      setErro(
        falha instanceof FalhaDeDados
          ? falha.message
          : "Não foi possível salvar a sessão. Tente de novo.",
      );
      return false;
    } finally {
      enviandoAgora.current = false;
      setEnviando(false);
    }
  }
  const diaAtual = () => (fuso ? diaCivilDe(cliente.relogio.agora(), fuso) : planejada.date);
  const base = (dia: string): EstadoDaSessao => ({
    course_id: curso,
    subject_id: materia,
    lesson_id: planejada.lesson_id,
    plan_id: plano,
    planned_id: planejada.id,
    day: dia,
    status: "andando",
    accumulated_ms: 0,
    started_at: cliente.relogio.agora(),
    minutes: null,
    note: "",
    complete_lesson: false,
  });
  async function iniciar() {
    inicioPendente.current ??= base(diaAtual());
    if (await gravar("iniciarSessaoEstudo", inicioPendente.current)) inicioPendente.current = null;
  }
  async function pausar() {
    if (!atual?.estado.started_at) return;
    const tempo = pausarCronometro(
      {
        situacao: "andando",
        acumuladoMs: atual.estado.accumulated_ms,
        inicio: instante(atual.estado.started_at),
      },
      cliente.relogio.agora(),
    );
    await gravar(
      "pausarSessaoEstudo",
      { ...atual.estado, status: "pausada", accumulated_ms: tempo.acumuladoMs, started_at: null },
      atual,
    );
  }
  async function retomar() {
    if (!atual) return;
    const tempo = retomarCronometro(
      { situacao: "pausado", acumuladoMs: atual.estado.accumulated_ms, inicio: null },
      cliente.relogio.agora(),
    );
    await gravar(
      "retomarSessaoEstudo",
      { ...atual.estado, status: "andando", started_at: tempo.inicio },
      atual,
    );
  }
  function abrirEncerramento() {
    if (!atual) return;
    const cronometro =
      atual.estado.status === "andando" && atual.estado.started_at
        ? {
            situacao: "andando" as const,
            acumuladoMs: atual.estado.accumulated_ms,
            inicio: instante(atual.estado.started_at),
          }
        : { situacao: "pausado" as const, acumuladoMs: atual.estado.accumulated_ms, inicio: null };
    try {
      setMinutos(String(encerrarCronometro(cronometro, cliente.relogio.agora())));
      setObservacao(atual.estado.note);
      setDia(atual.estado.day);
      setConfirmar(false);
      setAberta("encerrar");
    } catch {
      setErro("Confira o relógio e corrija a duração antes de encerrar.");
      setMinutos("0");
      setAberta("encerrar");
    }
  }
  async function confirmarRegistro() {
    let valor = Number(minutos);
    if (modoJanela && atual && !minutosTocados.current) {
      try {
        const cronometro =
          atual.estado.status === "andando" && atual.estado.started_at
            ? {
                situacao: "andando" as const,
                acumuladoMs: atual.estado.accumulated_ms,
                inicio: instante(atual.estado.started_at),
              }
            : {
                situacao: "pausado" as const,
                acumuladoMs: atual.estado.accumulated_ms,
                inicio: null,
              };
        valor = encerrarCronometro(cronometro, cliente.relogio.agora());
      } catch {
        setErro("Confira o relógio e corrija a duração antes de encerrar.");
        setMostrarCampos(true);
        return;
      }
    }
    if (!/^\d+$/.test(minutos) || !Number.isSafeInteger(valor) || valor < 0 || valor > 10_000_000) {
      setErro("Confira os minutos.");
      return;
    }
    if (valor > 240 && !confirmar) {
      setConfirmar(true);
      return;
    }
    try {
      diaCivil(dia);
    } catch {
      setErro("Confira o dia da sessão.");
      return;
    }
    const anterior =
      modoJanela && atual
        ? atual
        : aberta === "encerrar"
          ? atual
          : aberta === "corrigir"
            ? ultima
            : undefined;
    const estado: EstadoDaSessao = {
      ...(anterior?.estado ?? base(diaAtual())),
      status: "concluida",
      day: modoJanela && atual && !diaTocado.current ? atual.estado.day : dia,
      started_at: null,
      minutes: valor,
      note: modoJanela && atual && !observacaoTocada.current ? atual.estado.note : observacao,
      complete_lesson: Boolean(planejada.lesson_id && concluirAula),
    };
    if (
      await gravar(
        aberta === "corrigir"
          ? "corrigirSessaoEstudo"
          : anterior
            ? "encerrarSessaoEstudo"
            : "registrarSessaoEstudo",
        estado,
        anterior,
      )
    ) {
      setAberta(null);
      setConfirmar(false);
      setObservacao("");
      aoAlterarRascunho?.(false);
      aoFechar?.();
    }
  }
  async function desfazer() {
    if (ultima)
      await gravar("desfazerSessaoEstudo", { ...ultima.estado, status: "desfeita" }, ultima);
  }
  return (
    <div className="sessao-de-estudo">
      {!modoJanela && abrirResumo && (
        <Botao variante="texto" onClick={(evento) => abrirResumo(evento.currentTarget)}>
          Ver sessão
        </Botao>
      )}
      {!modoJanela &&
        (atual ? (
          <>
            <span>
              {atual.estado.status === "andando" ? "Sessão em andamento" : "Sessão pausada"}
            </span>{" "}
            <span>Tempo decorrido: {tempoNaTela}</span>{" "}
            {atual.estado.status === "andando" ? (
              <Botao variante="texto" disabled={enviando} onClick={() => void pausar()}>
                Pausar
              </Botao>
            ) : (
              <Botao variante="texto" disabled={enviando} onClick={() => void retomar()}>
                Retomar
              </Botao>
            )}
            <Botao variante="texto" disabled={enviando} onClick={abrirEncerramento}>
              Encerrar
            </Botao>
          </>
        ) : (
          <>
            {!registro && (
              <Botao
                variante="texto"
                disabled={enviando || !registros.dados}
                onClick={() => void iniciar()}
              >
                Iniciar sessão
              </Botao>
            )}
            {!registro && (
              <Botao
                variante="texto"
                disabled={enviando || !registros.dados}
                onClick={() => {
                  setMinutos("30");
                  setDia(diaAtual());
                  setConcluirAula(false);
                  setObservacao("");
                  setConfirmar(false);
                  setAberta("registrar");
                }}
              >
                Registrar depois
              </Botao>
            )}
            {ultima && (
              <>
                <Botao
                  variante="texto"
                  disabled={enviando}
                  onClick={() => {
                    setMinutos(String(ultima.estado.minutes ?? 0));
                    setDia(ultima.estado.day);
                    setObservacao(ultima.estado.note);
                    setConcluirAula(ultima.estado.complete_lesson);
                    setConfirmar(false);
                    setAberta("corrigir");
                  }}
                >
                  Corrigir registro
                </Botao>
                <Botao variante="texto" disabled={enviando} onClick={() => void desfazer()}>
                  Desfazer registro
                </Botao>
              </>
            )}
          </>
        ))}
      {modoJanela && (
        <>
          <Botao variante="texto" onClick={() => setMostrarCampos((antes) => !antes)}>
            {mostrarCampos ? "Ocultar detalhes" : "Ajustar registro"}
          </Botao>
          {ultima && !atual && (
            <>
              <Botao
                variante="texto"
                disabled={enviando || temRascunho}
                onClick={() => {
                  const valor = String(ultima.estado.minutes ?? 0);
                  referencia.current = {
                    minutos: valor,
                    dia: ultima.estado.day,
                    observacao: ultima.estado.note,
                  };
                  setMinutos(valor);
                  setDia(ultima.estado.day);
                  setObservacao(ultima.estado.note);
                  setConcluirAula(ultima.estado.complete_lesson);
                  setConfirmar(false);
                  setAberta("corrigir");
                  setMostrarCampos(true);
                }}
              >
                Corrigir registro
              </Botao>
              <Botao
                variante="texto"
                disabled={enviando || temRascunho}
                onClick={() => void desfazer()}
              >
                Desfazer registro
              </Botao>
            </>
          )}
        </>
      )}
      {aberta && (
        <fieldset hidden={modoJanela && !mostrarCampos}>
          <legend>
            {aberta === "encerrar"
              ? "Encerrar sessão"
              : aberta === "corrigir"
                ? "Corrigir sessão"
                : "Registrar sessão"}
          </legend>
          <label>
            Dia{" "}
            <input
              type="date"
              disabled={enviando}
              value={dia}
              onChange={(evento) => {
                diaTocado.current = true;
                setDia(evento.currentTarget.value);
              }}
            />
          </label>
          <label>
            Minutos{" "}
            <input
              type="number"
              disabled={enviando}
              min="0"
              max="10000000"
              value={minutos}
              onChange={(evento) => {
                minutosTocados.current = true;
                setMinutos(evento.currentTarget.value);
                setConfirmar(false);
              }}
            />
          </label>
          <label>
            Observação{" "}
            <textarea
              maxLength={10000}
              disabled={enviando}
              value={observacao}
              onChange={(evento) => {
                observacaoTocada.current = true;
                setObservacao(evento.currentTarget.value);
              }}
            />
          </label>
          {planejada.lesson_id && (
            <label>
              <input
                type="checkbox"
                disabled={enviando}
                checked={concluirAula}
                onChange={(evento) => setConcluirAula(evento.currentTarget.checked)}
              />{" "}
              Marcar aula como concluída
            </label>
          )}
          {confirmar && (
            <p role="alert">Mais de quatro horas. Confira os minutos e confirme para registrar.</p>
          )}
          {!modoJanela && (
            <>
              <Botao disabled={enviando} onClick={() => void confirmarRegistro()}>
                {confirmar ? "Confirmar minutos" : "Salvar registro"}
              </Botao>
              <Botao variante="texto" disabled={enviando} onClick={() => setAberta(null)}>
                Cancelar
              </Botao>
            </>
          )}
        </fieldset>
      )}
      {modoJanela && confirmar && !mostrarCampos && (
        <p role="alert">Mais de quatro horas. Confira os minutos e confirme para registrar.</p>
      )}
      {modoJanela && (
        <DialogoRodape>
          <Botao variante="texto" disabled={enviando} onClick={aoPedirFechamento}>
            Cancelar
          </Botao>
          <Botao disabled={enviando || !registros.dados} onClick={() => void confirmarRegistro()}>
            {confirmar
              ? "Confirmar minutos"
              : aberta === "corrigir"
                ? "Salvar correção"
                : "Concluir sessão"}
          </Botao>
        </DialogoRodape>
      )}
      {modoJanela && !registros.dados && !registros.erro && <p role="status">Carregando sessão…</p>}
      {modoJanela && registros.erro && (
        <p role="alert">
          {registros.erro instanceof FalhaDeDados && registros.erro.codigo === "sem_permissao"
            ? "Você não tem permissão para ver a sessão."
            : "Não foi possível carregar a sessão. Confira a conexão."}{" "}
          <button type="button" onClick={registros.tentarDeNovo}>
            Tentar novamente
          </button>
        </p>
      )}
      {erro && <p role="alert">{erro}</p>}
    </div>
  );
}

export function JanelaDaSessao({
  titulo,
  curso,
  descricao,
  revisao,
  minutos,
  acionador,
  fechar,
  children,
}: {
  titulo: string;
  curso: string;
  descricao: string;
  revisao: boolean;
  minutos: number;
  acionador: HTMLElement;
  fechar: () => void;
  children: (
    aoAlterar: (alterado: boolean) => void,
    pedirFechamento: () => void,
    aoOcupar: (ocupado: boolean) => void,
    concluir: () => void,
  ) => import("react").ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rascunho, setRascunho] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const anterior = useRef<{ dialogo: HTMLDialogElement; inerte: boolean } | null>(null);
  useEffect(() => {
    // A sessão é irmã do plano no DOM; escondê-lo também o tira da árvore acessível.
    const dialogo = acionador.closest("dialog");
    if (dialogo) {
      anterior.current = { dialogo, inerte: dialogo.inert };
      dialogo.inert = true;
    }
    if (!ref.current?.open) ref.current?.showModal();
    return () => {
      if (anterior.current && !anterior.current.inerte) anterior.current.dialogo.inert = false;
    };
  }, [acionador]);
  sondar(`J:r${Number(rascunho)}`);
  useEffect(() => {
    sondar("J+");
    return () => sondar("J-");
  }, []);
  const concluir = () => {
    sondar("concluir");
    if (anterior.current && !anterior.current.inerte) anterior.current.dialogo.inert = false;
    ref.current?.close();
  };
  const pedirFechamento = () => {
    sondar(`pede:r${Number(rascunho)}:oc${Number(ocupado)}`);
    if (!ocupado) {
      if (rascunho) setConfirmar(true);
      else concluir();
    }
  };
  return (
    <Dialogo
      ref={ref}
      aria-label={titulo}
      acionador={acionador}
      className="estudos-janela-sessao"
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechamento();
      }}
      onClose={fechar}
    >
      <DialogoCabecalho>
        <h2>{titulo}</h2>
        <Botao
          className="dialogo-fechar"
          variante="texto"
          aria-label="Fechar"
          onClick={pedirFechamento}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p className="estudos-sessao-chamada">
          {curso} · {minutos} minutos
        </p>
        {descricao && <p>{descricao}</p>}
        {revisao && (
          <p className="estudos-sessao-aviso">O registro atualiza a tarefa de revisão.</p>
        )}
        <div inert={confirmar}>{children(setRascunho, pedirFechamento, setOcupado, concluir)}</div>
        {confirmar && (
          <div role="alert">
            <p>Descartar as alterações?</p>
            <Botao variante="contorno" autoFocus onClick={() => setConfirmar(false)}>
              Continuar editando
            </Botao>
            <Botao variante="contorno" onClick={concluir}>
              Descartar alterações
            </Botao>
          </div>
        )}
      </DialogoCorpo>
    </Dialogo>
  );
}

/** O registro vindo da captura não tem sessão planejada, mas pode ser corrigido e desfeito. */
export function SessoesAvulsasDaMateria({
  curso,
  materia,
  fuso,
}: {
  curso: string;
  materia: string;
  fuso: Fuso | null;
}) {
  const registros = useConsulta<{ items: Linha[] }>("sessoesDeEstudo", { mudaComDia: false });
  useEffect(() => {
    const reler = () => void registros.revalidar();
    window.addEventListener("sessao-de-estudo-atualizada", reler);
    return () => window.removeEventListener("sessao-de-estudo-atualizada", reler);
  }, [registros.revalidar]);
  const avulsas = (registros.dados?.items ?? []).flatMap((linha) => {
    try {
      const estado = estadoDaSessao.parse(JSON.parse(linha.state));
      return estado.course_id === curso &&
        estado.subject_id === materia &&
        !estado.plan_id &&
        estado.status === "concluida"
        ? [{ linha, estado }]
        : [];
    } catch {
      return [];
    }
  });
  if (!avulsas.length) return null;
  return (
    <section aria-label="Sessões registradas">
      <h4>Sessões registradas</h4>
      <ul>
        {avulsas.map(({ linha, estado }) => (
          <li key={linha.id}>
            <span>
              {estado.day} · {estado.minutes} min
            </span>
            <SessaoDoPlano
              curso={curso}
              materia={materia}
              plano=""
              planejada={{ id: linha.id, lesson_id: estado.lesson_id, date: estado.day }}
              fuso={fuso}
              registro={linha.id}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
