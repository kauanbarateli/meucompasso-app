"use client";

/** Os comandos da sessão usam o mesmo registro em qualquer entrada; o relógio chega da casca. */
import { diaCivil, diaCivilDe, type Fuso, instante } from "@app/base/tempo";
import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useHistoricoDoDialogo,
  useProtegerRascunho,
} from "@app/cliente/interface";
import {
  avisoSemServico,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Selecao,
} from "@app/ui";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { encerrarCronometro, pausarCronometro, retomarCronometro } from "../dominio.ts";
import { PerguntaDeDescarte, useDescarteDeSessao } from "./descarte-de-sessao.tsx";
import { useEstudosNoMac } from "./no-mac.tsx";
import { type EstadoDaSessao, estadoDaSessao } from "./sessao-contrato.ts";

type Linha = { id: string; version: number; state: string };
type Planejada = { id: string; lesson_id: string | null; date: string };

const cronometroDaSessao = (estado: EstadoDaSessao) =>
  estado.status === "andando" && estado.started_at
    ? {
        situacao: "andando" as const,
        acumuladoMs: estado.accumulated_ms,
        inicio: instante(estado.started_at),
      }
    : { situacao: "pausado" as const, acumuladoMs: estado.accumulated_ms, inicio: null };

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
  aoRegistrado,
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
  aoRegistrado?: (() => void) | undefined;
}) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const idCampos = useId();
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
  const relogioInvalido = useRef(false);
  const diaTocado = useRef(false);
  const observacaoTocada = useRef(false);
  const aulaTocada = useRef(false);
  const [mudancaRemota, setMudancaRemota] = useState<EstadoDaSessao | null>(null);
  const [minutosRemotos, setMinutosRemotos] = useState(0);
  const [respostaPerdida, setRespostaPerdida] = useState(false);
  const idDaCriacao = useRef<string | null>(null);
  const referencia = useRef({
    minutos: minutosIniciais,
    dia: diaInicial,
    observacao: "",
    concluirAula: false,
  });
  const abriuAtual = useRef(false);
  const ultimaSincronizada = useRef<string | null>(null);
  const [, atualizarRelogio] = useState(0);
  const [confirmar, setConfirmar] = useState(false);
  const [concluirAula, setConcluirAula] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const valoresAtuais = useRef({ aberta, observacao, minutos, dia, concluirAula });
  const rascunhoAtual = useRef(false);
  const descarte = useDescarteDeSessao();
  const avisarRascunho = useCallback(
    (mudancas: Partial<typeof valoresAtuais.current>) => {
      const valores = { ...valoresAtuais.current, ...mudancas };
      valoresAtuais.current = valores;
      const antes = referencia.current;
      rascunhoAtual.current =
        valores.aberta !== null &&
        (valores.observacao !== antes.observacao ||
          valores.minutos !== antes.minutos ||
          valores.dia !== antes.dia ||
          valores.concluirAula !== antes.concluirAula);
      aoAlterarRascunho?.(rascunhoAtual.current);
    },
    [aoAlterarRascunho],
  );
  const [erro, setErro] = useState<string | null>(null);
  const preparado = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const enviandoAgora = useRef(false);
  const registroConcluido = useRef(false);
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
  const atualLida = entradas.find(
    ({ estado }) => estado.status === "andando" || estado.status === "pausada",
  );
  const ultimaLida = entradas.findLast(({ estado }) => estado.status === "concluida");
  const registroDoFormulario = useRef<typeof atualLida>(undefined);
  const [desfeitaRemota, setDesfeitaRemota] = useState(false);
  // A releitura acompanha a versão atual até a pessoa começar a editar.
  const vistoNaAbertura = useRef<{ atual: typeof atualLida; ultima: typeof ultimaLida } | null>(
    null,
  );
  if (
    modoJanela &&
    registros.dados &&
    (!vistoNaAbertura.current || (!rascunhoAtual.current && !enviandoAgora.current))
  )
    vistoNaAbertura.current = { atual: atualLida, ultima: ultimaLida };
  const atual = modoJanela ? vistoNaAbertura.current?.atual : atualLida;
  const ultima = modoJanela ? vistoNaAbertura.current?.ultima : ultimaLida;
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
      relogioInvalido.current = false;
      setErro(null);
      referencia.current = {
        minutos: duracao,
        dia: atual.estado.day,
        observacao: atual.estado.note,
        concluirAula: false,
      };
      // A leitura pode chegar depois da edição: não substitui o que já foi digitado.
      const lidos = {
        minutos: minutosTocados.current ? valoresAtuais.current.minutos : duracao,
        dia: diaTocado.current ? valoresAtuais.current.dia : atual.estado.day,
        observacao: observacaoTocada.current ? valoresAtuais.current.observacao : atual.estado.note,
      };
      avisarRascunho(lidos);
      if (!minutosTocados.current) setMinutos(lidos.minutos);
      if (!diaTocado.current) setDia(lidos.dia);
      if (!observacaoTocada.current) setObservacao(lidos.observacao);
    } catch {
      relogioInvalido.current = true;
      setErro("Confira o relógio e corrija a duração antes de encerrar.");
      setMostrarCampos(true);
    }
  }, [modoJanela, atual, cliente.relogio, avisarRascunho]);
  // O que a pessoa lê é o que grava: até ela editar, o campo da janela acompanha o relógio.
  useEffect(() => {
    if (!modoJanela || !atual || aberta === "corrigir" || !abriuAtual.current) return;
    if (minutosTocados.current || relogioInvalido.current || enviandoAgora.current) return;
    let contados: string;
    try {
      contados = String(
        encerrarCronometro(cronometroDaSessao(atual.estado), cliente.relogio.agora()),
      );
    } catch {
      return; // O clique explica o relógio incorreto.
    }
    if (contados === valoresAtuais.current.minutos) return;
    referencia.current = { ...referencia.current, minutos: contados };
    avisarRascunho({ minutos: contados });
    setMinutos(contados);
  });
  useEffect(() => {
    if (!modoJanela || aberta !== "corrigir" || !ultima || rascunhoAtual.current) return;
    const versao = `${ultima.id}:${ultima.version}`;
    if (ultimaSincronizada.current === versao) return;
    ultimaSincronizada.current = versao;
    const valores = {
      minutos: String(ultima.estado.minutes ?? 0),
      dia: ultima.estado.day,
      observacao: ultima.estado.note,
      concluirAula: ultima.estado.complete_lesson,
    };
    referencia.current = valores;
    avisarRascunho({ aberta: "corrigir", ...valores });
    setMinutos(valores.minutos);
    setDia(valores.dia);
    setObservacao(valores.observacao);
    setConcluirAula(valores.concluirAula);
  }, [modoJanela, aberta, ultima, avisarRascunho]);
  const temRascunho =
    aberta !== null &&
    (observacao !== referencia.current.observacao ||
      minutos !== referencia.current.minutos ||
      dia !== referencia.current.dia ||
      concluirAula !== referencia.current.concluirAula);
  useProtegerRascunho(temRascunho);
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

  function marcarRegistrada(command: string) {
    if (!modoJanela || command === "desfazerSessaoEstudo") return;
    registroConcluido.current = true;
    avisarRascunho({ aberta: null, observacao: "" });
    setAberta(null);
    setObservacao("");
    aoRegistrado?.();
  }

  async function gravar(command: string, estado: EstadoDaSessao, anterior?: Linha) {
    if (enviandoAgora.current || (modoJanela && registroConcluido.current)) return false;
    enviandoAgora.current = true;
    aoAlterarOcupacao?.(true);
    setEnviando(true);
    setErro(null);
    const state = JSON.stringify(estado);
    if (!anterior && command === "registrarSessaoEstudo" && !idDaCriacao.current)
      idDaCriacao.current = cliente.ids.novo();
    const entidade =
      anterior?.id ??
      (command === "registrarSessaoEstudo"
        ? (idDaCriacao.current ?? cliente.ids.novo())
        : cliente.ids.novo());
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
              entity_id: entidade,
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
        if (
          !anterior &&
          command === "registrarSessaoEstudo" &&
          recibo.code === "registro_indisponivel"
        ) {
          setErro(recibo.message ?? "Esta sessão não está disponível.");
          return false;
        }
        if (!anterior && command !== "registrarSessaoEstudo") {
          setErro("Não foi possível salvar a sessão. Confira os dados e tente novamente.");
          await registros.revalidar().catch(() => {});
          return false;
        }
        try {
          const dados = (await cliente.dados.consultar("sessoesDeEstudo")) as { items: Linha[] };
          const linhaNova = dados.items.find((item) => item.id === entidade);
          if (!linhaNova) {
            setErro(
              recibo.message ??
                "Não foi possível salvar a sessão. Confira os dados e tente novamente.",
            );
            return false;
          }
          const estadoNovo = estadoDaSessao.parse(JSON.parse(linhaNova.state));
          const nova = { ...linhaNova, estado: estadoNovo };
          const emAndamento = estadoNovo.status === "andando" || estadoNovo.status === "pausada";
          const desfeita = estadoNovo.status === "desfeita";
          if (!emAndamento && estadoNovo.status !== "concluida" && !desfeita)
            throw new Error("Sessão indisponível");
          registros.alterar(() => dados);
          vistoNaAbertura.current = {
            atual: emAndamento ? nova : undefined,
            ultima: estadoNovo.status === "concluida" ? nova : undefined,
          };
          registroDoFormulario.current = nova;
          setRespostaPerdida(!anterior);
          setDesfeitaRemota(desfeita);
          const minutosNovos =
            estadoNovo.minutes ??
            encerrarCronometro(
              estadoNovo.status === "andando" && estadoNovo.started_at
                ? {
                    situacao: "andando",
                    acumuladoMs: estadoNovo.accumulated_ms,
                    inicio: instante(estadoNovo.started_at),
                  }
                : { situacao: "pausado", acumuladoMs: estadoNovo.accumulated_ms, inicio: null },
              cliente.relogio.agora(),
            );
          setMinutosRemotos(minutosNovos);
          const valores = {
            aberta: (emAndamento ? "encerrar" : "corrigir") as "encerrar" | "corrigir",
            dia: diaTocado.current ? valoresAtuais.current.dia : estadoNovo.day,
            minutos: minutosTocados.current ? valoresAtuais.current.minutos : String(minutosNovos),
            observacao: observacaoTocada.current
              ? valoresAtuais.current.observacao
              : estadoNovo.note,
            concluirAula: aulaTocada.current
              ? valoresAtuais.current.concluirAula
              : estadoNovo.complete_lesson,
          };
          referencia.current = {
            dia: estadoNovo.day,
            minutos: String(minutosNovos),
            observacao: estadoNovo.note,
            concluirAula: estadoNovo.complete_lesson,
          };
          avisarRascunho(valores);
          setAberta(valores.aberta);
          setDia(valores.dia);
          setMinutos(valores.minutos);
          setObservacao(valores.observacao);
          setConcluirAula(valores.concluirAula);
          setMudancaRemota(estadoNovo);
          setMostrarCampos(true);
          preparado.current = null;
          setErro(
            local
              ? desfeita
                ? "Esta sessão foi desfeita. Confira os valores e registre novamente."
                : "A sessão mudou. Confira os valores antes de salvar de novo."
              : desfeita
                ? "Esta sessão foi desfeita em outro aparelho. Confira os valores e escolha registrar novamente."
                : !anterior
                  ? "O registro anterior chegou ao serviço. Confira os valores antes de salvar novamente."
                  : "A sessão mudou em outro aparelho. Confira os valores recebidos antes de salvar novamente.",
          );
        } catch {
          setErro(
            local
              ? "Não foi possível conferir a sessão. Tente de novo."
              : "A sessão pode ter mudado em outro aparelho, mas não foi possível conferir. Tente novamente.",
          );
        }
        return false;
      }
      preparado.current = null;
      if (command === "registrarSessaoEstudo") idDaCriacao.current = null;
      marcarRegistrada(command);
      await registros.revalidar().catch(() => {});
      if (
        !modoJanela &&
        aberta === "encerrar" &&
        (command === "pausarSessaoEstudo" || command === "retomarSessaoEstudo")
      ) {
        const linha = registros.ler()?.items.find((item) => item.id === entidade);
        if (linha) {
          try {
            const lida = estadoDaSessao.safeParse(JSON.parse(linha.state));
            if (lida.success) registroDoFormulario.current = { ...linha, estado: lida.data };
          } catch {
            // Uma leitura inválida não desfaz a pausa já confirmada.
          }
        }
      }
      window.dispatchEvent(new CustomEvent("sessao-de-estudo-atualizada", { detail: { command } }));
      return true;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) {
        preparado.current = null;
        if (command === "registrarSessaoEstudo") idDaCriacao.current = null;
        marcarRegistrada(command);
        await registros.revalidar().catch(() => {});
        window.dispatchEvent(
          new CustomEvent("sessao-de-estudo-atualizada", { detail: { command } }),
        );
        return true;
      }
      if (
        falha instanceof FalhaDeDados &&
        (falha.codigo === "sem_resposta" || falha.codigo === "sem_internet")
      )
        await registros.revalidar().catch(() => {});
      setErro(
        !local && falha instanceof FalhaDeDados
          ? falha.message
          : "Não foi possível salvar a sessão. Tente de novo.",
      );
      return false;
    } finally {
      enviandoAgora.current = false;
      aoAlterarOcupacao?.(false);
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
    try {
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
    } catch {
      setErro("Confira o relógio e corrija a duração antes de encerrar.");
    }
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
    if (!atual || rascunhoAtual.current) return;
    registroDoFormulario.current = atual;
    minutosTocados.current =
      diaTocado.current =
      observacaoTocada.current =
      aulaTocada.current =
        false;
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
      relogioInvalido.current = false;
      setErro(null);
      referencia.current = {
        minutos: duracao,
        dia: atual.estado.day,
        observacao: atual.estado.note,
        concluirAula: false,
      };
      avisarRascunho({
        aberta: "encerrar",
        minutos: duracao,
        dia: atual.estado.day,
        observacao: atual.estado.note,
        concluirAula: false,
      });
      setMinutos(duracao);
      setObservacao(atual.estado.note);
      setDia(atual.estado.day);
      setConfirmar(false);
      setAberta("encerrar");
    } catch {
      relogioInvalido.current = true;
      setErro("Confira o relógio e corrija a duração antes de encerrar.");
      referencia.current = {
        minutos: "0",
        dia: atual.estado.day,
        observacao: atual.estado.note,
        concluirAula: false,
      };
      avisarRascunho({
        aberta: "encerrar",
        minutos: "0",
        dia: atual.estado.day,
        observacao: atual.estado.note,
        concluirAula: false,
      });
      setMinutos("0");
      setDia(atual.estado.day);
      setObservacao(atual.estado.note);
      setAberta("encerrar");
    }
  }
  async function confirmarRegistro() {
    if ((modoJanela && registroConcluido.current) || desfeitaRemota) return;
    // Um zero de emergência não é uma duração escolhida pela pessoa.
    if (
      relogioInvalido.current &&
      !minutosTocados.current &&
      (aberta === "encerrar" || (modoJanela && atual))
    ) {
      setErro("Confira o relógio e corrija a duração antes de encerrar.");
      setMostrarCampos(true);
      return;
    }
    const valor = Number(minutos);
    const emEncerramento =
      !modoJanela && aberta === "encerrar" ? registroDoFormulario.current : null;
    if (
      !minutosTocados.current &&
      emEncerramento?.estado.status === "andando" &&
      emEncerramento.estado.started_at
    ) {
      try {
        encerrarCronometro(
          {
            situacao: "andando",
            acumuladoMs: emEncerramento.estado.accumulated_ms,
            inicio: instante(emEncerramento.estado.started_at),
          },
          cliente.relogio.agora(),
        );
      } catch {
        relogioInvalido.current = true;
        setErro("Confira o relógio e corrija a duração antes de encerrar.");
        return;
      }
    }
    if (modoJanela && atual && !minutosTocados.current) {
      try {
        // Só confere o relógio: o número gravado é o que está no campo.
        encerrarCronometro(cronometroDaSessao(atual.estado), cliente.relogio.agora());
      } catch {
        relogioInvalido.current = true;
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
        : aberta === "encerrar" || aberta === "corrigir"
          ? modoJanela
            ? aberta === "encerrar"
              ? atual
              : ultima
            : registroDoFormulario.current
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
      avisarRascunho({ aberta: null, observacao: "" });
      registroDoFormulario.current = undefined;
      idDaCriacao.current = null;
      setRespostaPerdida(false);
      setMudancaRemota(null);
      setDesfeitaRemota(false);
      setAberta(null);
      setConfirmar(false);
      setObservacao("");
      aoFechar?.();
    }
  }
  async function desfazer() {
    if (rascunhoAtual.current) return;
    if (
      ultima &&
      (await gravar("desfazerSessaoEstudo", { ...ultima.estado, status: "desfeita" }, ultima))
    ) {
      vistoNaAbertura.current = null;
      registroDoFormulario.current = undefined;
      idDaCriacao.current = null;
      preparado.current = null;
      avisarRascunho({ aberta: modoJanela ? "registrar" : null });
      setAberta(modoJanela ? "registrar" : null);
    }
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
                  if (rascunhoAtual.current) return;
                  registroDoFormulario.current = undefined;
                  setDesfeitaRemota(false);
                  minutosTocados.current =
                    diaTocado.current =
                    observacaoTocada.current =
                    aulaTocada.current =
                      false;
                  const diaDeHoje = diaAtual();
                  referencia.current = {
                    minutos: "30",
                    dia: diaDeHoje,
                    observacao: "",
                    concluirAula: false,
                  };
                  avisarRascunho({
                    aberta: "registrar",
                    minutos: "30",
                    dia: diaDeHoje,
                    observacao: "",
                    concluirAula: false,
                  });
                  setMinutos("30");
                  setDia(diaDeHoje);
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
                    if (rascunhoAtual.current) return;
                    registroDoFormulario.current = ultima;
                    setDesfeitaRemota(false);
                    minutosTocados.current =
                      diaTocado.current =
                      observacaoTocada.current =
                      aulaTocada.current =
                        false;
                    const valor = String(ultima.estado.minutes ?? 0);
                    referencia.current = {
                      minutos: valor,
                      dia: ultima.estado.day,
                      observacao: ultima.estado.note,
                      concluirAula: ultima.estado.complete_lesson,
                    };
                    avisarRascunho({
                      aberta: "corrigir",
                      minutos: valor,
                      dia: ultima.estado.day,
                      observacao: ultima.estado.note,
                      concluirAula: ultima.estado.complete_lesson,
                    });
                    setMinutos(valor);
                    setDia(ultima.estado.day);
                    setObservacao(ultima.estado.note);
                    setConcluirAula(ultima.estado.complete_lesson);
                    setConfirmar(false);
                    setAberta("corrigir");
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
                    concluirAula: ultima.estado.complete_lesson,
                  };
                  avisarRascunho({
                    aberta: "corrigir",
                    minutos: valor,
                    dia: ultima.estado.day,
                    observacao: ultima.estado.note,
                    concluirAula: ultima.estado.complete_lesson,
                  });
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
          <Campo
            id={`${idCampos}-dia`}
            rotulo="Dia"
            type="date"
            disabled={enviando}
            value={dia}
            onChange={(evento) => {
              diaTocado.current = true;
              avisarRascunho({ dia: evento.currentTarget.value });
              setDia(evento.currentTarget.value);
            }}
          />
          <Campo
            id={`${idCampos}-minutos`}
            rotulo="Minutos"
            type="number"
            disabled={enviando}
            min="0"
            max="10000000"
            value={minutos}
            onChange={(evento) => {
              minutosTocados.current = true;
              avisarRascunho({ minutos: evento.currentTarget.value });
              setMinutos(evento.currentTarget.value);
              setConfirmar(false);
            }}
          />
          <div className="campo">
            <label htmlFor={`${idCampos}-observacao`}>Observação</label>
            <div className="campo-controle">
              <textarea
                id={`${idCampos}-observacao`}
                maxLength={10000}
                disabled={enviando}
                value={observacao}
                onChange={(evento) => {
                  observacaoTocada.current = true;
                  avisarRascunho({ observacao: evento.currentTarget.value });
                  setObservacao(evento.currentTarget.value);
                }}
              />
            </div>
          </div>
          {planejada.lesson_id && (
            <Selecao
              rotulo="Marcar aula como concluída"
              disabled={enviando}
              checked={concluirAula}
              onChange={(evento) => {
                aulaTocada.current = true;
                avisarRascunho({ concluirAula: evento.currentTarget.checked });
                setConcluirAula(evento.currentTarget.checked);
              }}
            />
          )}
          {confirmar && (
            <p role="alert">Mais de quatro horas. Confira os minutos e confirme para registrar.</p>
          )}
          {!modoJanela && (
            <>
              <Botao disabled={enviando || desfeitaRemota} onClick={() => void confirmarRegistro()}>
                {confirmar ? "Confirmar minutos" : "Salvar registro"}
              </Botao>
              <Botao
                variante="texto"
                disabled={enviando}
                onClick={() =>
                  descarte.perguntar(rascunhoAtual.current, () => {
                    avisarRascunho({ aberta: null });
                    registroDoFormulario.current = undefined;
                    idDaCriacao.current = null;
                    preparado.current = null;
                    setMudancaRemota(null);
                    setDesfeitaRemota(false);
                    setAberta(null);
                  })
                }
              >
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
                : ultima && !atual
                  ? "Registrar outra sessão"
                  : "Concluir sessão"}
          </Botao>
        </DialogoRodape>
      )}
      {modoJanela && !registros.dados && !registros.erro && <p role="status">Carregando sessão…</p>}
      {modoJanela && registros.erro && (
        <p role="alert">
          {registros.erro instanceof FalhaDeDados && registros.erro.codigo === "sem_permissao"
            ? "Você não tem permissão para ver a sessão."
            : local
              ? "Não foi possível ler a sessão."
              : avisoSemServico(
                  "Não foi possível carregar a sessão. Confira a conexão.",
                  registros.erro,
                )}{" "}
          <Botao variante="texto" onClick={registros.tentarDeNovo}>
            Tentar novamente
          </Botao>
        </p>
      )}
      {erro && <p role="alert">{erro}</p>}
      {mudancaRemota && (
        <p>
          {local
            ? "Registro atual ·"
            : respostaPerdida
              ? "Registro confirmado:"
              : "Outro aparelho registrou:"}{" "}
          dia {mudancaRemota.day}, {minutosRemotos} minutos, observação:{" "}
          {mudancaRemota.note || "sem observação"}.
        </p>
      )}
      {desfeitaRemota && (
        <Botao
          onClick={() => {
            registroDoFormulario.current = undefined;
            idDaCriacao.current = null;
            preparado.current = null;
            setDesfeitaRemota(false);
            avisarRascunho({ aberta: "registrar" });
            setAberta("registrar");
            setErro(null);
          }}
        >
          Registrar novamente
        </Botao>
      )}
      {descarte.pergunta}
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
    registrado: () => void,
  ) => import("react").ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cliente = useCliente();
  const rascunho = useRef(false);
  const ocupado = useRef(false);
  const [confirmar, setConfirmar] = useState(false);
  const perguntaAberta = useRef(false);
  const [salva, setSalva] = useState(false);
  const focoAntesDaPergunta = useRef<HTMLElement | null>(null);
  const voltouAoRascunho = useRef(false);
  const fechamentoAutorizado = useRef(false);
  const avisarRascunho = useCallback((valor: boolean) => {
    rascunho.current = valor;
    if (valor) fechamentoAutorizado.current = false;
  }, []);
  const avisarOcupacao = useCallback((valor: boolean) => {
    ocupado.current = valor;
    if (valor) fechamentoAutorizado.current = false;
  }, []);
  const anterior = useRef<{ dialogo: HTMLDialogElement; inerte: boolean } | null>(null);
  const perguntar = () => {
    if (perguntaAberta.current) return;
    perguntaAberta.current = true;
    const foco = document.activeElement;
    focoAntesDaPergunta.current =
      foco instanceof HTMLElement && ref.current?.contains(foco) ? foco : null;
    setConfirmar(true);
  };
  useLayoutEffect(() => {
    if (confirmar || !voltouAoRascunho.current) return;
    voltouAoRascunho.current = false;
    if (focoAntesDaPergunta.current?.isConnected) focoAntesDaPergunta.current.focus();
  }, [confirmar]);
  const { fechar: fecharNoHistorico, finalizar } = useHistoricoDoDialogo({
    dialogoRef: ref,
    segurar: () => !fechamentoAutorizado.current && (rascunho.current || ocupado.current),
    aoImpedirVolta: () => {
      if (rascunho.current && !ocupado.current) perguntar();
    },
    aoFechar: fechar,
  });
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
  const concluir = () => {
    fechamentoAutorizado.current = true;
    fecharNoHistorico();
  };
  const concluirAtual = useRef(concluir);
  concluirAtual.current = concluir;
  useEffect(() => {
    if (!salva) return;
    const tentar = () => {
      const coberta =
        typeof cliente.segurarJanelas === "function"
          ? cliente.segurarJanelas()
          : Boolean(cliente.segurarJanelas);
      if (!coberta) concluirAtual.current();
    };
    const parar = cliente.registroDeJanelas?.observar(tentar);
    tentar();
    return () => parar?.();
  }, [salva, cliente.registroDeJanelas, cliente.segurarJanelas]);
  const registrado = useCallback(() => {
    rascunho.current = false;
    fechamentoAutorizado.current = true;
    setSalva(true);
  }, []);
  const aoFecharDialogo = () => {
    if (anterior.current && !anterior.current.inerte) anterior.current.dialogo.inert = false;
    const foco = document.activeElement;
    if (
      acionador.isConnected &&
      (foco === document.body || foco === document.documentElement || ref.current?.contains(foco))
    )
      acionador.focus();
    finalizar();
  };
  const pedirFechamento = () => {
    if (!ocupado.current) {
      if (rascunho.current) perguntar();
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
      onClose={aoFecharDialogo}
    >
      <DialogoCabecalho>
        <h2>{titulo}</h2>
        {!salva && (
          <Botao
            className="dialogo-fechar"
            variante="texto"
            aria-label="Fechar"
            onClick={pedirFechamento}
          >
            <Icone nome="fechar" />
          </Botao>
        )}
      </DialogoCabecalho>
      <DialogoCorpo>
        {!salva && (
          <>
            <p className="estudos-sessao-chamada">
              {curso} · {minutos} minutos
            </p>
            {descricao && <p>{descricao}</p>}
            {revisao && (
              <p className="estudos-sessao-aviso">O registro atualiza a tarefa de revisão.</p>
            )}
            <div inert={confirmar}>
              {children(avisarRascunho, pedirFechamento, avisarOcupacao, concluir, registrado)}
            </div>
          </>
        )}
        {salva && (
          <>
            <p role="status">Sessão registrada.</p>
            <DialogoRodape>
              <Botao onClick={concluir}>Fechar</Botao>
            </DialogoRodape>
          </>
        )}
        {confirmar && (
          <PerguntaDeDescarte
            continuar={() => {
              voltouAoRascunho.current = true;
              perguntaAberta.current = false;
              setConfirmar(false);
            }}
            descartar={concluir}
          />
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
