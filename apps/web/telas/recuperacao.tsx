"use client";

import { SENHA } from "@app/conta/dominio";
import { Bloco, Botao, Campo } from "@app/ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { CampoSenha } from "./campo-senha.tsx";
import { CascaDaEntrada } from "./entrada.tsx";
import { pedirSobreSenha } from "./pedido-de-senha.ts";

const AVISO_DO_COFRE = "A senha do Cofre é outra e não muda aqui.";
const RECEBIDO = "Se houver uma conta com este e-mail, o link chega em alguns minutos.";

export function RecuperarSenha({ nome }: { nome: string }) {
  const [enviando, enviar] = useState(false);
  const [recebido, receber] = useState(false);
  const [falha, falhar] = useState<string>();

  async function pedir(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const formulario = evento.currentTarget;
    const email = String(new FormData(formulario).get("email"));
    enviar(true);
    falhar(undefined);
    const resposta = await pedirSobreSenha("/api/recuperar-senha", { email });
    enviar(false);
    if (resposta.ok) {
      formulario.reset();
      receber(true);
    } else falhar(resposta.mensagem);
  }

  return (
    <CascaDaEntrada nome={nome}>
      <Bloco titulo="Recuperar senha">
        {recebido ? (
          <p role="status">{RECEBIDO}</p>
        ) : (
          <form method="post" className="entrada-formulario" onSubmit={pedir}>
            <Campo
              id="email"
              name="email"
              rotulo="E-mail"
              type="email"
              autoComplete="username"
              required
            />
            <p className="entrada-dica">{AVISO_DO_COFRE}</p>
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
            <Botao type="submit" variante="horizonte" carregando={enviando}>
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
  const token = useRef<string>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const [estado, mostrar] = useState<EstadoDoLink>("conferindo");
  const consulta = useRef<AbortController>(null);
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
    // O fragmento nunca chega ao servidor e só passa à memória. Limpe a entrada atual
    // antes de abrir outro endereço a partir da página.
    if (window.location.hash) {
      token.current = window.location.hash.slice(1);
      window.history.replaceState(null, "", window.location.pathname);
    }
    void conferir();
    const esquecer = () => {
      token.current = null;
      formulario.current?.reset();
      mostrar("vencido");
      consulta.current?.abort();
    };
    const aoVoltar = (evento: PageTransitionEvent) => {
      if (evento.persisted) esquecer();
    };
    window.addEventListener("pagehide", esquecer);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      consulta.current?.abort();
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
    const resposta = await pedirSobreSenha("/api/nova-senha", { token: codigo, senha });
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
            <Botao type="submit" variante="horizonte" carregando={enviando}>
              Salvar nova senha
            </Botao>
          </form>
        )}
      </Bloco>
    </CascaDaEntrada>
  );
}
