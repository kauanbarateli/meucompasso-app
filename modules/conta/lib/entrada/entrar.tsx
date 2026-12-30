/** A entrada do site e a do aplicativo, inclusive com acesso pausado. */
import { Botao, Campo, CampoSenha, Selecao, useHidratado } from "@app/ui";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { MolduraDaEntrada } from "./moldura.tsx";
import { Caminho, type LadoDaEntrada, PAINEL_DA_ENTRADA } from "./partes.tsx";
import { type Desafio, RecusaDaEntrada, type RespostaDoDesafio } from "./recusa.ts";
import { RodapeLegal } from "./rodape-legal.tsx";

export interface DadosDaEntrada {
  email: string;
  senha: string;
  /** Só depois de uma recusa `aceite`: a versão de cada texto marcado. */
  aceite?: Record<string, number>;
  desafio?: RespostaDoDesafio;
}

/**
 * Os campos de entrar, sem a moldura: a tela de entrar e a cobertura da sessão encerrada no app
 * usam os mesmos.
 */
export function FormularioDaEntrada({
  entrar,
  apagarAoEnviar = false,
  documentos,
  esqueci,
  prefixo = "",
  cancelar,
  emailInicial,
}: {
  /**
   * Resolve quando a sessão existe, ou com `"desistiu"` se o formulário deve voltar a valer.
   * Recusa com `RecusaDaEntrada`.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: quem não tem como desistir responde sem nada.
  entrar(dados: DadosDaEntrada): Promise<void | "desistiu">;
  /** No app a senha sai da tela assim que é enviada. */
  apagarAoEnviar?: boolean | undefined;
  /** Onde ler os textos quando eles mudaram e é preciso aceitar de novo. */
  documentos?: ReactNode;
  /** O caminho para quem não lembra a senha. */
  esqueci?: ReactNode;
  /** Para os campos não repetirem o identificador de um que já exista na página. */
  prefixo?: string;
  /** Desiste do pedido a caminho. Sem isto, não há o que oferecer enquanto envia. */
  cancelar?: (() => void) | undefined;
  /** Quem chega de outra tela com a conta dita não a digita de novo. */
  emailInicial?: string | undefined;
}) {
  const hidratado = useHidratado();
  const campoSenha = useRef<HTMLInputElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const emAndamento = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const [desafio, setDesafio] = useState<Desafio>();
  const [textos, setTextos] = useState<Record<string, number>>();
  useEffect(() => {
    if (desafio)
      formulario.current?.querySelector<HTMLElement>('[name="resposta-desafio"]')?.focus();
  }, [desafio]);
  useEffect(() => {
    if (textos) formulario.current?.querySelector<HTMLElement>('[name="aceite"]')?.focus();
  }, [textos]);

  const liberar = () => {
    emAndamento.current = false;
    setEnviando(false);
  };

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (emAndamento.current) return;
    const campos = new FormData(evento.currentTarget);
    emAndamento.current = true;
    setEnviando(true);
    setFalha(null);
    const dados: DadosDaEntrada = {
      email: String(campos.get("email")),
      senha: String(campos.get("senha")),
      ...(textos && campos.has("aceite") && { aceite: textos }),
      ...(desafio && {
        desafio: { token: desafio.token, resposta: String(campos.get("resposta-desafio") ?? "") },
      }),
    };
    if (apagarAoEnviar && campoSenha.current) campoSenha.current.value = "";
    try {
      // Só volta a liberar o botão quando não entrou: depois de entrar, a página troca.
      if ((await entrar(dados)) === "desistiu") {
        if (campoSenha.current) campoSenha.current.value = "";
        liberar();
      }
    } catch (erro) {
      setFalha(erro instanceof Error ? erro.message : "Não foi possível entrar.");
      liberar();
      if (erro instanceof RecusaDaEntrada && erro.desafio) {
        setDesafio(erro.desafio);
      } else if (erro instanceof RecusaDaEntrada && erro.textos) {
        setTextos(erro.textos);
      } else if (campoSenha.current) {
        campoSenha.current.value = "";
        campoSenha.current.focus();
      }
    }
  }

  // `post` para a senha nunca ir para o endereço se o código da página não carregar.
  return (
    <form ref={formulario} method="post" className="entrada-formulario" onSubmit={enviar}>
      <Campo
        id={`${prefixo}email`}
        name="email"
        rotulo="E-mail"
        icone="mail"
        type="email"
        autoComplete="username"
        defaultValue={emailInicial}
        required
      />
      <CampoSenha
        ref={campoSenha}
        id={`${prefixo}senha`}
        name="senha"
        rotulo="Senha"
        icone="permissao"
        autoComplete="current-password"
        required
      />
      {desafio && (
        <Campo
          id={`${prefixo}resposta-desafio`}
          name="resposta-desafio"
          rotulo={desafio.pergunta}
          autoComplete="off"
          required
        />
      )}
      {textos && (
        <div className="entrada-aceite">
          <Selecao
            name="aceite"
            autoComplete="off"
            rotulo="Li e aceito os termos de uso e a política de privacidade."
          />
          <p className="entrada-textos">{documentos}</p>
        </div>
      )}
      {falha && (
        <span role="alert" className="erro">
          {falha}
        </span>
      )}
      <Botao type="submit" variante="horizonte" carregando={enviando} disabled={!hidratado}>
        Entrar
      </Botao>
      {enviando && cancelar && (
        <Botao
          type="button"
          variante="texto"
          onClick={() => {
            // O botão some com o cancelamento: o foco vai para o que se digita de novo.
            campoSenha.current?.focus();
            cancelar();
          }}
        >
          Cancelar
        </Botao>
      )}
      {esqueci}
    </form>
  );
}

