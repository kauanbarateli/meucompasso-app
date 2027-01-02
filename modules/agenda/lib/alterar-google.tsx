"use client";

/** Edição apenas com rede, confirmada pelo mesmo ciclo das demais operações externas. */
import { type Fuso, instanteDaParede } from "@app/base/tempo";
import { type Comando, criarOperacao, type Operacao as Envelope } from "@app/cliente/dados";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  AreaDeTexto,
  avisoSemServico,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Grupo,
  PerguntaDeDescarte,
  Selecao,
} from "@app/ui";
import { ConfirmacaoDeOperacao, type SituacaoDaConfirmacao } from "@app/ui/confirmacao";
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { respostaSemanaDaAgenda } from "../contrato.ts";
import {
  fimExclusivo,
  mostrarCampoGoogle,
  campoNaParede as parede,
  ultimoDiaIncluido,
} from "./campos-google.ts";
import { comFimAtual, motivoDaProposta, motivoDaRecusa } from "./falhas-de-envio.ts";
import { useAgendaNoMac } from "./no-mac.tsx";
import type { HorarioDaSemana } from "./semana.ts";
import "@app/ui/confirmacao.css";

type Fonte = NonNullable<HorarioDaSemana["external"]>["sources"][number];
const leitura = z.object({
  etag: z.string(),
  descricao: z.string(),
  titulo: z.string(),
  inicio: z.string(),
  fim: z.string(),
  local: z.string().nullable(),
  selo: z.string(),
  resumo: z.string(),
  conta: z.string(),
  calendario: z.string(),
  convidadosIncompletos: z.boolean(),
  convidados: z.array(
    z.object({
      name: z.string().nullable(),
      email: z.string().nullable(),
      response: z.string().nullable(),
    }),
  ),
  operacao: z.object({ id: z.string(), situacao: z.string() }).nullable(),
});
type Leitura = z.infer<typeof leitura>;
const operacao = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum([
    "proposed",
    "confirmed",
    "executing",
    "uncertain",
    "done",
    "canceled",
    "refused",
    "manual_review",
  ]),
  reason: z.string().nullable(),
  seal: z.string().nullable(),
  expired: z.boolean(),
  checking: z.boolean(),
  can_repropose: z.boolean(),
  repropose_from: z.string().nullable(),
  content: z
    .object({
      title: z.string(),
      action: z.string(),
      account: z.string(),
      destination: z.string(),
      consequence: z.string(),
      observed_version: z.string().nullable(),
      changes: z.array(
        z.object({
          field: z.string(),
          before: z.string().nullable(),
          after: z.string().nullable(),
          previous: z.string().nullable().optional(),
        }),
      ),
    })
    .nullable(),
});
type Operacao = z.infer<typeof operacao>;
type Formulario = {
  titulo: string;
  inicio: string;
  fim: string;
  diaInteiro: boolean;
  local: string;
  descricao: string;
};
const nomes: Record<string, string> = {
  title: "Título",
  start: "Início",
  end: "Fim",
  all_day: "Dia inteiro",
  location: "Local",
  description: "Descrição",
};

