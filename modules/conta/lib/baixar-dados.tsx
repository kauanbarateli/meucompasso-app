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
        setEstado(undefined);
      }
    } finally {
      if (!chamada.signal.aborted) setLendo(false);
    }
  }, [porta]);

  useEffect(() => {
    void atualizar();
    window.addEventListener("focus", atualizar);
    window.addEventListener("online", atualizar);
    return () => {
      lendoAgora.current?.abort();
      window.removeEventListener("focus", atualizar);
      window.removeEventListener("online", atualizar);
    };
  }, [atualizar]);

  useEffect(() => {
    if (estado?.status !== "preparing") return;
    let leituras = 0;
    const reler = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (++leituras >= 12) window.clearInterval(reler);
      void atualizar();
    }, 5_000);
    return () => window.clearInterval(reler);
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
  const podePedir = estado && ["empty", "expired", "failed"].includes(estado.status);

  return (
    <Bloco titulo="Baixar meus dados" icone="lista" className="conta-exportacao">
      <p>Peça uma cópia dos seus registros e dos arquivos guardados na sua conta.</p>
      <div className="conta-exportacao-estado" tabIndex={-1} ref={retorno}>
        <div role="status" aria-atomic="true">
          {!estado && !falha && <p>Carregando a situação do pedido…</p>}
          {estado?.status === "preparing" && (
            <p>Preparando a sua cópia. Você pode voltar mais tarde.</p>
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
            <p>Não foi possível preparar a sua cópia. Você pode pedir outra.</p>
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
