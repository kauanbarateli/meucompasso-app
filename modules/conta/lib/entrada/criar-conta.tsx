/** Criar conta em dois passos sem desmontar os campos já preenchidos. */
import { type Fuso, instante, opcoesDeFuso, fuso as regiaoValida } from "@app/base/tempo";
import {
  Botao,
  Campo,
  CampoEscolha,
  CampoSenha,
  Icone,
  Selecao,
  useAdotarCampo,
  useHidratado,
} from "@app/ui";
import { type FormEvent, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { SENHA } from "../../dominio.ts";
import fusos from "./fusos.json";
import { MolduraDaEntrada } from "./moldura.tsx";
import { Caminho, type LadoDaEntrada, PAINEL_DA_ENTRADA, voltarPara } from "./partes.tsx";
import { type Desafio, RecusaDaEntrada, type RespostaDoDesafio } from "./recusa.ts";
import { RodapeLegal } from "./rodape-legal.tsx";
import { SemEnvioDeEmail } from "./sem-envio.ts";

export interface DadosDoCadastro {
  nome: string;
  email: string;
  senha: string;
  fuso: string;
  /** A versão de cada texto marcado. */
  aceite: Record<string, number>;
  desafio?: RespostaDoDesafio;
}

/** As frases do serviço, ditas antes de ir até ele. */
const FALTA = {
  nome: "Escreva o seu nome, com até 100 caracteres.",
  email: "Escreva um e-mail válido.",
  aceite: "Marque que leu e aceita os termos e a política de privacidade.",
};
type CampoDoPrimeiroPasso = keyof typeof FALTA;
const NO_PRIMEIRO_PASSO = Object.keys(FALTA);

export function CriarConta({
  marca,
  rodape = <RodapeLegal emOutraAba />,
  irPara,
  antesDoFormulario,
  documentos,
  textos,
  criar,
  nota,
  apagarAoEnviar = false,
  cancelar,
}: LadoDaEntrada & {
  /** O que só um dos lados precisa antes do formulário, como o script do site. */
  antesDoFormulario?: ReactNode;
  /** Como ler os termos e a política sem perder o digitado: o site abre aba, o app usa a ponte. */
  documentos: ReactNode;
  /** A versão de agora de cada texto que a caixa aceita. */
  textos: Record<string, number>;
  /**
   * Resolve quando a sessão existe, ou com `"desistiu"` se a pessoa cancelou no caminho. Recusa
   * com `RecusaDaEntrada`.
   */
  // biome-ignore lint/suspicious/noConfusingVoidType: quem não tem como desistir responde sem nada.
  criar(dados: DadosDoCadastro): Promise<void | "desistiu">;
  /** O que só o app diz sobre guardar o acesso. */
  nota?: ReactNode;
  /** No app a senha sai da tela assim que é enviada. */
  apagarAoEnviar?: boolean;
  /** Desiste do pedido a caminho, quando há como. */
  cancelar?: () => void;
}) {
  const hidratado = useHidratado();
  const semEnvio = useContext(SemEnvioDeEmail);
  const formulario = useRef<HTMLFormElement>(null);
  const campoFuso = useRef<HTMLSelectElement>(null);
  const campoAceite = useRef<HTMLInputElement>(null);
  const emAndamento = useRef(false);
  const [passo, ir] = useState<1 | 2>(1);
  const [aceito, aceitar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<RecusaDaEntrada | null>(null);
  const [faltas, apontar] = useState<Partial<Record<CampoDoPrimeiroPasso | "confirmacao", string>>>(
    {},
  );
  const [desafio, setDesafio] = useState<Desafio>();
  const [opcoes, setOpcoes] = useState<{ fuso: string; nome: string }[]>(() =>
    fusos.map((fuso) => ({ fuso, nome: fuso.replaceAll("_", " ") })),
  );
  const [fuso, setFuso] = useState("");
  useAdotarCampo(campoAceite, () => {
    const campo = campoAceite.current;
    if (campo && !campo.hasAttribute("data-marcado-pela-pessoa")) campo.checked = false;
    aceitar(Boolean(campo?.checked));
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
    const nome =
      falha?.campo ??
      (falha?.desafio ? "resposta-desafio" : undefined) ??
      Object.entries(faltas).find(([, frase]) => frase)?.[0];
    if (nome) formulario.current?.querySelector<HTMLElement>(`[name="${nome}"]`)?.focus();
  }, [falha, faltas]);

  const campoDe = (nome: string) =>
    formulario.current?.querySelector<HTMLInputElement>(`[name="${nome}"]`);
  function apagarSenhas() {
    for (const nome of ["senha", "confirmacao"]) {
      const campo = campoDe(nome);
      if (campo) campo.value = "";
    }
  }

  /** O campo que vai sumir solta o foco, para o título do passo novo recebê-lo. */
  function mudarDePasso(novo: 1 | 2) {
    // Voltando, a senha não fica na página, e o pedido a caminho deixa de valer.
    if (novo === 1) {
      if (emAndamento.current) cancelar?.();
      apagarSenhas();
    }
    (document.activeElement as HTMLElement | null)?.blur();
    ir(novo);
  }

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (emAndamento.current) return;
    const campos = new FormData(evento.currentTarget);
    const ler = (campo: string) => String(campos.get(campo) ?? "");
    setFalha(null);
    const primeiro = {
      ...(!ler("nome").trim() && { nome: FALTA.nome }),
      ...(!/^[^@\s]+@[^@\s]+$/.test(ler("email").trim()) && { email: FALTA.email }),
      ...(!campos.has("aceite") && { aceite: FALTA.aceite }),
    };
    if (Object.keys(primeiro).length) {
      apontar(primeiro);
      mudarDePasso(1);
      return;
    }
    if (passo === 1) {
      apontar({});
      mudarDePasso(2);
      return;
    }
    if (ler("senha") !== ler("confirmacao")) {
      apontar({ confirmacao: "As senhas não são iguais." });
      return;
    }
    apontar({});
    emAndamento.current = true;
    setEnviando(true);
    const dados: DadosDoCadastro = {
      nome: ler("nome"),
      email: ler("email"),
      senha: ler("senha"),
      fuso,
      aceite: textos,
      ...(desafio && { desafio: { token: desafio.token, resposta: ler("resposta-desafio") } }),
    };
    if (apagarAoEnviar) apagarSenhas();
    const liberar = () => {
      emAndamento.current = false;
      setEnviando(false);
    };
    try {
      // Só volta a liberar quando não criou: depois de criar, a página troca.
      if ((await criar(dados)) === "desistiu") {
        apagarSenhas();
        liberar();
      }
    } catch (erro) {
      const recusa =
        erro instanceof RecusaDaEntrada
          ? erro
          : new RecusaDaEntrada("Não foi possível criar a conta. Tente de novo.");
      if (recusa.desafio) setDesafio(recusa.desafio);
      // Texto novo pede leitura e marca de novo.
      if (recusa.campo === "aceite" && campoAceite.current) {
        campoAceite.current.checked = false;
        aceitar(false);
      }
      setFalha(recusa);
      liberar();
      if (NO_PRIMEIRO_PASSO.includes(recusa.campo ?? "") || recusa.codigo === "email_em_uso") {
        mudarDePasso(1);
      }
    }
  }

  const erroDe = (campo: string) =>
    faltas[campo as CampoDoPrimeiroPasso] ?? (falha?.campo === campo ? falha.message : undefined);
  const erroNoEmail = passo === 1 && Boolean(erroDe("email"));
  const falhaGeral = falha && !falha.campo && (
    <p role="alert" className="erro entrada-falha">
      {falha.message}
      {falha.codigo === "email_em_uso" && (
        <Caminho para="entrar" irPara={irPara && (() => irPara("entrar", campoDe("email")?.value))}>
          Entrar
        </Caminho>
      )}
    </p>
  );

  const jaTenhoConta = (
    <Caminho para="entrar" irPara={irPara}>
      Já tenho conta <Icone nome="seta" tamanho={16} />
    </Caminho>
  );

  return (
    <MolduraDaEntrada
      marca={marca}
      painel={PAINEL_DA_ENTRADA}
      topo={{
        voltar: passo === 1 ? voltarPara("entrar", irPara) : () => mudarDePasso(1),
        rotulo: "Sua conta",
        acao: irPara && jaTenhoConta,
      }}
      chave={String(passo)}
      titulo={
        passo === 2 ? "Defina sua senha" : erroNoEmail ? "Confira o e-mail" : "Crie sua conta"
      }
      explicacao={
        passo === 2
          ? "Você vai usar esta senha para entrar na sua conta. O Cofre tem uma senha diferente."
          : erroNoEmail
            ? "Corrija o campo abaixo para continuar."
            : `Use um e-mail ao qual você tenha acesso.${semEnvio ? "" : " Vamos enviar um link de confirmação."}`
      }
      rodape={rodape}
    >
      {/* A restauração do navegador não é aceite: só um gesto nesta página conta. */}
      {antesDoFormulario}
      {/* `post` para a senha nunca ir para o endereço se o código da página não carregar. */}
      <form
        ref={formulario}
        method="post"
        noValidate
        className="entrada-formulario"
        onSubmit={enviar}
        onKeyDown={(evento) => {
          // Desligado, o botão engole o envio do Enter: pede o envio aqui, e a tela diz o que falta.
          if (evento.key !== "Enter" || evento.nativeEvent.isComposing || passo !== 1 || aceito) {
            return;
          }
          if (!(evento.target instanceof HTMLInputElement)) return;
          evento.preventDefault();
          evento.currentTarget.requestSubmit();
        }}
      >
        <div className="entrada-passo" hidden={passo !== 1}>
          <Campo
            id="nome"
            name="nome"
            rotulo="Nome"
            icone="perfil"
            autoComplete="name"
            erro={erroDe("nome")}
          />
          <Campo
            id="email"
            name="email"
            rotulo="E-mail"
            icone="mail"
            type="email"
            autoComplete="username"
            erro={erroDe("email")}
          />
          <div className="entrada-aceite">
            <Selecao
              ref={campoAceite}
              name="aceite"
              autoComplete="off"
              rotulo="Li e aceito os termos de uso e a política de privacidade."
              onChange={(evento) => aceitar(evento.currentTarget.checked)}
              aria-invalid={erroDe("aceite") ? true : undefined}
              aria-describedby={erroDe("aceite") ? "aceite-erro" : undefined}
            />
            {erroDe("aceite") && (
              <p id="aceite-erro" role="alert" className="erro">
                {erroDe("aceite")}
              </p>
            )}
            <p className="entrada-textos">{documentos}</p>
          </div>
        </div>
        <div className="entrada-passo" hidden={passo !== 2}>
          <CampoSenha
            id="senha"
            name="senha"
            rotulo="Senha"
            icone="permissao"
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
          <CampoSenha
            id="confirmacao"
            name="confirmacao"
            rotulo="Confirme a senha"
            icone="permissao"
            autoComplete="new-password"
            erro={erroDe("confirmacao")}
          />
          {/* O fuso vem do aparelho; a escolha só aparece se o serviço não o aceitar. */}
          {falha?.campo === "fuso" && (
            <CampoEscolha
              ref={campoFuso}
              id="fuso"
              name="fuso"
              rotulo="Fuso horário"
              value={fuso}
              onChange={(evento) => setFuso(evento.currentTarget.value)}
              erro={erroDe("fuso")}
            >
              {opcoes.map((opcao) => (
                <option key={opcao.fuso} value={opcao.fuso}>
                  {opcao.nome}
                </option>
              ))}
            </CampoEscolha>
          )}
          <p className="moldura-aviso">
            <Icone nome="protecao" tamanho={16} />
            <span>
              Prefira uma frase longa e exclusiva. Você pode colar a senha de um gerenciador.
            </span>
          </p>
        </div>
        {desafio && passo === 2 && (
          <Campo
            id="resposta-desafio"
            name="resposta-desafio"
            rotulo={desafio.pergunta}
            autoComplete="off"
            required
          />
        )}
        {falhaGeral}
        {passo === 1 ? (
          <Botao
            key="continuar"
            type="submit"
            variante="horizonte"
            disabled={!hidratado}
            aria-disabled={hidratado && !aceito ? true : undefined}
          >
            {aceito ? "Continuar" : "Aceite os termos para continuar"}
          </Botao>
        ) : (
          <div className="moldura-acoes">
            <Botao
              key="criar"
              type="submit"
              variante="horizonte"
              carregando={enviando}
              disabled={!hidratado || !fuso}
            >
              Criar conta e continuar
            </Botao>
            {enviando && cancelar ? (
              <Botao
                key="cancelar"
                type="button"
                variante="texto"
                onClick={() => {
                  campoDe("senha")?.focus();
                  cancelar();
                }}
              >
                Cancelar
              </Botao>
            ) : (
              <Botao key="revisar" type="button" variante="texto" onClick={() => mudarDePasso(1)}>
                Revisar meu e-mail
              </Botao>
            )}
          </div>
        )}
      </form>
      {!irPara && <div className="moldura-acao">{jaTenhoConta}</div>}
      {passo === 1 && (
        <p className="moldura-aviso">
          <Icone nome="mail" tamanho={16} />
          <span>Você conecta o Google e o ClickUp depois, se quiser.</span>
        </p>
      )}
      {nota && <p className="moldura-nota">{nota}</p>}
    </MolduraDaEntrada>
  );
}
