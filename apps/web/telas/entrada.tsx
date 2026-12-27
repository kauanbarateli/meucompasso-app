"use client";

/** A entrada mínima. Não há quadro no Figma: só componentes do pacote. */
import { Bloco, Botao, Campo, CampoSenha, useHidratado } from "@app/ui";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import "./entrada.css";
import { RodapeLegal } from "./rodape-legal.tsx";

export function CascaDaEntrada({
  nome,
  frase = null,
  rodapeEmOutraAba = false,
  children,
}: {
  nome: string;
  frase?: string | null;
  rodapeEmOutraAba?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <main className="entrada">
        <header className="entrada-marca">
          <h1>{nome}</h1>
          {frase && <p>{frase}</p>}
        </header>
        {children}
      </main>
      <RodapeLegal emOutraAba={rodapeEmOutraAba} />
    </>
  );
}

export interface DadosDaEntrada {
  email: string;
  senha: string;
  desafio?: { token: string; resposta: string };
}

export class EntradaRecusada extends Error {
  readonly desafio: { token: string; pergunta: string } | undefined;
  constructor(mensagem: string, desafio?: { token: string; pergunta: string }) {
    super(mensagem);
    this.name = "EntradaRecusada";
    this.desafio = desafio;
  }
}

export function Entrada({
  nome,
  frase,
  entrar,
  criarConta = false,
}: {
  nome: string;
  /** Nulo enquanto a frase prometer o que não existe. */
  frase: string | null;
  /** Só com o cadastro aberto. */
  criarConta?: boolean;
  /** Resolve quando a sessão existe. A mensagem do erro vai para a pessoa. */
  entrar(dados: DadosDaEntrada): Promise<void>;
}) {
  const hidratado = useHidratado();
  const campoSenha = useRef<HTMLInputElement>(null);
  const emAndamento = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const [desafio, setDesafio] = useState<{ token: string; pergunta: string }>();
  const formulario = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (desafio)
      formulario.current?.querySelector<HTMLElement>('[name="resposta-desafio"]')?.focus();
  }, [desafio]);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (emAndamento.current) return;
    const campos = new FormData(evento.currentTarget);
    emAndamento.current = true;
    setEnviando(true);
    setFalha(null);
    try {
      // Só volta a liberar o botão quando falha: depois de entrar, a página troca.
      await entrar({
        email: String(campos.get("email")),
        senha: String(campos.get("senha")),
        ...(desafio && {
          desafio: { token: desafio.token, resposta: String(campos.get("resposta-desafio") ?? "") },
        }),
      });
    } catch (erro) {
      setFalha(erro instanceof Error ? erro.message : "Não foi possível entrar.");
      emAndamento.current = false;
      setEnviando(false);
      if (erro instanceof EntradaRecusada && erro.desafio) {
        setDesafio(erro.desafio);
      } else if (campoSenha.current) {
        campoSenha.current.value = "";
        campoSenha.current.focus();
      }
    }
  }

  return (
    <CascaDaEntrada nome={nome} frase={frase}>
      <Bloco titulo="Entrar">
        {/* `post` para a senha nunca ir para o endereço se o código da página não carregar. */}
        <form ref={formulario} method="post" className="entrada-formulario" onSubmit={enviar}>
          <Campo
            id="email"
            name="email"
            rotulo="E-mail"
            type="email"
            autoComplete="username"
            required
          />
          <CampoSenha
            ref={campoSenha}
            id="senha"
            name="senha"
            rotulo="Senha"
            autoComplete="current-password"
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
          <a className="entrada-recuperar" href="/recuperar-senha">
            Esqueci minha senha
          </a>
          {falha && (
            <span role="alert" className="erro">
              {falha}
            </span>
          )}
          <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
            Entrar
          </Botao>
        </form>
      </Bloco>
      {criarConta && (
        <p className="entrada-outra">
          Não tem conta? <a href="/criar-conta">Criar conta</a>
        </p>
      )}
    </CascaDaEntrada>
  );
}
