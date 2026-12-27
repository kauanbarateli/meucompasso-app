"use client";

/** Criar conta. Não há quadro no Figma: só componentes do pacote, como a entrada. */
import { type Fuso, instante, opcoesDeFuso, fuso as regiaoValida } from "@app/base/tempo";
import { SENHA } from "@app/conta/dominio";
import {
  Bloco,
  Botao,
  Campo,
  CampoEscolha,
  CampoSenha,
  Selecao,
  useAdotarCampo,
  useHidratado,
} from "@app/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import "./entrada.css";
import { CascaDaEntrada } from "./entrada.tsx";
import fusos from "./fusos.json";

const marcaAceite = { "data-protecao-aceite": "" };
const ACEITE = `document.addEventListener("click",function(e){var c=e.target;if(e.isTrusted&&c instanceof HTMLInputElement&&c.name==="aceite")c.setAttribute("data-marcado-pela-pessoa","")},true);window.addEventListener("pagehide",function(){var c=document.querySelector('input[name="aceite"]');if(c)c.removeAttribute("data-marcado-pela-pessoa")});window.addEventListener("pageshow",function(){var c=document.querySelector('input[name="aceite"]');if(c&&!c.hasAttribute("data-marcado-pela-pessoa"))c.checked=false});`;

export interface DadosDoCadastro {
  nome: string;
  email: string;
  senha: string;
  fuso: string;
  /** A versão de cada texto marcado. Nulo com a caixa desmarcada. */
  aceite: Record<string, number> | null;
  desafio?: { token: string; resposta: string };
}

export class CadastroRecusado extends Error {
  /** O campo a corrigir, quando é um só. */
  readonly campo: string | undefined;
  readonly emailEmUso: boolean;
  readonly desafio: { token: string; pergunta: string } | undefined;

  constructor(
    mensagem: string,
    campo?: string,
    emailEmUso = false,
    desafio?: { token: string; pergunta: string },
  ) {
    super(mensagem);
    this.name = "CadastroRecusado";
    this.campo = campo;
    this.emailEmUso = emailEmUso;
    this.desafio = desafio;
  }
}

export function CriarConta({
  numero,
  nome,
  frase,
  textos,
  criar,
}: {
  numero?: string | undefined;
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
  const campoFuso = useRef<HTMLSelectElement>(null);
  const campoAceite = useRef<HTMLInputElement>(null);
  const emAndamento = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<CadastroRecusado | null>(null);
  const [desafio, setDesafio] = useState<{ token: string; pergunta: string }>();
  const [opcoes, setOpcoes] = useState<{ fuso: string; nome: string }[]>(() =>
    fusos.map((fuso) => ({ fuso, nome: fuso.replaceAll("_", " ") })),
  );
  const [fuso, setFuso] = useState("");
  useAdotarCampo(campoFuso, setFuso);
  useAdotarCampo(campoAceite, () => {
    const campo = campoAceite.current;
    if (campo && !campo.hasAttribute("data-marcado-pela-pessoa")) campo.checked = false;
  });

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
    setFuso((escolhido) => escolhido || doNavegador);
  }, []);

  // Depois de desenhar o erro, o foco vai para o campo dele.
  useEffect(() => {
    if (falha?.campo) {
      formulario.current?.querySelector<HTMLElement>(`[name="${falha.campo}"]`)?.focus();
    } else if (falha?.desafio) {
      formulario.current?.querySelector<HTMLElement>('[name="resposta-desafio"]')?.focus();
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
        ...(desafio && { desafio: { token: desafio.token, resposta: ler("resposta-desafio") } }),
      });
    } catch (erro) {
      if (erro instanceof CadastroRecusado && erro.desafio) setDesafio(erro.desafio);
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
    <CascaDaEntrada nome={nome} frase={frase} rodapeEmOutraAba>
      <Bloco titulo="Criar conta">
        {/* `post` para a senha nunca ir para o endereço se o código da página não carregar. */}
        {/* A restauração do navegador não é aceite: só um gesto nesta página conta. */}
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: texto fixo deste arquivo. */}
        <script nonce={numero} {...marcaAceite} dangerouslySetInnerHTML={{ __html: ACEITE }} />
        <form
          ref={formulario}
          method="post"
          noValidate
          className="entrada-formulario"
          onSubmit={enviar}
        >
          <Campo id="nome" name="nome" rotulo="Nome" autoComplete="name" erro={erroDe("nome")} />
          <Campo
            id="email"
            name="email"
            rotulo="E-mail"
            type="email"
            autoComplete="username"
            erro={erroDe("email")}
          />
          <CampoSenha
            id="senha"
            name="senha"
            rotulo="Senha"
            autoComplete="new-password"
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
            ref={campoFuso}
            id="fuso"
            name="fuso"
            rotulo="Fuso horário"
            value={fuso}
            onChange={(evento) => setFuso(evento.currentTarget.value)}
            erro={erroDe("fuso")}
          >
            {!fuso && <option value="">Escolha o fuso horário</option>}
            {opcoes.map((opcao) => (
              <option key={opcao.fuso} value={opcao.fuso}>
                {opcao.nome}
              </option>
            ))}
          </CampoEscolha>
          <div className="entrada-aceite">
            <Selecao
              ref={campoAceite}
              name="aceite"
              autoComplete="off"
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
          {desafio && (
            <Campo
              id="resposta-desafio"
              name="resposta-desafio"
              rotulo={desafio.pergunta}
              autoComplete="off"
              required
            />
          )}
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
    </CascaDaEntrada>
  );
}
