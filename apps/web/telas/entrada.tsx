"use client";

/** A entrada mínima. Não há quadro no Figma: só componentes do pacote. */
import { Bloco, Botao, Campo } from "@app/ui";
import { type FormEvent, useRef, useState } from "react";
import "./entrada.css";
import { RodapeLegal } from "./rodape-legal.tsx";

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
  entrar(dados: { email: string; senha: string }): Promise<void>;
}) {
  const emAndamento = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (emAndamento.current) return;
    const campos = new FormData(evento.currentTarget);
    emAndamento.current = true;
    setEnviando(true);
    setFalha(null);
    try {
      // Só volta a liberar o botão quando falha: depois de entrar, a página troca.
      await entrar({ email: String(campos.get("email")), senha: String(campos.get("senha")) });
    } catch (erro) {
      setFalha(erro instanceof Error ? erro.message : "Não foi possível entrar.");
      emAndamento.current = false;
      setEnviando(false);
    }
  }

  return (
    <>
      <main className="entrada">
        <header className="entrada-marca">
          <h1>{nome}</h1>
          {frase && <p>{frase}</p>}
        </header>
        <Bloco titulo="Entrar">
          {/* `post` para a senha nunca ir para o endereço se o código da página não carregar. */}
          <form method="post" className="entrada-formulario" onSubmit={enviar}>
            <Campo
              id="email"
              name="email"
              rotulo="E-mail"
              type="email"
              autoComplete="username"
              required
            />
            <Campo
              id="senha"
              name="senha"
              rotulo="Senha"
              type="password"
              autoComplete="current-password"
              required
            />
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
            <Botao type="submit" variante="horizonte" carregando={enviando}>
              Entrar
            </Botao>
          </form>
        </Bloco>
        {criarConta && (
          <p className="entrada-outra">
            Não tem conta? <a href="/criar-conta">Criar conta</a>
          </p>
        )}
      </main>
      <RodapeLegal />
    </>
  );
}
