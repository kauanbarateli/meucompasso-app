"use client";

import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { lerProduto } from "@app/base/produto";
import { instante } from "@app/base/tempo";
/** O adaptador do navegador: dados pela API, navegação por endereço, relógio e acaso. */
import { ProvedorDeCapaDeLivro } from "@app/biblioteca/interface";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { criarDadosHttp } from "@app/cliente/http";
import {
  type Cliente,
  criarRegistroDeJanelas,
  navegarSemAvisoDeRascunho,
  ProvedorDoCliente,
  type RegistroDeJanelas,
  useCliente,
} from "@app/cliente/interface";
import { AvisoDeLimpezaDeRascunhos, ProvedorDeRascunhos } from "@app/cliente/rascunhos-interface";
import {
  CriarConta,
  type DadosDaEntrada,
  type DadosDoCadastro,
  Entrada,
  ProvedorDeCapaDoPainel,
  ProvedorDeFotoDoPerfil,
  RecusaDaEntrada,
} from "@app/conta/interface";
import { ProvedorDeCapaDeProjeto } from "@app/projetos/interface";
import { esquecerEnvios } from "@app/tarefas/interface";
import { Botao, TelaEstado } from "@app/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Assinatura } from "./assinatura.tsx";
import { EstruturaDaCasca } from "./estrutura.tsx";
import { criarFotosDoPerfil } from "./foto-perfil.ts";
import { criarGerenciadorDeRascunhos } from "./gerenciador-de-rascunhos.ts";
import {
  esquecerDoAplicativo,
  marcarDoAplicativo,
  veioDoAplicativo,
} from "./marca-do-aplicativo.ts";
import { Configuracao, ConviteParaRetomar } from "./onboarding.tsx";
import type { PortaDasContas } from "./onboarding-etapas.tsx";
import { BLOCOS, enderecoDoItem, secoesDisponiveis } from "./painel.ts";
import { ContextoDoPerfilWeb } from "./perfil-web.tsx";
import { PrimeiroAcesso, VolteAoAplicativoNaMoldura } from "./primeiro-acesso.tsx";
import { esquecerPrimeirosEnvios } from "./primeiro-envio.ts";
import { limparNaEntrada } from "./rascunhos-web.ts";
import { observarRetomada } from "./retomada-da-pagina.ts";
import { estaCoberta, observarCobertura, pausandoSemSessao, VigiaDaSessao } from "./saida.tsx";

/** Carrega a página inteira: nada de uma conta fica em memória para a seguinte. */
const irPara: Cliente["navegacao"]["irPara"] = (destino) => {
  if (destino === "entrada" || destino === "inicio") {
    navegarSemAvisoDeRascunho(() =>
      window.location.assign(destino === "entrada" ? "/entrar" : "/"),
    );
  } else if (destino === "/cofre" || window.location.pathname === "/cofre") {
    navegarSemAvisoDeRascunho(() => window.location.assign(destino));
  } else {
    window.history.pushState(null, "", destino);
  }
};

/**
 * O que a entrada de agora guarda, menos o que é do Next: com essas marcas, ele trata a troca de
 * endereço como dele, não atualiza o roteador e mais adiante volta ao endereço anterior.
 */
function estadoSemMarcasDoRoteador() {
  const estado = { ...history.state };
  delete estado.__NA;
  delete estado._N;
  return estado;
}

const observarEndereco: NonNullable<Cliente["navegacao"]["observar"]> = (aoMudar) => {
  const atualizar = () => aoMudar(window.location.pathname);
  window.addEventListener("popstate", atualizar);
  return () => window.removeEventListener("popstate", atualizar);
};

const preencherComAleatorios = (bytes: Uint8Array) => {
  crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
};

/**
 * A hora de cada resposta vem sem milissegundos e chega depois de viajar: sempre um pouco
 * atrás. Menos que isto de recuo é esse erro, e não o relógio do computador que mudou.
 */
const RECUO_TOLERADO_MS = 5_000;

