/**
 * A entrada do app: com a senha, na própria janela, e pelo navegador como alternativa. Os estados
 * que não são formulário usam a mesma moldura.
 */
import { lerProduto } from "@app/base/produto";
import type { acessoDoMac, DocumentoDoApp, RecusaDaEntrada as Recusa } from "@app/cliente/mac";
import {
  CriarConta,
  type DadosDaEntrada,
  type DadosDoCadastro,
  type DestinoDaEntrada,
  Entrada as EntrarComSenha,
  MolduraDaEntrada,
  PAINEL_DA_ENTRADA,
  RecuperarSenha,
  RecusaDaEntrada,
  SemEnvioDeEmail,
} from "@app/conta/interface";
import { avisoSemServico, Botao, COMO_LIGAR, Icone, servicoDesteMac } from "@app/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Assinatura } from "../../web/telas/assinatura.tsx";
import "./entrada.css";

type PortaDoAcesso = ReturnType<typeof acessoDoMac>;
type Acesso = Awaited<ReturnType<PortaDoAcesso["situacao"]>>;

export const noPainel = ({ situacao }: Acesso) =>
  situacao === "conectado" || situacao === "automatico";

const AVISOS: Record<Exclude<NonNullable<Acesso["aviso"]>, "sem_internet">, string> = {
  recusada: "Você não autorizou o acesso. Nada mudou.",
  vencida: "O pedido de entrada venceu.",
  falhou: "Não foi possível entrar. Tente de novo.",
};

/** Com o serviço neste Mac, a falha de rede é o serviço parado. */
export const avisoDe = (nome: NonNullable<Acesso["aviso"]>) =>
  nome === "sem_internet"
    ? avisoSemServico("Sem internet. Confira a conexão e tente de novo.")
    : AVISOS[nome];

export function BotaoDoNavegador({ onClick }: { onClick: () => void }) {
  return (
    <Botao type="button" variante="contorno" className="entrada-navegador" onClick={onClick}>
      Entrar pelo navegador
      <Icone nome="abrir" tamanho={16} />
    </Botao>
  );
}

const versoes = (textos: NonNullable<Recusa["textos"]>) =>
  Object.fromEntries(textos.map(({ documento, versao }) => [documento, versao]));

/** A recusa da ponte como as telas do módulo a leem. */
export const recusar = ({ codigo, mensagem, campo, desafio, textos }: Recusa) =>
  new RecusaDaEntrada(codigo === "sem_internet" ? avisoSemServico(mensagem) : mensagem, {
    codigo,
    // Texto novo é marcado de novo na caixa do aceite.
    campo: codigo === "aceite" ? "aceite" : campo,
    desafio,
    textos: textos && versoes(textos),
  });

/** No app os textos abrem pela ponte: um link comum não sai da janela. */
export function TextosParaLer({ abrir }: { abrir: (nome: DocumentoDoApp) => void }) {
  return (
    <>
      <Botao variante="texto" type="button" onClick={() => abrir("termos")}>
        Termos de uso
      </Botao>
      <Botao variante="texto" type="button" onClick={() => abrir("privacidade")}>
        Política de privacidade
      </Botao>
    </>
  );
}

function marca() {
  const { nome, marca } = lerProduto();
  return <Assinatura nome={nome} endereco={marca.assinatura} />;
}

/** Um estado da entrada que não pede nada digitado. */
function Estado({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao: ReactNode;
  children?: ReactNode;
}) {
  return (
    <MolduraDaEntrada
      marca={marca()}
      painel={PAINEL_DA_ENTRADA}
      titulo={titulo}
      explicacao={descricao}
      chave={titulo}
    >
      {children && <div className="moldura-acoes">{children}</div>}
    </MolduraDaEntrada>
  );
}

type Opcoes = Exclude<Awaited<ReturnType<PortaDoAcesso["opcoesDaEntrada"]>>, { recusa: Recusa }>;

