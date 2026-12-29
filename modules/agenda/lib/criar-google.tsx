"use client";

import { type Fuso, instanteDaParede } from "@app/base/tempo";
import { criarOperacao, type Operacao } from "@app/cliente/dados";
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
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { fimExclusivo, mostrarCampoGoogle } from "./campos-google.ts";
import { motivoDaProposta, motivoDaRecusa } from "./falhas-de-envio.ts";
import { useAgendaNoMac } from "./no-mac.tsx";
import "@app/ui/confirmacao.css";

const agendas = z.array(
  z.object({
    id: z.string(),
    conexao: z.string(),
    calendario: z.string(),
    conta: z.string(),
    podeEscrever: z.boolean(),
    operacao: z.object({ id: z.string(), situacao: z.string() }).nullable(),
  }),
);
const detalhe = z.object({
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
  content: z
    .object({
      title: z.string(),
      action: z.string(),
      account: z.string(),
      destination: z.string(),
      consequence: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          before: z.string().nullable(),
          after: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
});
type Estado = z.infer<typeof detalhe>;
const nomes: Record<string, string> = {
  title: "Título",
  start: "Início",
  end: "Fim",
  location: "Local",
  description: "Descrição",
};

export function CriarGoogle({
  dia,
  fuso,
  semRede,
  aoFechar,
  aoMudar,
}: {
  dia: string;
  fuso: Fuso;
  semRede: boolean;
  aoFechar(): void;
  aoMudar(): void;
}) {
  const cliente = useCliente();
  const { autorizarNoNavegador } = useAgendaNoMac();
  const id = useId();
  const janela = useRef<HTMLDialogElement>(null);
  const confirmar = useRef<HTMLDialogElement>(null);
  const mudando = useRef(false);
  const [idExterno] = useState(() => cliente.ids.novo().replaceAll("-", ""));
  const [lista, setLista] = useState<z.infer<typeof agendas> | null>(null);
  const [calendario, setCalendario] = useState("");
  const [titulo, setTitulo] = useState("");
  const [inicio, setInicio] = useState(`${dia}T09:00`);
  const [fim, setFim] = useState(`${dia}T10:00`);
  const [diaInteiro, setDiaInteiro] = useState(false);
  const [local, setLocal] = useState("");
  const [descricao, setDescricao] = useState("");
  const [aviso, setAviso] = useState<"" | "sim" | "nao">("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupadoEstado] = useState(false);
  const ocupadoRef = useRef(false);
  /** A confirmação fechou a janela toda: nada mais a segura. */
  const encerrada = useRef(false);
  function setOcupado(valor: boolean) {
    ocupadoRef.current = valor;
    setOcupadoEstado(valor);
  }
  const [operacaoId, setOperacaoId] = useState<string | null>(null);
  const pendente = useRef<{ id: string; envelope: Operacao } | null>(null);
  const [estado, setEstado] = useState<Estado | null>(null);
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    ocupado: () => !encerrada.current && ocupadoRef.current,
    mudou: () => {
      const d = janela.current;
      if (!d?.open) return false;
      const campo = (sufixo: string) =>
        d.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id$="-${sufixo}"]`)?.value ?? "";
      const inteiro = d.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked ?? false;
      return (
        campo("titulo") !== "" ||
        campo("local") !== "" ||
        campo("descricao") !== "" ||
        inteiro ||
        campo("inicio") !== `${dia}T09:00` ||
        campo("fim") !== `${dia}T10:00`
      );
    },
    aoFechar,
  });
  const escolhida = lista?.find((item) => item.id === calendario);
  const atualizarAgendas = useCallback(async () => {
    try {
      setLista(
        agendas.parse(
          await cliente.dados.consultar("agendasGoogleParaCriar", {}, { somenteServico: true }),
        ),
      );
    } catch (causa) {
      setErro(avisoSemServico("Não foi possível ler suas agendas. Confira a conexão.", causa));
    }
  }, [cliente.dados]);
  const ler = useCallback(
    async (op: string) => {
      const lida = detalhe.parse(
        await cliente.dados.consultar("detalheDaOperacao", { id: op }, { somenteServico: true }),
      );
      setEstado(lida);
    },
    [cliente.dados],
  );
  useEffect(() => {
    if (!janela.current?.open) janela.current?.showModal();
  }, []);
  // A lista volta a ser consultada depois da autorização sem apagar o formulário.
  useEffect(() => {
    void atualizarAgendas();
    const voltar = () => void atualizarAgendas();
    window.addEventListener("focus", voltar);
    return () => window.removeEventListener("focus", voltar);
  }, [atualizarAgendas]);
  useEffect(() => {
    if (operacaoId && estado && !confirmar.current?.open) confirmar.current?.showModal();
  }, [operacaoId, estado]);
  const avisarMudanca = useRef(aoMudar);
  avisarMudanca.current = aoMudar;
  useEffect(() => {
    if (estado?.status === "done" && estado.reason !== "closed_by_person") avisarMudanca.current();
  }, [estado?.status, estado?.reason]);
  useEffect(() => {
    if (
      !operacaoId ||
      (!estado?.checking && !["confirmed", "executing", "uncertain"].includes(estado?.status ?? ""))
    )
      return;
    const timer = setInterval(() => void ler(operacaoId).catch(() => {}), 2000);
    return () => clearInterval(timer);
  }, [operacaoId, estado?.status, estado?.checking, ler]);
  async function autorizar() {
    if (!escolhida || semRede) return;
    if (autorizarNoNavegador) {
      try {
        await autorizarNoNavegador();
        setErro(
          "No navegador, escolha criar evento no Google e autorize a edição. Depois, volte a esta janela.",
        );
      } catch {
        setErro("Não foi possível abrir a Agenda no navegador. A leitura continua disponível.");
      }
      return;
    }
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setErro(
        "O navegador bloqueou a janela de autorização. Permita janelas deste site e tente de novo.",
      );
      return;
    }
    try {
      const resposta = await fetch("/api/conexoes/google/autorizar", {
        method: "POST",
        headers: { "content-type": "application/json", "x-app-account": cliente.dados.conta },
        body: JSON.stringify({ reconectar: escolhida.conexao, finalidade: "agenda_editar" }),
        signal: AbortSignal.timeout(15_000),
      });
      const dados: unknown = await resposta.json();
      if (
        !resposta.ok ||
        !dados ||
        typeof dados !== "object" ||
        !("data" in dados) ||
        !dados.data ||
        typeof dados.data !== "object" ||
        !("endereco" in dados.data) ||
        typeof dados.data.endereco !== "string"
      )
        throw new Error();
      const url = new URL(dados.data.endereco);
      if (
        !(url.protocol === "https:" && url.hostname === "accounts.google.com") &&
        url.origin !== window.location.origin
      )
        throw new Error();
      popup.location.assign(url.href);
      setErro(
        "Depois de autorizar, volte a esta janela. Se recusar, a leitura continua disponível.",
      );
    } catch {
      popup.close();
      setErro(
        "Não foi possível abrir a autorização. Tente de novo. A leitura continua disponível.",
      );
    }
  }
  async function propor() {
    if (!escolhida?.podeEscrever || !aviso || semRede || ocupado) return;
    const comeco = diaInteiro ? inicio : instanteDaParede(inicio, fuso);
    const termino = diaInteiro && fim ? fimExclusivo(fim) : instanteDaParede(fim, fuso);
    if (!titulo.trim() || !comeco || !termino || comeco >= termino) {
      setErro("Confira título, início e fim.");
      return;
    }
    setOcupado(true);
    setErro(null);
    try {
      if (!pendente.current) {
        const op = cliente.ids.novo();
        const changes = [
          { field: "title", before: null, after: titulo },
          { field: "start", before: null, after: comeco },
          { field: "end", before: null, after: termino },
          ...(local ? [{ field: "location", before: null, after: local }] : []),
          ...(descricao ? [{ field: "description", before: null, after: descricao }] : []),
        ];
        pendente.current = {
          id: op,
          envelope: criarOperacao(
            {
              command: "proporCriacaoAgendaGoogle",
              entity_id: op,
              observed_version: null,
              changes: {
                calendario: { next: calendario },
                evento_google: { next: idExterno },
                avisar: { next: aviso === "sim" },
                changes: { next: changes },
              },
            },
            cliente,
          ),
        };
      }
      const recibo = await cliente.dados.enviar(pendente.current.envelope);
      if (recibo.result !== "applied") {
        pendente.current = null;
        throw new Error();
      }
      const op = pendente.current.id;
      await ler(op);
      mudando.current = true;
      janela.current?.close();
      setOperacaoId(op);
    } catch {
      setErro("Não foi possível preparar a criação. Confira o envio antes de tentar novamente.");
    } finally {
      setOcupado(false);
    }
  }
  async function agir(
    comando: string,
    changes: { [campo: string]: { seen: string | boolean | null; next: string | boolean | null } },
  ) {
    if (!estado || !operacaoId || semRede) return;
    setOcupado(true);
    setErro(null);
    try {
      const recibo = await cliente.dados.enviar(
        criarOperacao(
          { command: comando, entity_id: operacaoId, observed_version: estado.version, changes },
          cliente,
        ),
      );
      if (recibo.result !== "applied") throw new Error();
    } catch {
      setErro("Não foi possível confirmar. Confira o envio antes de tentar novamente.");
    } finally {
      await ler(operacaoId).catch(() => setErro("Não foi possível conferir a criação."));
      setOcupado(false);
    }
  }
  let confirmacaoVisual: ReactNode = null;
  if (operacaoId && estado) {
    const c = estado.content;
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
                  : {
                      tipo: "proposta",
                      verbo: c?.action ?? "Criar evento",
                      vencida: estado.expired || estado.reason === "confirmation_expired",
                      motivo: motivoDaProposta(estado.reason, estado.checking),
                      enviando: ocupado || estado.checking || estado.status !== "proposed",
                      aoConfirmar: () =>
                        void agir("confirmarOperacao", {
                          status: { seen: "proposed", next: "confirmed" },
                          seal: { seen: estado.seal, next: estado.seal },
                          expired: { seen: false, next: false },
                        }),
                      aoCancelar: () =>
                        void agir("cancelarOperacao", {
                          status: { seen: "proposed", next: "canceled" },
                        }),
                      aoConferirDeNovo: () =>
                        void agir("conferirOperacaoDeNovo", {
                          expired: { seen: true, next: false },
                        }),
                    };
    confirmacaoVisual = (
      <ConfirmacaoDeOperacao
        ref={confirmar}
        titulo="Conferir criação"
        servico={{ nome: "Google", artigo: "o", item: "o evento" }}
        situacao={situacao}
        semRede={semRede}
        objeto={c?.title}
        conta={c?.account}
        destino={c?.destination}
        mudancas={(c?.changes ?? []).map((item) => ({
          campo: nomes[item.field] ?? item.field,
          antes: "",
          depois: mostrarCampoGoogle(item.field, item.after, fuso),
        }))}
        consequencia={c?.consequence}
        erro={
          estado.reason === "account_disconnected"
            ? "A conta foi desligada antes de confirmarmos."
            : erro
        }
        aoFechar={() => {
          encerrada.current = true;
          // Sai pelo histórico: desmontada sem voltar, a entrada dela sobra.
          protecao.salvo();
        }}
      />
    );
  }
  return (
    <>
      {confirmacaoVisual}
      <Dialogo
        ref={janela}
        aria-label="Criar evento no Google"
        onClose={() => {
          if (mudando.current) {
            mudando.current = false;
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
          <h2>Criar evento no Google</h2>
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
              {avisoSemServico("Sem internet. Para criar no Google, conecte-se.")}
            </p>
          )}
          {erro && <p role="alert">{erro}</p>}
          <Grupo disabled={Boolean(pendente.current)}>
            {lista?.length === 0 && <p>Não há agenda própria conectada e visível.</p>}
            <CampoEscolha
              id={`${id}-agenda`}
              rotulo="Conta e calendário"
              value={calendario}
              onChange={(e) => setCalendario(e.currentTarget.value)}
            >
              <option value="">Escolha</option>
              {lista?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.conta} · {item.calendario}
                </option>
              ))}
            </CampoEscolha>
            {escolhida?.operacao && (
              <p>
                Há uma criação pendente nesta agenda.{" "}
                <Botao
                  onClick={() =>
                    void (async () => {
                      try {
                        const op = escolhida.operacao?.id;
                        if (!op) return;
                        await ler(op);
                        mudando.current = true;
                        janela.current?.close();
                        setOperacaoId(op);
                      } catch {
                        setErro("Não foi possível conferir a criação pendente.");
                      }
                    })()
                  }
                  disabled={semRede}
                >
                  Conferir criação pendente
                </Botao>
              </p>
            )}
            {escolhida && !escolhida.podeEscrever && (
              <p>
                Autorize a escrita para criar eventos. Se recusar, a leitura continua.{" "}
                <Botao disabled={semRede} onClick={() => void autorizar()}>
                  Autorizar edição
                </Botao>
              </p>
            )}
            <Campo
              id={`${id}-titulo`}
              rotulo="Título"
              value={titulo}
              onChange={(e) => setTitulo(e.currentTarget.value)}
            />
            <Selecao
              rotulo="Dia inteiro"
              superficie="janela"
              checked={diaInteiro}
              onChange={(e) => {
                const diaTodo = e.currentTarget.checked;
                setDiaInteiro(diaTodo);
                setInicio(diaTodo ? inicio.slice(0, 10) : `${inicio.slice(0, 10)}T09:00`);
                setFim(diaTodo ? fim.slice(0, 10) : `${fim.slice(0, 10)}T10:00`);
              }}
            />
            <Campo
              id={`${id}-inicio`}
              rotulo="Início"
              type={diaInteiro ? "date" : "datetime-local"}
              value={inicio}
              onChange={(e) => setInicio(e.currentTarget.value)}
            />
            <Campo
              id={`${id}-fim`}
              rotulo="Fim"
              type={diaInteiro ? "date" : "datetime-local"}
              value={fim}
              onChange={(e) => setFim(e.currentTarget.value)}
            />
            <Campo
              id={`${id}-local`}
              rotulo="Local"
              value={local}
              onChange={(e) => setLocal(e.currentTarget.value)}
            />
            <AreaDeTexto
              rotulo="Descrição"
              id={`${id}-descricao`}
              value={descricao}
              onChange={(e) => setDescricao(e.currentTarget.value)}
            />
            <CampoEscolha
              id={`${id}-avisar`}
              rotulo="Avisar convidados"
              value={aviso}
              onChange={(e) => setAviso(e.currentTarget.value as typeof aviso)}
            >
              <option value="">Escolha</option>
              <option value="nao">Não avisar</option>
              <option value="sim">Avisar os convidados do evento</option>
            </CampoEscolha>
          </Grupo>
        </DialogoCorpo>
        <DialogoRodape hidden={protecao.perguntando}>
          <Botao variante="texto" onClick={protecao.fechar}>
            Voltar
          </Botao>
          <Botao
            disabled={semRede || !escolhida?.podeEscrever || !aviso}
            carregando={ocupado}
            onClick={() => void propor()}
          >
            Conferir criação
          </Botao>
        </DialogoRodape>
      </Dialogo>
    </>
  );
}