/** A recusa da leitura espera pelo texto; o serviço continua recusando comandos. */
function levandoAoAceite(dados: PortaDeDados, janelas: RegistroDeJanelas): PortaDeDados {
  let pendente = false;
  let sequencia = 0;
  let ultimaRecusa = 0;
  let ultimaConfirmacao = 0;
  const desviar = () => {
    if (!pendente || janelas.temTexto() || estaCoberta()) return;
    pendente = false;
    navegarSemAvisoDeRascunho(() => window.location.assign("/aceite"));
  };
  const confirmado = (ordem: number) => {
    ultimaConfirmacao = Math.max(ultimaConfirmacao, ordem);
    if (ordem > ultimaRecusa) pendente = false;
  };
  const recusado = (erro: unknown, ordem: number) => {
    if (
      erro instanceof FalhaDeDados &&
      erro.codigo === "aceite_pendente" &&
      ordem > ultimaConfirmacao
    ) {
      ultimaRecusa = Math.max(ultimaRecusa, ordem);
      pendente = true;
      desviar();
    }
  };
  janelas.observar(desviar);
  const consultarComCorpo = dados.consultarComCorpo;
  return {
    ...dados,
    ...(consultarComCorpo && {
      async consultarComCorpo(nome: string, entrada: unknown) {
        const ordem = ++sequencia;
        try {
          const resposta = await consultarComCorpo(nome, entrada);
          confirmado(ordem);
          return resposta;
        } catch (erro) {
          recusado(erro, ordem);
          throw erro;
        }
      },
    }),
    async consultar(nome, parametros, opcoes) {
      const ordem = ++sequencia;
      try {
        const resposta = await dados.consultar(nome, parametros, opcoes);
        confirmado(ordem);
        return resposta;
      } catch (erro) {
        recusado(erro, ordem);
        throw erro;
      }
    },
    async enviar(operacao) {
      const ordem = ++sequencia;
      try {
        const resposta = await dados.enviar(operacao);
        confirmado(ordem);
        return resposta;
      } catch (erro) {
        recusado(erro, ordem);
        throw erro;
      }
    },
  };
}

/**
 * O cliente de uma conta. O relógio é o do serviço, estimado pelo deste computador mais a
 * diferença vista na última resposta: um relógio errado aqui não troca o dia de ninguém.
 */
function criarCliente(conta: string, agoraDoServico: string, endereco: string): Cliente {
  let desvio = Date.parse(agoraDoServico) - Date.now();
  const relogio = { agora: () => instante(new Date(Date.now() + desvio).toISOString()) };
  const janelas = criarRegistroDeJanelas();
  const dadosHttp = criarDadosHttp(conta, {
    aoSaberAHora: (doServico) => {
      const medido = Date.parse(doServico) - Date.now();
      // O identificador da tarefa nasce deste relógio e dá a ordem: ele não recua à toa.
      if (medido > desvio || desvio - medido > RECUO_TOLERADO_MS) desvio = medido;
    },
  });
  return {
    segurarJanelas: estaCoberta,
    registroDeJanelas: janelas,
    dados: pausandoSemSessao(levandoAoAceite(dadosHttp, janelas)),
    navegacao: {
      endereco,
      irPara,
      substituirEndereco(destino) {
        history.replaceState(estadoSemMarcasDoRoteador(), "", destino);
      },
      acrescentarEndereco(destino) {
        history.pushState(estadoSemMarcasDoRoteador(), "", destino);
      },
      observar: observarEndereco,
      observarRetomada,
    },
    relogio,
    ids: criarGeradorDeIds({ relogio, preencherComAleatorios }),
  };
}

interface DaPintura {
  conta: string;
  agora: string;
  tarefasDeHoje: unknown;
  minhaConta?: unknown;
  fusoDaConta?: unknown;
  /** O formato do menu já sai no primeiro desenho (ADR 0142). */
  preferenciaDoMenu?: unknown;
  perfisDoPainel?: unknown;
  /** Só na página do primeiro acesso. */
  onboarding?: unknown;
  enderecoInicial?: string;
  cofre?: unknown;
  cofreLiberado?: boolean;
  /** Há registro de exclusões: a seção "Excluir minha conta" aparece. */
  exclusaoDisponivel?: boolean;
}

/** As telas de quem entrou, com o que a primeira pintura já leu. */
function ComConta({
  conta,
  agora,
  tarefasDeHoje,
  minhaConta,
  fusoDaConta,
  preferenciaDoMenu,
  perfisDoPainel,
  onboarding,
  cofre,
  enderecoInicial = "/",
  children,
}: DaPintura & { children: ReactNode }) {
  // Fica a conta com que a tela nasceu, mesmo que outra entre depois.
  const [cliente] = useState(() => criarCliente(conta, agora, enderecoInicial));
  const [fotos] = useState(() => criarFotosDoPerfil(conta, () => cliente.ids.novo()));
  const [capas] = useState(() =>
    criarFotosDoPerfil(conta, () => cliente.ids.novo(), "capa_painel"),
  );
  const [capasDeLivro] = useState(() =>
    criarFotosDoPerfil(conta, () => cliente.ids.novo(), "capa_livro"),
  );
  const [capasDeProjeto] = useState(() =>
    criarFotosDoPerfil(conta, () => cliente.ids.novo(), "capa_projeto"),
  );
  const [rascunhos] = useState(() => criarGerenciadorDeRascunhos(conta));
  useEffect(() => {
    rascunhos.iniciar();
    return () => rascunhos.fechar();
  }, [rascunhos]);
  useEffect(() => observarCobertura(() => cliente.registroDeJanelas?.notificar()), [cliente]);
  useEffect(() => {
    void limparNaEntrada(conta, false);
  }, [conta]);
  return (
    <ProvedorDoCliente
      {...cliente}
      iniciais={{
        tarefasDeHoje,
        minhaConta,
        fusoDaConta,
        preferenciaDoMenu,
        perfisDoPainel,
        onboarding,
        situacaoDoCofre: cofre,
      }}
    >
      <ProvedorDeRascunhos porta={rascunhos}>
        <ProvedorDeFotoDoPerfil porta={fotos}>
          <ProvedorDeCapaDoPainel porta={capas}>
            <ProvedorDeCapaDeProjeto porta={capasDeProjeto}>
              <ProvedorDeCapaDeLivro porta={capasDeLivro}>
                <ContextoDoPerfilWeb value={conta}>{children}</ContextoDoPerfilWeb>
              </ProvedorDeCapaDeLivro>
            </ProvedorDeCapaDeProjeto>
          </ProvedorDeCapaDoPainel>
        </ProvedorDeFotoDoPerfil>
        <AvisoDeLimpezaDeRascunhos />
      </ProvedorDeRascunhos>
      <VigiaDaSessao conta={conta} dados={cliente.dados} />
    </ProvedorDoCliente>
  );
}

