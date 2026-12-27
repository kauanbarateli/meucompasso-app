"use client";

import { SENHA } from "@app/conta/dominio";
import {
  AVISO_DO_COFRE,
  CascaDaEntrada,
  type PedidoDoLink,
  RecuperarSenha,
  RecusaDaEntrada,
} from "@app/conta/interface";
import { Bloco, Botao, CampoSenha, useHidratado } from "@app/ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { pedirSobreSenha } from "./pedido-de-senha.ts";

/** O "Esqueci a senha" é do módulo; aqui ele pede o link pela API do site. */
export function RecuperarSenhaWeb({ nome }: { nome: string }) {
  return <RecuperarSenha nome={nome} pedirLink={pedirLink} />;
}

async function pedirLink({ email, desafio }: PedidoDoLink) {
  const resposta = await pedirSobreSenha("/api/recuperar-senha", {
    email,
    ...(desafio && { desafio: { token: desafio.token, resposta: desafio.resposta } }),
  });
  if (!resposta.ok) throw new RecusaDaEntrada(resposta.mensagem, resposta);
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
