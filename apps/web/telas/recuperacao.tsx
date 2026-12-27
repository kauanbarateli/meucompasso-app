"use client";

import { SENHA } from "@app/conta/dominio";
import { Bloco, Botao, Campo, CampoSenha, useHidratado } from "@app/ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { CascaDaEntrada } from "./entrada.tsx";
import { pedirSobreSenha } from "./pedido-de-senha.ts";

const AVISO_DO_COFRE = "A senha do Cofre é outra e não muda aqui.";
const RECEBIDO = "Se houver uma conta com este e-mail, o link chega em alguns minutos.";

export function RecuperarSenha({ nome }: { nome: string }) {
  const hidratado = useHidratado();
  const [enviando, enviar] = useState(false);
  const [recebido, receber] = useState(false);
  const [falha, falhar] = useState<string>();
  const [desafio, setDesafio] = useState<{ token: string; pergunta: string }>();
  const formulario = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (desafio)
      formulario.current?.querySelector<HTMLElement>('[name="resposta-desafio"]')?.focus();
  }, [desafio]);

  async function pedir(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const formulario = evento.currentTarget;
    const campos = new FormData(formulario);
    const email = String(campos.get("email"));
    enviar(true);
    falhar(undefined);
    const resposta = await pedirSobreSenha("/api/recuperar-senha", {
      email,
      ...(desafio && {
        desafio: { token: desafio.token, resposta: String(campos.get("resposta-desafio") ?? "") },
      }),
    });
    enviar(false);
    if (resposta.ok) {
      formulario.reset();
      receber(true);
    } else {
      if (resposta.desafio) setDesafio(resposta.desafio);
      falhar(resposta.mensagem);
    }
  }

  return (
    <CascaDaEntrada nome={nome}>
      <Bloco titulo="Recuperar senha">
        {recebido ? (
          <p role="status">{RECEBIDO}</p>
        ) : (
          <form ref={formulario} method="post" className="entrada-formulario" onSubmit={pedir}>
            <Campo
              id="email"
              name="email"
              rotulo="E-mail"
              type="email"
              autoComplete="username"
              required
            />
            {desafio && (
              <Campo
                id="resposta-desafio"
                name="resposta-desafio"
                rotulo={desafio.pergunta}
                autoComplete="off"
                required
              />
            )}
            <p className="entrada-dica">{AVISO_DO_COFRE}</p>
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
            <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
              Enviar link
            </Botao>
          </form>
        )}
      </Bloco>
      <p className="entrada-outra">
        <a href="/entrar">Voltar para entrar</a>
      </p>
    </CascaDaEntrada>
  );
}

type EstadoDoLink = "conferindo" | "valido" | "vencido" | "sem_resposta" | "trocada";

export function NovaSenha({ nome }: { nome: string }) {
  const hidratado = useHidratado();
  const token = useRef<string>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const [estado, mostrar] = useState<EstadoDoLink>("conferindo");
  const consulta = useRef<AbortController>(null);
  const troca = useRef<AbortController>(null);
  const [enviando, enviar] = useState(false);
  const [falha, falhar] = useState<string>();

  const conferir = useCallback(async () => {
    const codigo = token.current;
    if (!codigo) {
      mostrar("vencido");
      return;
    }
    consulta.current?.abort();
    const abortar = new AbortController();
    consulta.current = abortar;
    mostrar("conferindo");
    const resposta = await pedirSobreSenha(
      "/api/conferir-recuperacao",
      { token: codigo },
      undefined,
      abortar.signal,
    );
    if (abortar.signal.aborted) return;
    mostrar(
      resposta.ok ? "valido" : resposta.codigo === "link_invalido" ? "vencido" : "sem_resposta",
    );
  }, []);

  useEffect(() => {
    const limparFormulario = () => {
      troca.current?.abort();
      formulario.current?.reset();
      enviar(false);
      falhar(undefined);
    };
    const lerLink = () => {
      const hash = window.location.hash.slice(1);
      if (!hash) return;
      // O fragmento só passa à memória, mesmo quando se cola outro link nesta aba.
      window.history.replaceState(null, "", window.location.pathname);
      token.current = hash;
      limparFormulario();
      void conferir();
    };
    if (window.location.hash) lerLink();
    else void conferir();

    const esquecer = () => {
      token.current = null;
      limparFormulario();
      mostrar("vencido");
      consulta.current?.abort();
    };
    const aoVoltar = (evento: PageTransitionEvent) => {
      if (evento.persisted) esquecer();
    };
    window.addEventListener("hashchange", lerLink);
    window.addEventListener("pagehide", esquecer);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      consulta.current?.abort();
      troca.current?.abort();
      window.removeEventListener("hashchange", lerLink);
      window.removeEventListener("pagehide", esquecer);
      window.removeEventListener("pageshow", aoVoltar);
    };
  }, [conferir]);

  async function trocar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const codigo = token.current;
    if (!codigo || enviando) return;
    const campos = evento.currentTarget;
    const senha = String(new FormData(campos).get("senha"));
    enviar(true);
    falhar(undefined);
    const abortar = new AbortController();
    troca.current = abortar;
    const resposta = await pedirSobreSenha(
      "/api/nova-senha",
      { token: codigo, senha },
      undefined,
      abortar.signal,
    );
    if (abortar.signal.aborted) return;
    troca.current = null;
    enviar(false);
    if (resposta.ok || resposta.codigo === "link_invalido") {
      campos.reset();
      token.current = null;
      mostrar(resposta.ok ? "trocada" : "vencido");
    } else falhar(resposta.mensagem);
  }

  return (
    <CascaDaEntrada nome={nome}>
      <Bloco titulo={estado === "vencido" ? "Link inválido" : "Definir nova senha"}>
        {estado === "conferindo" && <p role="status">Conferindo o link…</p>}
        {estado === "sem_resposta" && (
          <>
            <p role="alert">Sem resposta. Confira a conexão.</p>
            <Botao variante="contorno" onClick={() => void conferir()}>
              Tentar de novo
            </Botao>
          </>
        )}
        {estado === "vencido" && (
          <>
            <p>Este link não vale mais.</p>
            <a href="/recuperar-senha">Pedir outro link</a>
          </>
        )}
        {estado === "trocada" && (
          <>
            <p role="status">Senha trocada. Entre com a nova senha.</p>
            <a href="/entrar">Entrar</a>
          </>
        )}
        {estado === "valido" && (
          <form ref={formulario} method="post" className="entrada-formulario" onSubmit={trocar}>
            <CampoSenha
              id="nova-senha"
              name="senha"
              rotulo="Nova senha"
              autoComplete="new-password"
              required
            />
            <p className="entrada-dica">Use {SENHA.minimo} caracteres ou mais.</p>
            <p className="entrada-dica">{AVISO_DO_COFRE}</p>
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
            <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
              Salvar nova senha
            </Botao>
          </form>
        )}
      </Bloco>
    </CascaDaEntrada>
  );
}