/** Só ao abrir o Painel: quem parou no meio da configuração é levado a ela, uma vez. */
function ConviteNoPainel() {
  return useCliente().navegacao.endereco === "/" ? <ConviteParaRetomar /> : null;
}

/** O primeiro acesso no endereço dele; no navegador, as contas se conectam nas conexões. */
function ConfiguracaoNoSite({
  cofre,
  doAplicativo,
  children,
}: {
  cofre: boolean;
  doAplicativo: boolean;
  children: ReactNode;
}) {
  const { navegacao } = useCliente();
  const produto = lerProduto();
  if (navegacao.endereco !== "/primeiro-acesso") return children;
  const contas: PortaDasContas = {
    abrir: (servico) =>
      navegacao.irPara(
        servico?.entrada === "chave" ? "/ajustes/conexoes?conectar=clickup" : "/ajustes/conexoes",
      ),
  };
  const marca = <Assinatura nome={produto.nome} endereco={produto.marca.assinatura} />;
  return (
    <Configuracao
      marca={marca}
      cofre={cofre}
      registros={BLOCOS}
      contas={contas}
      voltaAoApp={doAplicativo ? <VolteAoAplicativoNaMoldura marca={marca} /> : undefined}
    >
      {children}
    </Configuracao>
  );
}

/** As telas do aplicativo, com o primeiro acesso no endereço dele. */
function AplicativoWeb({
  pintura,
  doAplicativo = false,
}: {
  pintura: DaPintura;
  doAplicativo?: boolean;
}) {
  const [marcado, setMarcado] = useState(false);
  useEffect(() => {
    if (doAplicativo) marcarDoAplicativo();
    else setMarcado(veioDoAplicativo());
  }, [doAplicativo]);
  const doApp = doAplicativo || marcado;
  return (
    <ConfiguracaoNoSite cofre={pintura.cofreLiberado === true} doAplicativo={doApp}>
      <EstruturaDaCasca
        secoes={secoesDisponiveis(pintura.exclusaoDisponivel === true)}
        primeiroAcesso={
          <PrimeiroAcesso blocos={BLOCOS} enderecoDoItem={enderecoDoItem} doAplicativo={doApp} />
        }
        abrirCofre={pintura.cofreLiberado === true}
      />
    </ConfiguracaoNoSite>
  );
}

export function PainelWeb(pintura: DaPintura) {
  return (
    <ComConta {...pintura}>
      <ConviteNoPainel />
      <AplicativoWeb pintura={pintura} />
    </ComConta>
  );
}

export function PrimeiroAcessoWeb({
  doAplicativo = false,
  ...pintura
}: DaPintura & { doAplicativo?: boolean }) {
  return (
    <ComConta {...pintura} enderecoInicial="/primeiro-acesso">
      <AplicativoWeb pintura={pintura} doAplicativo={doAplicativo} />
    </ComConta>
  );
}

/** A primeira pintura não conseguiu ler a sessão: sem a conta, não há o que pedir. */
export function PainelIndisponivel() {
  return (
    <main>
      <TelaEstado titulo="Painel" descricao="Não foi possível carregar o painel." icone="erro">
        <Botao variante="contorno" onClick={() => window.location.reload()}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    </main>
  );
}