export function Entrada({
  marca,
  rodape = <RodapeLegal />,
  irPara,
  entrar,
  criarConta = false,
  titulo = irPara ? "Que bom ter você aqui" : "Entrar",
  explicacao = "Entre com o e-mail e a senha usados no cadastro.",
  aviso,
  voltar,
  nota,
  alternativa,
  documentos,
  apagarAoEnviar = false,
  cancelar,
  emailInicial,
}: LadoDaEntrada & {
  /** Só com o cadastro aberto. */
  criarConta?: boolean;
  /**
   * Resolve quando a sessão existe, ou com `"desistiu"` se a pessoa cancelou no caminho. Recusa
   * com `RecusaDaEntrada`.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: quem não tem como desistir responde sem nada.
  entrar(dados: DadosDaEntrada): Promise<void | "desistiu">;
  /** O acesso pausado tem o próprio título. */
  titulo?: string | undefined;
  explicacao?: string | undefined;
  /** Por que a tentativa anterior não deu. */
  aviso?: string | undefined;
  /** Para onde o "Voltar" leva. Sem isto, não há de onde voltar. */
  voltar?: string | undefined;
  /** O que só o app diz sobre guardar o acesso. */
  nota?: ReactNode;
  /** No app, entrar pelo navegador. */
  alternativa?: ReactNode;
  /** Onde ler os textos quando eles mudaram e é preciso aceitar de novo. */
  documentos?: ReactNode;
  /** No app a senha sai da tela assim que é enviada. */
  apagarAoEnviar?: boolean;
  cancelar?: (() => void) | undefined;
  emailInicial?: string | undefined;
}) {
  return (
    <MolduraDaEntrada
      marca={marca}
      painel={PAINEL_DA_ENTRADA}
      topo={{ voltar, rotulo: "Entrar" }}
      titulo={titulo}
      explicacao={explicacao}
      chave={titulo}
      rodape={rodape}
    >
      {aviso && (
        <p role="alert" className="erro">
          {aviso}
        </p>
      )}
      <FormularioDaEntrada
        entrar={entrar}
        apagarAoEnviar={apagarAoEnviar}
        documentos={documentos}
        cancelar={cancelar}
        emailInicial={emailInicial}
        esqueci={
          <Caminho para="esqueci" irPara={irPara} className="entrada-recuperar">
            Esqueci minha senha
          </Caminho>
        }
      />
      {criarConta && (
        <p className="entrada-outra">
          <Caminho para="criar" irPara={irPara}>
            Criar uma conta
          </Caminho>
        </p>
      )}
      {alternativa && <div className="entrada-outra">{alternativa}</div>}
      {nota && <p className="moldura-nota">{nota}</p>}
    </MolduraDaEntrada>
  );
}
