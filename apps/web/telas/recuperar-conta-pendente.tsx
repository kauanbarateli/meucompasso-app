"use client";

import { Bloco, Botao, Campo, CampoSenha } from "@app/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { CascaDaEntrada } from "./entrada.tsx";

type Textos = Record<string, number>;
export function RecuperarContaPendente({ nome, textos }: { nome: string; textos: Textos }) {
  const token = useRef("");
  const [outra, escolherOutra] = useState(false);
  const [minha, escolherMinha] = useState(false);
  const [enviando, enviar] = useState(false);
  const [falha, falhar] = useState("");
  useEffect(() => {
    token.current = window.location.hash.slice(1);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);
  async function criar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando || !token.current) return;
    const dados = new FormData(evento.currentTarget);
    enviar(true);
    falhar("");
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
        signal: AbortSignal.timeout(15_000),
      });
      if (resposta.ok) window.location.assign("/");
      else {
        const corpo = (await resposta.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        falhar(corpo?.error?.message ?? "Não foi possível continuar. Tente de novo.");
      }
    } catch {
      falhar("Sem resposta. Tente entrar com o endereço e a senha que escolheu.");
    } finally {
      enviar(false);
    }
  }
  return (
    <CascaDaEntrada nome={nome}>
      <Bloco titulo="Recuperar acesso">
        {outra ? (
          <form className="entrada-formulario" onSubmit={criar}>
            <p>Você começará uma conta nova.</p>
            <Campo id="nome-da-conta" name="nome" rotulo="Nome" autoComplete="name" required />
            <CampoSenha
              id="senha-da-conta"
              name="senha"
              rotulo="Senha"
              autoComplete="new-password"
              required
            />
            <Campo
              id="fuso-da-conta"
              name="fuso"
              rotulo="Fuso horário"
              defaultValue="UTC"
              required
            />
            <label>
              <input type="checkbox" required /> Li e aceito os <a href="/termos">termos de uso</a>{" "}
              e a <a href="/privacidade">política de privacidade</a>.
            </label>
            {falha && <p role="alert">{falha}</p>}
            <Botao type="submit" variante="horizonte" carregando={enviando}>
              Criar outra conta
            </Botao>
          </form>
        ) : (
          <>
            <p>Escolha como continuar com este endereço.</p>
            {minha ? (
              <p role="status">
                Confirme o e-mail no aparelho onde a conta está aberta e peça a recuperação
                novamente.
              </p>
            ) : (
              <Botao variante="contorno" onClick={() => escolherMinha(true)}>
                Esta conta é minha
              </Botao>
            )}
            <Botao variante="contorno" onClick={() => escolherOutra(true)}>
              Não reconheço esta conta
            </Botao>
          </>
        )}
      </Bloco>
    </CascaDaEntrada>
  );
}