/** Se dá para criar conta e o que se aceita. Sem resposta, `falha` diz por quê. */
function useOpcoes(porta: PortaDoAcesso, ligado: boolean) {
  const [opcoes, guardar] = useState<Opcoes | { falha: string }>();
  const ler = useCallback(() => {
    guardar(undefined);
    porta.opcoesDaEntrada().then(
      (lido) => guardar(lido.recusa ? { falha: recusar(lido.recusa).message } : lido),
      (erro: Error) => guardar({ falha: erro.message }),
    );
  }, [porta]);
  useEffect(() => {
    if (ligado) ler();
  }, [ligado, ler]);
  return { opcoes, guardar, ler };
}

export function Entrada({
  acesso: atual,
  aoMudar,
  porta,
}: {
  acesso: Acesso;
  aoMudar: (novo: Acesso) => void;
  porta: PortaDoAcesso;
}) {
  const esperando = atual.situacao === "entrando";
  const pausado = atual.situacao === "pausado";
  const trancado = atual.situacao === "trancado";
  const [tela, mostrar] = useState<DestinoDaEntrada>("entrar");
  const [email, lembrar] = useState("");
  // Com o acesso trancado, quem prefere a senha sai da tela do Chaveiro.
  const [porSenha, preferirSenha] = useState(false);
  const enviando = useRef(false);
  const { opcoes, guardar, ler } = useOpcoes(
    porta,
    pausado || atual.situacao === "entrada" || (trancado && porSenha),
  );
  const cancelarEnvio = () => void porta.cancelar().catch(() => {});
  /** Sair da tela com a senha a caminho cancela o pedido. */
  function irPara(destino: DestinoDaEntrada, conta = "") {
    if (enviando.current) cancelarEnvio();
    lembrar(conta);
    mostrar(destino);
  }
  // A volta do navegador acontece fora da página: ela pergunta até saber.
  useEffect(() => {
    if (!esperando) return;
    const relogio = setInterval(() => {
      void porta.situacao().then(
        (lido) => (noPainel(lido) ? location.reload() : aoMudar(lido)),
        () => {},
      );
    }, 1_000);
    return () => clearInterval(relogio);
  }, [esperando, aoMudar, porta]);

  function pedir(pedido: () => Promise<Acesso>) {
    return () => {
      void pedido().then(aoMudar, () => {});
    };
  }

  /** Entrar e criar conta com a senha respondem do mesmo jeito. */
  async function comSenha(pedido: ReturnType<PortaDoAcesso["entrarComSenha"]>) {
    enviando.current = true;
    const resposta = await pedido.finally(() => {
      enviando.current = false;
    });
    if (resposta.recusa) {
      const { textos } = resposta.recusa;
      // Os textos mudaram: a caixa do cadastro passa a valer a versão nova.
      if (textos) {
        guardar((antes) => (antes && "textos" in antes ? { ...antes, textos } : antes));
      }
      throw recusar(resposta.recusa);
    }
    // A janela ficou, por ser a mesma conta: como na volta do navegador. Com conta nova, o app
    // troca a janela e a resposta nem chega aqui.
    if (noPainel(resposta.acesso)) return void location.reload();
    // Sem recusa e sem entrada, a pessoa cancelou.
    if (resposta.acesso.aviso) aoMudar(resposta.acesso);
    return "desistiu" as const;
  }

  if (atual.situacao === "indisponivel") {
    return (
      <Estado
        titulo="Entrada ainda não disponível"
        descricao="O endereço do serviço ainda não foi publicado. A entrada vem numa próxima versão do app."
      />
    );
  }
  if (esperando) {
    return (
      <Estado
        titulo="Continue no navegador"
        descricao={
          <span role="status">
            {servicoDesteMac()
              ? `Termine a entrada na janela que abriu. Se a página não carregar, o serviço deste Mac está parado. ${COMO_LIGAR}`
              : "Termine a entrada na janela que abriu. Se você a fechou, tente de novo."}
          </span>
        }
      >
        <Botao variante="horizonte" onClick={pedir(porta.entrar)}>
          Tentar de novo
        </Botao>
        <Botao variante="texto" onClick={pedir(porta.cancelar)}>
          Cancelar
        </Botao>
      </Estado>
    );
  }
  // O diálogo do Chaveiro só aparece depois deste botão.
  if (trancado && !porSenha) {
    const explicacao =
      "O macOS não entregou o acesso deste Mac. Ao continuar, ele pode pedir a senha do Mac. Se preferir, entre com a senha da sua conta. Nada foi apagado.";
    return (
      <Estado
        titulo="O acesso guardado não abriu"
        descricao={atual.aviso ? `${avisoDe(atual.aviso)} ${explicacao}` : explicacao}
      >
        <Botao
          variante="horizonte"
          onClick={() => {
            void porta.entrar().then(
              (lido) => (noPainel(lido) ? location.reload() : aoMudar(lido)),
              () => {},
            );
          }}
        >
          Continuar
        </Botao>
        <Botao variante="texto" onClick={() => preferirSenha(true)}>
          Entrar com a senha
        </Botao>
      </Estado>
    );
  }

  const abrir = (nome: DocumentoDoApp) => void porta.abrirDocumento(nome).catch(() => {});
  const documento = (nome: DocumentoDoApp, texto: string) => (
    <Botao variante="texto" type="button" onClick={() => abrir(nome)}>
      {texto}
    </Botao>
  );
  const documentos = <TextosParaLer abrir={abrir} />;
  const lado = {
    marca: marca(),
    irPara,
    // No app os textos abrem pela ponte: um link comum não sai da janela.
    rodape: (
      <footer className="entrada-rodape">
        <nav aria-label="Informações">
          {documento("privacidade", "Privacidade")}
          {documento("termos", "Termos")}
        </nav>
      </footer>
    ),
  };
  const pronto = opcoes && "textos" in opcoes ? opcoes : undefined;

  const semEnvio = Boolean(pronto?.semEnvio);
  if (tela === "esqueci") {
    return (
      <SemEnvioDeEmail value={semEnvio}>
        <RecuperarSenha
          {...lado}
          politica={documento("privacidade", "política de privacidade")}
          pedirLink={async (pedido) => {
            const resposta = await porta.recuperarSenha(pedido);
            if (resposta.recusa) throw recusar(resposta.recusa);
          }}
        />
      </SemEnvioDeEmail>
    );
  }
  // Quem já tem acesso neste Mac volta a ele, e não a uma conta nova.
  if (tela === "criar" && !pausado) {
    if (!pronto?.cadastroAberto) {
      const falha = opcoes && "falha" in opcoes ? opcoes.falha : undefined;
      return (
        <Estado
          titulo="Crie sua conta"
          descricao={
            <span role="status">
              {falha ?? (pronto ? "A criação de contas está fechada agora." : "Carregando…")}
            </span>
          }
        >
          {falha && (
            <Botao variante="horizonte" onClick={ler}>
              Tentar de novo
            </Botao>
          )}
          <Botao variante="texto" onClick={() => irPara("entrar")}>
            Voltar para entrar
          </Botao>
        </Estado>
      );
    }
    return (
      <SemEnvioDeEmail value={semEnvio}>
        <CriarConta
          {...lado}
          rodape={null}
          textos={versoes(pronto.textos)}
          documentos={documentos}
          criar={(dados: DadosDoCadastro) => comSenha(porta.criarConta(dados))}
          apagarAoEnviar
          cancelar={cancelarEnvio}
        />
      </SemEnvioDeEmail>
    );
  }
  const aviso = atual.aviso && avisoDe(atual.aviso);
  return (
    <>
      {!trancado && <BotaoDoNavegador onClick={pedir(porta.entrar)} />}
      <EntrarComSenha
        {...lado}
        titulo="Entrar"
        {...(pausado && {
          titulo: "Pausado até entrar de novo",
          explicacao: "O acesso deste Mac venceu ou foi encerrado. Nada foi apagado.",
        })}
        {...(trancado && {
          titulo: "Entrar com a senha",
          explicacao: "O acesso guardado neste Mac não abriu. Nada foi apagado.",
        })}
        aviso={aviso}
        emailInicial={email}
        cancelar={cancelarEnvio}
        entrar={(dados: DadosDaEntrada) => comSenha(porta.entrarComSenha(dados))}
        criarConta={!pausado && !trancado && pronto?.cadastroAberto !== false}
        documentos={documentos}
        alternativa={
          // Trancado, o navegador também passa pelo Chaveiro: esse caminho é o da tela anterior.
          trancado && (
            <Botao variante="texto" onClick={() => preferirSenha(false)}>
              Voltar
            </Botao>
          )
        }
        apagarAoEnviar
      />
    </>
  );
}
