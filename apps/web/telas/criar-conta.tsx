"use client";

/** Criar conta. Não há quadro no Figma: só componentes do pacote, como a entrada. */
import { type Fuso, instante, opcoesDeFuso, fuso as regiaoValida } from "@app/base/tempo";
import { SENHA } from "@app/conta/dominio";
import { Bloco, Botao, Campo, CampoEscolha, Selecao, useHidratado } from "@app/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import "./entrada.css";
import { RodapeLegal } from "./rodape-legal.tsx";

export interface DadosDoCadastro {
  nome: string;
  email: string;
  senha: string;
  fuso: string;
  /** A versão de cada texto marcado. Nulo com a caixa desmarcada. */
  aceite: Record<string, number> | null;
}

export class CadastroRecusado extends Error {
  /** O campo a corrigir, quando é um só. */
  readonly campo: string | undefined;
  readonly emailEmUso: boolean;

  constructor(mensagem: string, campo?: string, emailEmUso = false) {
    super(mensagem);
    this.name = "CadastroRecusado";
    this.campo = campo;
    this.emailEmUso = emailEmUso;
  }
}

export function CriarConta({
  nome,
  frase,
  textos,
  criar,
}: {
  nome: string;
  /** Nulo enquanto a frase prometer o que não existe. */
  frase: string | null;
  /** A versão de agora de cada texto que a caixa aceita. */
  textos: Record<string, number>;
  /** Resolve quando a sessão existe. Recusa com `CadastroRecusado`. */
  criar(dados: DadosDoCadastro): Promise<void>;
}) {
  const hidratado = useHidratado();
  const formulario = useRef<HTMLFormElement>(null);
  const emAndamento = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<CadastroRecusado | null>(null);
  const [opcoes, setOpcoes] = useState<{ fuso: Fuso; nome: string }[]>([]);
  const [fuso, setFuso] = useState("");

  // Só no navegador: a lista e o palpite são os dele, não os do servidor.
  useEffect(() => {
    let doNavegador: Fuso;
    try {
      doNavegador = regiaoValida(new Intl.DateTimeFormat().resolvedOptions().timeZone);
    } catch {
      doNavegador = "America/Sao_Paulo" as Fuso;
    }
    const conhecidos = Intl.supportedValuesOf("timeZone") as Fuso[];
    const regioes = conhecidos.includes(doNavegador) ? conhecidos : [doNavegador, ...conhecidos];
    setOpcoes(opcoesDeFuso(regioes, instante(new Date().toISOString())));
    setFuso(doNavegador);
  }, []);

  // Depois de desenhar o erro, o foco vai para o campo dele.
  useEffect(() => {
    if (falha?.campo) {
      formulario.current?.querySelector<HTMLElement>(`[name="${falha.campo}"]`)?.focus();
    }
  }, [falha]);

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (emAndamento.current) return;
    const campos = new FormData(evento.currentTarget);
    const ler = (campo: string) => String(campos.get(campo) ?? "");
    emAndamento.current = true;
    setEnviando(true);
    setFalha(null);
    try {
      // Só volta a liberar quando falha: depois de criar, a página troca.
      await criar({
        nome: ler("nome"),
        email: ler("email"),
        senha: ler("senha"),
        fuso,
        aceite: campos.has("aceite") ? textos : null,
      });
    } catch (erro) {
      setFalha(
        erro instanceof CadastroRecusado
          ? erro
          : new CadastroRecusado("Não foi possível criar a conta. Tente de novo."),
      );
      emAndamento.current = false;
      setEnviando(false);
    }
  }

  const erroDe = (campo: string) => (falha?.campo === campo ? falha.message : undefined);

  return (
    <>
      <main className="entrada">
        <header className="entrada-marca">
          <h1>{nome}</h1>
          {frase && <p>{frase}</p>}
        </header>
        <Bloco titulo="Criar conta">
          {/* `post` para a senha nunca ir para o endereço se o código da página não carregar. */}
          <form
            ref={formulario}
            method="post"
            noValidate
            className="entrada-formulario"
            onSubmit={enviar}
          >
            <Campo
              id="nome"
              name="nome"
              rotulo="Nome"
              autoComplete="name"
              disabled={!hidratado}
              erro={erroDe("nome")}
            />
            <Campo
              id="email"
              name="email"
              rotulo="E-mail"
              type="email"
              autoComplete="username"
              disabled={!hidratado}
              erro={erroDe("email")}
            />
            <Campo
              id="senha"
              name="senha"
              rotulo="Senha"
              type="password"
              autoComplete="new-password"
              disabled={!hidratado}
              erro={erroDe("senha")}
              aria-describedby={erroDe("senha") ? undefined : "senha-regra"}
            />
            {/* Recusada a senha, o erro do campo já diz o que fazer. */}
            {!erroDe("senha") && (
              <p id="senha-regra" className="entrada-dica">
                Use {SENHA.minimo} caracteres ou mais.
              </p>
            )}
            <CampoEscolha
              id="fuso"
              name="fuso"
              rotulo="Fuso horário"
              value={fuso}
              disabled={!hidratado || !fuso}
              onChange={(evento) => setFuso(evento.currentTarget.value)}
              erro={erroDe("fuso")}
            >
              {opcoes.map((opcao) => (
                <option key={opcao.fuso} value={opcao.fuso}>
                  {opcao.nome}
                </option>
              ))}
            </CampoEscolha>
            <div className="entrada-aceite">
              <Selecao
                name="aceite"
                disabled={!hidratado}
                rotulo="Li e aceito os termos de uso e a política de privacidade."
                aria-invalid={erroDe("aceite") ? true : undefined}
                aria-describedby={erroDe("aceite") ? "aceite-erro" : undefined}
              />
              {erroDe("aceite") && (
                <p id="aceite-erro" role="alert" className="erro">
                  {erroDe("aceite")}
                </p>
              )}
              {/* Em outra aba: o que já foi digitado continua aqui. */}
              <p className="entrada-textos">
                <a href="/termos" target="_blank" rel="noopener">
                  Ler os termos (abre em outra aba)
                </a>
                <a href="/privacidade" target="_blank" rel="noopener">
                  Ler a política (abre em outra aba)
                </a>
              </p>
            </div>
            {falha && !falha.campo && (
              <p role="alert" className="erro entrada-falha">
                {falha.message}
                {falha.emailEmUso && <a href="/entrar">Entrar</a>}
              </p>
            )}
            <Botao
              type="submit"
              variante="horizonte"
              carregando={enviando}
              disabled={!hidratado || !fuso}
            >
              Criar conta
            </Botao>
          </form>
        </Bloco>
        <p className="entrada-outra">
          Já tem conta? <a href="/entrar">Entrar</a>
        </p>
      </main>
      <RodapeLegal emOutraAba />
    </>
  );
}
