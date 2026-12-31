"use client";

import { lerProduto } from "@app/base/produto";
import { MolduraDaEntrada, PAINEL_DA_ENTRADA, RodapeLegal } from "@app/conta/interface";
import { Botao, Campo, CampoSenha, Selecao } from "@app/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Assinatura } from "./assinatura.tsx";

type Textos = Record<string, number>;
export function RecuperarContaPendente({ nome, textos }: { nome: string; textos: Textos }) {
  const token = useRef("");
  const formulario = useRef<HTMLFormElement | null>(null);
  const pedido = useRef<AbortController | null>(null);
  const [outra, escolherOutra] = useState(false);
  const [minha, escolherMinha] = useState(false);
  const [enviando, enviar] = useState(false);
  const [falha, falhar] = useState("");
  useEffect(() => {
    const esquecer = () => {
      token.current = "";
      pedido.current?.abort();
      formulario.current?.reset();
      falhar("Este link não vale mais. Peça outro para continuar.");
    };
    const lerLink = () => {
      const novo = window.location.hash.slice(1);
      if (!novo) return;
      pedido.current?.abort();
      formulario.current?.reset();
      token.current = novo;
      window.history.replaceState(null, "", window.location.pathname);
      escolherOutra(false);
      escolherMinha(false);
      falhar("");
      enviar(false);
    };
    const aoVoltar = (evento: PageTransitionEvent) => {
      if (evento.persisted) esquecer();
    };
    if (window.location.hash) lerLink();
    else esquecer();
    window.addEventListener("hashchange", lerLink);
    window.addEventListener("pagehide", esquecer);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      pedido.current?.abort();
      window.removeEventListener("hashchange", lerLink);
      window.removeEventListener("pagehide", esquecer);
      window.removeEventListener("pageshow", aoVoltar);
    };
  }, []);
  async function criar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando || !token.current) return;
    const dados = new FormData(evento.currentTarget);
    enviar(true);
    falhar("");
    const abortar = new AbortController();
    pedido.current = abortar;
    try {
      const resposta = await fetch("/api/comecar-outra-conta", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: token.current,
          nome: String(dados.get("nome")),
          senha: String(dados.get("senha")),
          fuso: String(dados.get("fuso")),
          aceite: textos,
        }),
        signal: AbortSignal.any([abortar.signal, AbortSignal.timeout(15_000)]),
      });
      if (abortar.signal.aborted) return;
      if (resposta.ok) window.location.assign("/");
      else {
        const corpo = (await resposta.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        falhar(corpo?.error?.message ?? "Não foi possível continuar. Tente de novo.");
      }
    } catch {
      if (!abortar.signal.aborted)
        falhar("Sem resposta. Tente entrar com o endereço e a senha que escolheu.");
    } finally {
      if (!abortar.signal.aborted) enviar(false);
    }
  }
  return (
    <MolduraDaEntrada
      marca={<Assinatura nome={nome} endereco={lerProduto().marca.assinatura} />}
      painel={PAINEL_DA_ENTRADA}
      rodape={<RodapeLegal emOutraAba />}
      titulo="Recuperar acesso"
      chave={outra ? "outra" : "escolha"}
      explicacao={
        outra ? "Você começará uma conta nova." : "Escolha como continuar com este endereço."
      }
    >
      {falha && <p role="alert">{falha}</p>}
      {outra ? (
        <form method="post" ref={formulario} className="entrada-formulario" onSubmit={criar}>
          <Campo id="nome-da-conta" name="nome" rotulo="Nome" autoComplete="name" required />
          <CampoSenha
            id="senha-da-conta"
            name="senha"
            rotulo="Senha"
            autoComplete="new-password"
            required
          />
          <Campo id="fuso-da-conta" name="fuso" rotulo="Fuso horário" defaultValue="UTC" required />
          <Selecao
            required
            rotulo="Li e aceito os termos de uso e a política de privacidade."
            conteudo={
              <>
                Li e aceito os{" "}
                <a href="/termos" target="_blank" rel="noopener">
                  termos de uso
                </a>{" "}
                e a{" "}
                <a href="/privacidade" target="_blank" rel="noopener">
                  política de privacidade
                </a>
                .
              </>
            }
          />
          <Botao type="submit" variante="horizonte" carregando={enviando}>
            Criar outra conta
          </Botao>
        </form>
      ) : (
        <div className="moldura-acoes">
          {minha ? (
            <p role="status">
              Confirme o e-mail no aparelho onde a conta está aberta e peça a recuperação novamente.
            </p>
          ) : (
            <Botao variante="contorno" onClick={() => escolherMinha(true)}>
              Esta conta é minha
            </Botao>
          )}
          <Botao variante="contorno" onClick={() => escolherOutra(true)}>
            Não reconheço esta conta
          </Botao>
        </div>
      )}
    </MolduraDaEntrada>
  );
}