export function AlterarGoogle({
  fontes,
  original,
  data,
  fuso,
  semRede,
  aoFechar,
  aoMudar,
}: {
  fontes: Fonte[];
  original: string | null;
  data: string;
  fuso: Fuso;
  semRede: boolean;
  aoFechar(): void;
  aoMudar(): void;
}) {
  const cliente = useCliente();
  const { autorizarNoNavegador } = useAgendaNoMac();
  const id = useId();
  const permitidas = fontes.filter(
    (f) => f.calendar_is_owner && (f.organizer_self || f.guests_can_modify),
  );
  const organizadoras = permitidas.filter((f) => f.organizer_self);
  const [idFonte, escolherFonte] = useState(
    organizadoras.length === 1 ? (organizadoras[0]?.event_id ?? "") : "",
  );
  const [atualizada, atualizarFonte] = useState<Fonte | null>(null);
  const fonte =
    atualizada?.event_id === idFonte ? atualizada : permitidas.find((f) => f.event_id === idFonte);
  const [alcance, escolherAlcance] = useState<"este" | "todos" | "">("");
  const [avisar, escolherAviso] = useState<"" | "sim" | "nao">("");
  const [base, definirBase] = useState<Leitura | null>(null);
  const [form, definirForm] = useState<Formulario | null>(null);
  const [erro, definirErro] = useState<string | null>(null);
  const [ocupado, definirOcupadoEstado] = useState(false);
  const ocupadoRef = useRef(false);
  /** A confirmação fechou a janela toda: nada mais a segura. */
  const encerrada = useRef(false);
  function definirOcupado(valor: boolean) {
    ocupadoRef.current = valor;
    definirOcupadoEstado(valor);
  }
  const [operacaoId, definirOperacaoId] = useState<string | null>(null);
  const [estado, definirEstado] = useState<Operacao | null>(null);
  const [antesAtual, definirAntesAtual] = useState<Leitura | null>(null);
  const [semAntes, definirSemAntes] = useState(false);
  const [origemMudou, definirOrigemMudou] = useState(false);
  const janela = useRef<HTMLDialogElement>(null);
  const pendente = useRef<{ id: string; envelope: Envelope; excluir: boolean } | null>(null);
  const semDescricaoPendente = useRef<{ id: string; envelope: Envelope } | null>(null);
  const mudandoDeJanela = useRef(false);
  const confirmar = useRef<HTMLDialogElement>(null);
  const formularioOriginal = useRef<Formulario | null>(null);
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    ocupado: () => !encerrada.current && ocupadoRef.current,
    mudou: () => {
      const d = janela.current;
      const original = formularioOriginal.current;
      if (!d?.open || !original) return false;
      const campo = (sufixo: string) =>
        d.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id$="-${sufixo}"]`)?.value ?? "";
      const inteiro = d.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? false;
      return (
        campo("titulo") !== original.titulo ||
        campo("inicio") !== original.inicio ||
        campo("fim") !== original.fim ||
        campo("local") !== original.local ||
        campo("descricao") !== original.descricao ||
        inteiro !== original.diaInteiro
      );
    },
    aoFechar,
  });
  const alcanceEscolhido = fonte?.recurring ? alcance : "este";
  const lerOrigem = useCallback(async () => {
    if (!fonte || !alcanceEscolhido) throw new Error("Escolha a conta e o alcance.");
    return leitura.parse(
      await cliente.dados.consultar(
        "leituraAgendaGoogle",
        { evento: fonte.event_id, alcance: alcanceEscolhido, ...(original ? { original } : {}) },
        { somenteServico: true },
      ),
    );
  }, [cliente.dados, fonte, alcanceEscolhido, original]);
  useEffect(() => {
    if ((!operacaoId || semAntes) && !janela.current?.open) janela.current?.showModal();
  }, [operacaoId, semAntes]);
  useEffect(() => {
    if (operacaoId && estado && !semAntes && !confirmar.current?.open)
      confirmar.current?.showModal();
  }, [operacaoId, estado, semAntes]);
  useEffect(() => {
    if (estado && estado.status !== "proposed") definirSemAntes(false);
  }, [estado]);
  const avisarMudanca = useRef(aoMudar);
  avisarMudanca.current = aoMudar;
  useEffect(() => {
    if (estado?.status === "done" && estado.reason !== "closed_by_person") avisarMudanca.current();
  }, [estado?.status, estado?.reason]);
  const lerOperacao = useCallback(
    async (id: string) => {
      const lida = operacao.parse(
        await cliente.dados.consultar("detalheDaOperacao", { id }, { somenteServico: true }),
      );
      definirEstado(lida);
      return lida;
    },
    [cliente.dados],
  );
  useEffect(() => {
    if (!operacaoId) return;
    void lerOperacao(operacaoId).catch(() => definirErro("Não foi possível conferir a alteração."));
  }, [operacaoId, lerOperacao]);
  useEffect(() => {
    if (
      !operacaoId ||
      (!estado?.checking && !["confirmed", "executing", "uncertain"].includes(estado?.status ?? ""))
    )
      return;
    const tempo = setInterval(() => void lerOperacao(operacaoId).catch(() => {}), 2_000);
    return () => clearInterval(tempo);
  }, [operacaoId, estado?.status, estado?.checking, lerOperacao]);
  const descricaoAntes = estado?.content?.changes.find((c) => c.field === "description")?.before;
  const etagDaOperacao = estado?.content?.observed_version;
  useEffect(() => {
    if (estado?.status !== "proposed") return;
    let vigente = true;
    definirAntesAtual(null);
    void lerOrigem()
      .then((lida) => {
        if (!vigente) return;
        if (
          lida.etag !== etagDaOperacao ||
          (descricaoAntes !== undefined && lida.resumo !== descricaoAntes)
        ) {
          definirOrigemMudou(true);
          definirSemAntes(true);
          definirErro("O evento mudou no Google. Confira a versão atual.");
          return;
        }
        definirAntesAtual(lida);
        definirOrigemMudou(false);
        definirSemAntes(false);
      })
      .catch(() => {
        if (vigente) {
          definirSemAntes(descricaoAntes !== undefined);
          definirErro(
            descricaoAntes !== undefined
              ? "Não foi possível mostrar a descrição anterior. Confira quando o Google voltar."
              : "Não foi possível conferir os convidados no Google.",
          );
        }
      });
    return () => {
      vigente = false;
    };
  }, [estado?.status, descricaoAntes, etagDaOperacao, lerOrigem]);
  async function autorizar() {
    if (!fonte || semRede) return;
    if (autorizarNoNavegador) {
      try {
        await autorizarNoNavegador();
        definirErro(
          "No navegador, abra este evento na Agenda e autorize a edição. Depois, volte a esta janela.",
        );
      } catch {
        definirErro("Não foi possível abrir a Agenda no navegador. A leitura continua disponível.");
      }
      return;
    }
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      definirErro(
        "O navegador bloqueou a janela de autorização. Permita janelas deste site e tente de novo.",
      );
      return;
    }
    try {
      const resposta = await fetch("/api/conexoes/google/autorizar", {
        method: "POST",
        headers: { "content-type": "application/json", "x-app-account": cliente.dados.conta },
        body: JSON.stringify({ reconectar: fonte.connection_id, finalidade: "agenda_editar" }),
        signal: AbortSignal.timeout(15_000),
      });
      const dados: unknown = await resposta.json();
      const endereco =
        dados &&
        typeof dados === "object" &&
        "data" in dados &&
        dados.data &&
        typeof dados.data === "object" &&
        "endereco" in dados.data
          ? dados.data.endereco
          : null;
      if (!resposta.ok || typeof endereco !== "string" || !URL.canParse(endereco))
        throw new Error();
      const url = new URL(endereco);
      if (
        !(url.protocol === "https:" && url.hostname === "accounts.google.com") &&
        url.origin !== window.location.origin
      )
        throw new Error();
      popup.location.assign(url.href);
      definirErro(
        "Depois de autorizar, volte a esta janela. A leitura continua disponível se você recusar.",
      );
    } catch {
      popup.close();
      definirErro(
        "Não foi possível abrir a autorização. Tente de novo. A leitura continua disponível.",
      );
    }
  }
  useEffect(() => {
    if (!fonte || fonte.write_granted) return;
    const voltar = () =>
      void cliente.dados
        .consultar("semanaDaAgenda", { date: data }, { somenteServico: true })
        .then((dados) => {
          const semana = respostaSemanaDaAgenda.parse(dados);
          const fontesAtuais = semana.occurrences.flatMap((item) =>
            "busy" in item ? [] : (item.external?.sources ?? []),
          );
          const nova = fontesAtuais.find((item) => item.event_id === fonte.event_id);
          if (nova) atualizarFonte(nova);
        })
        .catch(() => {});
    window.addEventListener("focus", voltar);
    return () => window.removeEventListener("focus", voltar);
  }, [cliente.dados, fonte, data]);
  async function abrirFormulario() {
    if (semRede || !fonte || !alcanceEscolhido) return;
    definirOcupado(true);
    definirErro(null);
    try {
      const lida = await lerOrigem();
      definirBase(lida);
      formularioOriginal.current = {
        titulo: lida.titulo,
        inicio: parede(lida.inicio, fuso),
        fim: lida.fim.length === 10 ? ultimoDiaIncluido(lida.fim) : parede(lida.fim, fuso),
        diaInteiro: lida.inicio.length === 10,
        local: lida.local ?? "",
        descricao: lida.descricao,
      };
      definirForm(formularioOriginal.current);
      if (lida.operacao) {
        await lerOperacao(lida.operacao.id);
        mudandoDeJanela.current = true;
        janela.current?.close();
        definirOperacaoId(lida.operacao.id);
      }
    } catch {
      try {
        const encontrada = z
          .object({ id: z.string(), situacao: z.string() })
          .nullable()
          .parse(
            await cliente.dados.consultar(
              "pendenciaAgendaGoogle",
              {
                evento: fonte.event_id,
                alcance: alcanceEscolhido,
                ...(original ? { original } : {}),
              },
              { somenteServico: true },
            ),
          );
        if (!encontrada) throw new Error();
        await lerOperacao(encontrada.id);
        mudandoDeJanela.current = true;
        janela.current?.close();
        definirOperacaoId(encontrada.id);
      } catch {
        definirErro(
          "Não foi possível ler o evento no Google. Tente novamente quando houver conexão.",
        );
      }
    } finally {
      definirOcupado(false);
    }
  }
  async function enviar(comando: Comando) {
    return cliente.dados.enviar(criarOperacao(comando, cliente));
  }
  async function propor(semDescricao = false, excluir = false) {
    if (!form || !base || !fonte || !alcanceEscolhido || !avisar || semRede) return;
    const paraOrigem = (valor: string) => (form.diaInteiro ? valor : instanteDaParede(valor, fuso));
    const inicio = paraOrigem(form.inicio),
      fim = form.diaInteiro ? (form.fim ? fimExclusivo(form.fim) : null) : paraOrigem(form.fim);
    if (!inicio || !fim || inicio >= fim || !form.titulo.trim()) {
      definirErro("Confira título, início e fim.");
      return;
    }
    const mudancas: { field: string; before: string | null; after: string | null }[] = [];
    const por = (field: string, before: string | null, after: string | null) => {
      if (before !== after) mudancas.push({ field, before, after });
    };
    if (excluir) mudancas.push({ field: "title", before: base.titulo, after: null });
    if (!excluir) {
      por("title", base.titulo, form.titulo);
      por(
        "start",
        base.inicio,
        form.inicio === parede(base.inicio, fuso) && form.diaInteiro === (base.inicio.length === 10)
          ? base.inicio
          : inicio,
      );
      por(
        "end",
        base.fim,
        form.fim ===
          (base.fim.length === 10 ? ultimoDiaIncluido(base.fim) : parede(base.fim, fuso)) &&
          form.diaInteiro === (base.fim.length === 10)
          ? base.fim
          : fim,
      );
      por("all_day", String(base.inicio.length === 10), String(form.diaInteiro));
      por("location", base.local, form.local || null);
      if (!semDescricao && form.descricao !== base.descricao)
        mudancas.push({ field: "description", before: base.resumo, after: form.descricao });
    }
    if (!mudancas.length) {
      definirErro("Nada foi alterado.");
      return;
    }
    definirOcupado(true);
    definirErro(null);
    try {
      const id = pendente.current?.id ?? cliente.ids.novo();
      pendente.current ??= {
        id,
        excluir,
        envelope: criarOperacao(
          {
            command: "proporAlteracaoAgendaGoogle",
            entity_id: id,
            observed_version: null,
            changes: {
              evento: { next: fonte.event_id },
              etag: { next: base.etag },
              selo: { next: base.selo },
              avisar: { next: avisar === "sim" },
              alcance: { next: alcanceEscolhido },
              original: { next: original },
              acao: { next: excluir ? "excluir" : "alterar" },
              changes: { next: mudancas },
            },
          },
          cliente,
        ),
      };
      const recibo = await cliente.dados.enviar(pendente.current.envelope);
      if (recibo.result !== "applied") {
        pendente.current = null;
        throw new Error();
      }
      await lerOperacao(id);
      pendente.current = null;
      mudandoDeJanela.current = true;
      janela.current?.close();
      definirSemAntes(false);
      definirOperacaoId(id);
    } catch {
      definirErro(
        "Não foi possível preparar a alteração. Confira o envio antes de tentar novamente.",
      );
    } finally {
      definirOcupado(false);
    }
  }
  async function agir(comando: string, changes: Comando["changes"]) {
    if (!estado || !operacaoId || semRede) return;
    definirOcupado(true);
    definirErro(null);
    try {
      const recibo = await enviar({
        command: comando,
        entity_id: operacaoId,
        observed_version: estado.version,
        changes,
      });
      if (recibo.result !== "applied") throw new Error();
      return true;
    } catch {
      definirErro("Não foi possível confirmar. Confira o envio antes de tentar novamente.");
      return false;
    } finally {
      await lerOperacao(operacaoId).catch(() =>
        definirErro("Não foi possível conferir a alteração."),
      );
      definirOcupado(false);
    }
  }
  let confirmacaoVisual: ReactNode = null;
  if (operacaoId && estado && !semAntes) {
    const conteudo = estado.content;
    const descricao = conteudo?.changes.find((c) => c.field === "description");
    const avisaPessoas = conteudo?.consequence === "Os convidados do evento serão avisados.";
    const precisaFim =
      estado.reason === "version_changed" &&
      conteudo?.changes.some((c) => c.field === "start") &&
      !conteudo.changes.some((c) => c.field === "end");
    const podeConfirmar =
      !origemMudou &&
      (!descricao || !!antesAtual) &&
      (!avisaPessoas || !!antesAtual) &&
      (!precisaFim || !!antesAtual);
    const proposta = {
      tipo: "proposta" as const,
      verbo: conteudo?.action ?? "Confirmar alteração",
      vencida: estado.expired || estado.reason === "confirmation_expired",
      motivo: motivoDaProposta(estado.reason, estado.checking),
      enviando: ocupado || estado.checking,
      confirmacaoDesabilitada: !podeConfirmar,
      aoConfirmar: () =>
        void agir("confirmarOperacao", {
          status: { seen: "proposed", next: "confirmed" },
          seal: { seen: estado.seal, next: estado.seal },
          expired: { seen: false, next: false },
        }),
      aoCancelar: () =>
        void agir("cancelarOperacao", { status: { seen: "proposed", next: "canceled" } }),
      aoConferirDeNovo: () =>
        void agir("conferirOperacaoDeNovo", { expired: { seen: true, next: false } }),
    };
    const situacao: SituacaoDaConfirmacao =
      estado.status === "done" && estado.reason !== "closed_by_person"
        ? { tipo: "feita" }
        : estado.status === "canceled"
          ? { tipo: "cancelada" }
          : estado.reason === "closed_by_person"
            ? { tipo: "encerrada" }
            : estado.status === "uncertain"
              ? { tipo: "incerta", conferindo: estado.checking }
              : estado.status === "manual_review"
                ? {
                    tipo: "a_conferir",
                    aoEncerrar: () =>
                      void agir("encerrarOperacao", {
                        status: { seen: "manual_review", next: "done" },
                      }),
                  }
                : estado.status === "refused"
                  ? { tipo: "recusada", motivo: motivoDaRecusa(estado.reason) }
                  : { ...proposta, enviando: proposta.enviando || estado.status !== "proposed" };
    confirmacaoVisual = (
      <ConfirmacaoDeOperacao
        ref={confirmar}
        titulo="Conferir alteração"
        servico={{ nome: "Google", artigo: "o", item: "o evento" }}
        situacao={situacao}
        semRede={semRede}
        objeto={conteudo?.title}
        conta={conteudo?.account}
        destino={
          conteudo
            ? `${conteudo.destination} · ${alcanceEscolhido === "todos" ? "Todos" : "Só este"}`
            : undefined
        }
        mudancas={comFimAtual(conteudo?.changes ?? [], estado.reason, antesAtual?.fim).map((c) => ({
          campo: nomes[c.field] ?? c.field,
          antes:
            c.field === "description"
              ? (antesAtual?.descricao ?? "Não foi possível mostrar")
              : mostrarCampoGoogle(c.field, c.before, fuso),
          depois: mostrarCampoGoogle(c.field, c.after, fuso),
        }))}
        consequencia={
          conteudo
            ? `${conteudo.consequence}${avisaPessoas && antesAtual ? (antesAtual.convidadosIncompletos ? " A lista está incompleta; o Google avisará os convidados do evento." : antesAtual.convidados.length ? ` Destinatários: ${antesAtual.convidados.map((pessoa) => pessoa.email ?? pessoa.name ?? "Convidado").join(", ")}.` : " Não há convidados na lista recebida.") : ""}${conteudo.action === "Excluir evento" ? " O evento será excluído no Google." : ""}`
            : undefined
        }
        // A falha de agora, como a do Encerrar, vem antes da frase fixa da conta desligada.
        erro={
          erro ??
          (estado.reason === "account_disconnected"
            ? "A conta foi desligada antes de confirmarmos."
            : null)
        }
        aoFechar={() => {
          encerrada.current = true;
          // Sai pelo histórico: desmontada sem voltar, a entrada dela sobra.
          protecao.salvo();
        }}
      />
    );
  }
  const enviarForm = (evento: FormEvent) => {
    evento.preventDefault();
    void propor();
  };
  return (
    <>
      {confirmacaoVisual}
      <Dialogo
        ref={janela}
        aria-label="Alterar evento no Google"
        onClose={() => {
          if (mudandoDeJanela.current) {
            mudandoDeJanela.current = false;
            return;
          }
          protecao.finalizar();
        }}
        onCancel={(evento) => {
          evento.preventDefault();
          protecao.fechar();
        }}
      >
        <DialogoCabecalho>
          <h2>Alterar evento no Google</h2>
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
        <DialogoCorpo hidden={protecao.perguntando}>
          {semRede && (
            <p role="status">
              {avisoSemServico("Sem internet. Para alterar no Google, conecte-se.")}
            </p>
          )}
          {erro && <p role="alert">{erro}</p>}
          {semAntes && !origemMudou && (
            <p>
              Não foi possível mostrar a descrição anterior. Você pode confirmar apenas as outras
              mudanças.
            </p>
          )}
          {!idFonte && (
            <CampoEscolha
              id={`${id}-conta`}
              rotulo="Conta"
              value={idFonte}
              onChange={(e) => escolherFonte(e.currentTarget.value)}
            >
              <option value="">Escolha uma conta</option>
              {permitidas.map((f) => (
                <option key={f.event_id} value={f.event_id}>
                  {f.connection_label}
                </option>
              ))}
            </CampoEscolha>
          )}
          {fonte?.recurring && (
            <CampoEscolha
              id={`${id}-alcance`}
              rotulo="Alcance"
              value={alcance}
              disabled={!!form}
              onChange={(e) => escolherAlcance(e.currentTarget.value as typeof alcance)}
            >
              <option value="">Escolha o alcance</option>
              <option value="este">Só este</option>
              <option value="todos">Todos</option>
            </CampoEscolha>
          )}
          {fonte && !fonte.write_granted && (
            <p>
              Para alterar eventos desta conta, autorize a escrita. Se recusar, a leitura continua
              disponível.{" "}
              <Botao onClick={() => void autorizar()} disabled={semRede}>
                Autorizar edição
              </Botao>
            </p>
          )}
          {fonte && !form && (
            <Botao
              onClick={() => void abrirFormulario()}
              carregando={ocupado}
              disabled={semRede || !alcanceEscolhido}
            >
              {fonte.write_granted ? "Abrir edição" : "Conferir pendência"}
            </Botao>
          )}
          {form && (
            <form id={`${id}-form`} onSubmit={enviarForm}>
              <Grupo disabled={Boolean(pendente.current)}>
                <Campo
                  id={`${id}-titulo`}
                  rotulo="Título"
                  value={form.titulo}
                  onChange={(e) => definirForm({ ...form, titulo: e.currentTarget.value })}
                />
                <Selecao
                  rotulo="Dia inteiro"
                  superficie="janela"
                  checked={form.diaInteiro}
                  onChange={(e) =>
                    definirForm({
                      ...form,
                      diaInteiro: e.currentTarget.checked,
                      inicio: e.currentTarget.checked
                        ? form.inicio.slice(0, 10)
                        : `${form.inicio.slice(0, 10)}T09:00`,
                      fim: e.currentTarget.checked
                        ? form.fim.slice(0, 10)
                        : `${form.fim.slice(0, 10)}T10:00`,
                    })
                  }
                />
                <Campo
                  id={`${id}-inicio`}
                  rotulo="Início"
                  type={form.diaInteiro ? "date" : "datetime-local"}
                  value={form.inicio}
                  onChange={(e) => definirForm({ ...form, inicio: e.currentTarget.value })}
                />
                <Campo
                  id={`${id}-fim`}
                  rotulo="Fim"
                  type={form.diaInteiro ? "date" : "datetime-local"}
                  value={form.fim}
                  onChange={(e) => definirForm({ ...form, fim: e.currentTarget.value })}
                />
                <Campo
                  id={`${id}-local`}
                  rotulo="Local"
                  value={form.local}
                  onChange={(e) => definirForm({ ...form, local: e.currentTarget.value })}
                />
                <AreaDeTexto
                  rotulo="Descrição"
                  id={`${id}-descricao`}
                  value={form.descricao}
                  onChange={(e) => definirForm({ ...form, descricao: e.currentTarget.value })}
                />
                <p>Convidados, repetição, videochamada e anexos ficam como estão.</p>
                {base?.convidadosIncompletos ? (
                  <p>A lista está incompleta. O aviso vai aos convidados do evento no Google.</p>
                ) : base?.convidados.length ? (
                  <div>
                    <p>Quem recebe, se você escolher avisar:</p>
                    <ul>
                      {base.convidados.map((pessoa, indice) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: a origem pode repetir nomes e endereços.
                        <li key={`${pessoa.email ?? "pessoa"}-${indice}`}>
                          {pessoa.name ?? pessoa.email ?? "Convidado"}
                          {pessoa.name && pessoa.email ? ` · ${pessoa.email}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p>Não há convidados na lista recebida.</p>
                )}
                <CampoEscolha
                  id={`${id}-avisar`}
                  rotulo="Avisar convidados"
                  value={avisar}
                  onChange={(e) => escolherAviso(e.currentTarget.value as typeof avisar)}
                >
                  <option value="">Escolha</option>
                  <option value="nao">Não avisar</option>
                  <option value="sim">Avisar os convidados do evento</option>
                </CampoEscolha>
              </Grupo>
            </form>
          )}
        </DialogoCorpo>
        <DialogoRodape hidden={protecao.perguntando}>
          <Botao variante="texto" onClick={protecao.fechar}>
            Voltar
          </Botao>
          {form && !semAntes && (
            <Botao
              variante="texto"
              onClick={() => void propor(false, true)}
              disabled={
                semRede || !avisar || ocupado || (!!pendente.current && !pendente.current.excluir)
              }
            >
              Conferir exclusão
            </Botao>
          )}
          {form && !semAntes && (
            <Botao
              type="submit"
              form={`${id}-form`}
              carregando={ocupado}
              disabled={semRede || !avisar || (!!pendente.current && pendente.current.excluir)}
            >
              Conferir alteração
            </Botao>
          )}
          {semAntes && (
            <Botao
              variante="texto"
              disabled={semRede || ocupado}
              onClick={() =>
                void (async () => {
                  if (
                    await agir("cancelarOperacao", {
                      status: { seen: "proposed", next: "canceled" },
                    })
                  )
                    definirSemAntes(false);
                })()
              }
            >
              Cancelar proposta
            </Botao>
          )}
          {semAntes && (
            <Botao
              variante="texto"
              disabled={semRede || ocupado}
              onClick={() =>
                void (async () => {
                  if (
                    !(await agir("cancelarOperacao", {
                      status: { seen: "proposed", next: "canceled" },
                    }))
                  )
                    return;
                  definirOperacaoId(null);
                  definirEstado(null);
                  definirBase(null);
                  definirForm(null);
                  definirSemAntes(false);
                  await abrirFormulario();
                })()
              }
            >
              Conferir a versão atual
            </Botao>
          )}
          {semAntes &&
            !origemMudou &&
            estado?.content?.changes.some((c) => c.field === "description") &&
            estado.content.changes.some((c) => c.field !== "description") && (
              <Botao
                onClick={() =>
                  void (async () => {
                    if (!estado || !operacaoId) return;
                    definirOcupado(true);
                    try {
                      const id = semDescricaoPendente.current?.id ?? cliente.ids.novo();
                      semDescricaoPendente.current ??= {
                        id,
                        envelope: criarOperacao(
                          {
                            command: "proporAgendaSemDescricao",
                            entity_id: id,
                            observed_version: null,
                            changes: {
                              original: { next: operacaoId },
                              versao: { next: estado.version },
                            },
                          },
                          cliente,
                        ),
                      };
                      const recibo = await cliente.dados.enviar(
                        semDescricaoPendente.current.envelope,
                      );
                      if (recibo.result !== "applied") {
                        semDescricaoPendente.current = null;
                        throw new Error();
                      }
                      await lerOperacao(id);
                      semDescricaoPendente.current = null;
                      definirOperacaoId(id);
                      definirSemAntes(false);
                    } catch {
                      definirErro(
                        "Não foi possível continuar sem a descrição. Confira se há outras mudanças.",
                      );
                    } finally {
                      definirOcupado(false);
                    }
                  })()
                }
                disabled={semRede || ocupado}
              >
                Continuar sem descrição
              </Botao>
            )}
        </DialogoRodape>
      </Dialogo>
    </>
  );
}