async function entrar(dados: DadosDaEntrada, depois?: string) {
  const resposta = await fetch("/api/entrar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(dados),
  }).catch(() => {
    throw new Error("Sem resposta. Confira a conexão e tente de novo.");
  });
  if (!resposta.ok) {
    const corpo = (await resposta.json().catch(() => null)) as {
      error?: { message?: string; desafio?: { token?: unknown; pergunta?: unknown } };
    } | null;
    const desafio = corpo?.error?.desafio;
    throw new RecusaDaEntrada(corpo?.error?.message ?? "Não foi possível entrar. Tente de novo.", {
      desafio:
        typeof desafio?.token === "string" && typeof desafio.pergunta === "string"
          ? { token: desafio.token, pergunta: desafio.pergunta }
          : undefined,
    });
  }
  const corpo = (await resposta.json().catch(() => null)) as { data?: { conta?: unknown } } | null;
  if (typeof corpo?.data?.conta === "string") await limparNaEntrada(corpo.data.conta, true);
  // A tela que o app pediu, já resolvida pelo serviço; sem ela, o Painel. Sempre carga inteira.
  if (depois) navegarSemAvisoDeRascunho(() => window.location.assign(depois));
  else irPara("inicio");
}

/** Quem chega a entrar ou a se cadastrar não herda envio nenhum desta aba. */
function useAbaSemEnvios() {
  useEffect(() => {
    esquecerEnvios();
    esquecerPrimeirosEnvios();
    esquecerDoAplicativo();
  }, []);
}

export function EntradaWeb({
  nome,
  criarConta,
  depois,
}: {
  nome: string;
  criarConta: boolean;
  depois?: string;
}) {
  useAbaSemEnvios();
  return (
    <Entrada
      marca={<Assinatura nome={nome} endereco={lerProduto().marca.assinatura} />}
      // Sem sessão, a raiz é a página pública.
      voltar="/"
      criarConta={criarConta}
      entrar={(dados) => entrar(dados, depois)}
    />
  );
}

async function criarConta(dados: DadosDoCadastro) {
  const resposta = await fetch("/api/conta", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(dados),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    // Pode ter chegado: repetir com os mesmos dados entra na conta já criada.
    throw new RecusaDaEntrada("Sem resposta. Confira a conexão e tente de novo.");
  });
  if (!resposta.ok) {
    const { error } = (await resposta.json().catch(() => ({}))) as {
      error?: {
        code?: string;
        message?: string;
        field?: string;
        desafio?: { token?: unknown; pergunta?: unknown };
      };
    };
    throw new RecusaDaEntrada(error?.message ?? "Não foi possível criar a conta. Tente de novo.", {
      codigo: error?.code,
      campo: error?.field,
      desafio:
        typeof error?.desafio?.token === "string" && typeof error.desafio.pergunta === "string"
          ? { token: error.desafio.token, pergunta: error.desafio.pergunta }
          : undefined,
    });
  }
  const corpo = (await resposta.json().catch(() => null)) as { data?: { conta?: unknown } } | null;
  if (typeof corpo?.data?.conta === "string") await limparNaEntrada(corpo.data.conta, true);
  // Carga inteira: a tela nasce já com a conta nova.
  // Quem veio do aplicativo termina o primeiro acesso aqui e volta para ele.
  const doAplicativo = new URLSearchParams(window.location.search).get("origem") === "app";
  navegarSemAvisoDeRascunho(() =>
    window.location.assign(doAplicativo ? "/primeiro-acesso?origem=app" : "/primeiro-acesso"),
  );
}

const marcaAceite = { "data-protecao-aceite": "" };
const ACEITE = `document.addEventListener("click",function(e){var c=e.target;if(e.isTrusted&&c instanceof HTMLInputElement&&c.name==="aceite")c.setAttribute("data-marcado-pela-pessoa","")},true);window.addEventListener("pagehide",function(){var c=document.querySelector('input[name="aceite"]');if(c)c.removeAttribute("data-marcado-pela-pessoa")});window.addEventListener("pageshow",function(){var c=document.querySelector('input[name="aceite"]');if(c&&!c.hasAttribute("data-marcado-pela-pessoa"))c.checked=false});`;

export function CriarContaWeb({
  numero,
  nome,
  textos,
}: {
  numero?: string | undefined;
  nome: string;
  textos: Record<string, number>;
}) {
  useAbaSemEnvios();
  return (
    <CriarConta
      marca={<Assinatura nome={nome} endereco={lerProduto().marca.assinatura} />}
      textos={textos}
      // A restauração do navegador não é aceite: só um gesto nesta página conta.
      antesDoFormulario={
        // biome-ignore lint/security/noDangerouslySetInnerHtml: texto fixo deste arquivo.
        <script nonce={numero} {...marcaAceite} dangerouslySetInnerHTML={{ __html: ACEITE }} />
      }
      documentos={
        <>
          <a href="/termos" target="_blank" rel="noopener">
            Ler os termos (abre em outra aba)
          </a>
          <a href="/privacidade" target="_blank" rel="noopener">
            Ler a política (abre em outra aba)
          </a>
        </>
      }
      criar={criarConta}
    />
  );
}
