"use client";

import {
  Bloco,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
} from "@app/ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import "./baixar-dados.css";

export interface EstadoDoPacote {
  status: "empty" | "preparing" | "ready" | "expired" | "failed";
  requested_at?: string | null;
  expires_at: string | null;
  exclusions?: readonly string[];
  parts: { number: number; url: string }[];
}

export interface PortaDoPacote {
  ler(signal: AbortSignal): Promise<EstadoDoPacote>;
  pedir(senha: string): Promise<EstadoDoPacote>;
}

const mensagemDe = (erro: unknown, padrao: string) =>
  erro instanceof Error ? erro.message : padrao;

export function BaixarMeusDados({
  porta,
  exclusoes,
  fuso,
}: {
  porta: PortaDoPacote;
  exclusoes: readonly string[];
  fuso: string | null;
}) {
  const [estado, setEstado] = useState<EstadoDoPacote>();
  const [falha, setFalha] = useState<string>();
  const [falhaDoPedido, setFalhaDoPedido] = useState<string>();
  const [lendo, setLendo] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const lendoAgora = useRef<AbortController | null>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const senha = useRef<HTMLInputElement>(null);
  const retorno = useRef<HTMLDivElement>(null);
  const enviandoAgora = useRef(false);
  const pedidoConcluido = useRef(false);
  const botaoPedir = useRef<HTMLButtonElement>(null);
  const preparando = useRef(false);
  preparando.current = estado?.status === "preparing";

  const atualizar = useCallback(async () => {
    lendoAgora.current?.abort();
    const chamada = new AbortController();
    lendoAgora.current = chamada;
    setLendo(true);
    try {
      const pacote = await porta.ler(chamada.signal);
      if (!chamada.signal.aborted) {
        setEstado(pacote);
        setFalha(undefined);
      }
    } catch (erro) {
      if (!chamada.signal.aborted) {
        setFalha(mensagemDe(erro, "Não foi possível carregar o pedido."));
        setEstado((anterior) => (anterior?.status === "preparing" ? anterior : undefined));
      }
    } finally {
      if (lendoAgora.current === chamada) {
        lendoAgora.current = null;
        setLendo(false);
      }
    }
  }, [porta]);

  useEffect(() => {
    const aoRetomar = () => {
      if (
        document.visibilityState === "visible" &&
        !enviandoAgora.current &&
        (!lendoAgora.current || lendoAgora.current.signal.aborted)
      )
        void atualizar();
    };
    const aoMudarVisibilidade = () => {
      if (document.visibilityState !== "visible") {
        lendoAgora.current?.abort();
        return;
      }
      if (!preparando.current) aoRetomar();
    };
    aoRetomar();
    window.addEventListener("focus", aoRetomar);
    window.addEventListener("online", aoRetomar);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    return () => {
      lendoAgora.current?.abort();
      window.removeEventListener("focus", aoRetomar);
      window.removeEventListener("online", aoRetomar);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    };
  }, [atualizar]);

  useEffect(() => {
    if (estado?.status !== "preparing") return;
    let ativo = true;
    let geracao = 0;
    let espera = 5_000;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const agendar = () => {
      if (!ativo || document.visibilityState !== "visible") return;
      temporizador = setTimeout(() => {
        const atual = ++geracao;
        void atualizar().finally(() => {
          if (!ativo || atual !== geracao) return;
          espera = Math.min(espera * 2, 30_000);
          agendar();
        });
      }, espera);
    };
    const aoMudarVisibilidade = () => {
      geracao++;
      clearTimeout(temporizador);
      if (document.visibilityState !== "visible") {
        lendoAgora.current?.abort();
        setLendo(false);
        return;
      }
      espera = 5_000;
      const atual = geracao;
      void atualizar().finally(() => {
        if (ativo && atual === geracao) agendar();
      });
    };
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    agendar();
    return () => {
      ativo = false;
      geracao++;
      clearTimeout(temporizador);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
    };
  }, [atualizar, estado?.status]);

  async function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campo = senha.current;
    if (!campo || enviandoAgora.current) return;
    enviandoAgora.current = true;
    lendoAgora.current?.abort();
    setLendo(false);
    setEnviando(true);
    setFalhaDoPedido(undefined);
    try {
      const digitada = campo.value;
      campo.value = "";
      const pacote = await porta.pedir(digitada);
      setEstado(pacote);
      setFalha(undefined);
      pedidoConcluido.current = true;
      dialogo.current?.close();
    } catch (erro) {
      setFalhaDoPedido(mensagemDe(erro, "Não foi possível pedir a cópia."));
      requestAnimationFrame(() => senha.current?.focus());
    } finally {
      enviandoAgora.current = false;
      setEnviando(false);
    }
  }

  const ate =
    fuso && estado?.expires_at
      ? new Intl.DateTimeFormat("pt-BR", {
          dateStyle: "long",
          timeStyle: "short",
          timeZone: fuso,
        }).format(new Date(estado.expires_at))
      : null;
  const desde = estado?.requested_at
    ? new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: fuso ?? "UTC",
      }).format(new Date(estado.requested_at))
    : null;
  const podePedir = estado && ["empty", "expired", "failed"].includes(estado.status);

  return (
    <Bloco titulo="Baixar meus dados" icone="lista" className="conta-exportacao">
      <p>Peça uma cópia dos seus registros e dos arquivos guardados na sua conta.</p>
      <div className="conta-exportacao-estado" tabIndex={-1} ref={retorno}>
        <div role="status" aria-atomic="true">
          {!estado && !falha && <p>Carregando a situação do pedido…</p>}
          {estado?.status === "preparing" && (
            <p>
              Preparando a sua cópia
              {desde && (
                <>
                  {" "}
                  desde <time dateTime={estado.requested_at ?? undefined}>{desde}</time>
                  {!fuso && " (UTC)"}
                </>
              )}
              . Você pode fechar esta página; a cópia continua sendo preparada.
            </p>
          )}
          {estado?.status === "ready" && (
            <p>
              Sua cópia está pronta.
              {ate && (
                <>
                  {" "}
                  Baixe até <time dateTime={estado.expires_at ?? undefined}>{ate}</time>.
                </>
              )}
            </p>
          )}
          {estado?.status === "expired" && (
            <p>O prazo para baixar a cópia venceu. Você pode pedir outra.</p>
          )}
          {estado?.status === "failed" && (
            <p>
              Não foi possível preparar a sua cópia. Seus dados não foram perdidos. Você pode pedir
              outra.
            </p>
          )}
        </div>
        {falha && <p role="alert">{falha}</p>}
        {(falha || estado?.status === "preparing") && (
          <Botao
            type="button"
            variante="contorno"
            disabled={lendo}
            onClick={() => void atualizar()}
          >
            {falha ? "Tentar novamente" : "Atualizar situação"}
          </Botao>
        )}
        {estado?.status === "ready" && (
          <>
            {estado.parts.length > 1 && (
              <p>
                Extraia todas as partes na mesma pasta antes de abrir <code>inicio.html</code>.
              </p>
            )}
            <ul className="conta-exportacao-partes" aria-label="Partes da cópia">
              {estado.parts.map((parte) => (
                <li key={parte.number}>
                  <a href={parte.url} download>
                    {estado.parts.length === 1 ? "Baixar cópia" : `Baixar parte ${parte.number}`}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        {podePedir && (
          <Botao ref={botaoPedir} type="button" onClick={() => dialogo.current?.showModal()}>
            Pedir uma cópia
          </Botao>
        )}
      </div>
      <details className="conta-exportacao-exclusoes">
        <summary>O que fica de fora</summary>
        <ul>
          {(estado?.exclusions ?? exclusoes).map((texto) => (
            <li key={texto}>{texto}</li>
          ))}
        </ul>
      </details>
      <Dialogo
        aria-labelledby="conta-exportacao-titulo"
        ref={dialogo}
        focoInicialRef={senha}
        focoAlternativoRef={retorno}
        onCancel={(evento) => {
          if (enviandoAgora.current) evento.preventDefault();
        }}
        onClose={() => {
          if (senha.current) senha.current.value = "";
          setFalhaDoPedido(undefined);
          if (!pedidoConcluido.current) return;
          pedidoConcluido.current = false;
          // O Safari pode restaurar o botão antes de React retirar o pedido concluído.
          requestAnimationFrame(() => {
            const foco = document.activeElement;
            if (
              !foco ||
              foco === document.body ||
              foco === botaoPedir.current ||
              dialogo.current?.contains(foco)
            )
              retorno.current?.focus();
          });
        }}
      >
        <DialogoCabecalho>
          <h2 id="conta-exportacao-titulo">Confirme sua senha</h2>
        </DialogoCabecalho>
        <form onSubmit={(evento) => void confirmar(evento)}>
          <DialogoCorpo>
            <p>Digite a senha da sua conta para pedir a cópia.</p>
            <Campo
              id="conta-exportacao-senha"
              ref={senha}
              rotulo="Senha da conta"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              readOnly={enviando}
              erro={falhaDoPedido}
            />
          </DialogoCorpo>
          <DialogoRodape>
            <Botao
              type="button"
              variante="contorno"
              disabled={enviando}
              onClick={() => dialogo.current?.close()}
            >
              Cancelar
            </Botao>
            <Botao type="submit" disabled={enviando} carregando={enviando}>
              Pedir cópia
            </Botao>
          </DialogoRodape>
        </form>
      </Dialogo>
    </Bloco>
  );
}
