"use client";

import { diaCivilDe, type Fuso, type Instante } from "@app/base/tempo";
import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";
/** O Painel recebe seus pontos de extensão de quem monta o aplicativo. */
import {
  ProvedorDeConsultasDoBloco,
  useAvisosDeDesligamento,
  useCliente,
  useConsultaDesligada,
  useJanelaAberta,
  useRegistrarConsultaDoBloco,
} from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Bloco,
  Botao,
  Icone,
  type LinkNavegacao,
  MenuLateral,
  type NomeIcone,
  Selecao,
  TelaEstado,
} from "@app/ui";
import { BarraDeLote } from "@app/ui/selecao-multipla";
import {
  Component,
  type ComponentType,
  createContext,
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  blocosDeAreasAtivas,
  enquadrarCapa,
  escolherCapa,
  type ItemDoDia,
  montarCabecalho,
  ordemDoPanorama,
  selecionarPrioridadesDoDia,
} from "./dominio.ts";
import { AreasDoMenu, useAreas } from "./lib/areas.tsx";
import { LinhaDoPerfilDoPainel, ProvedorDePerfis, usePerfisDoPainel } from "./lib/perfis.tsx";

export { LinhaDoPerfilDoPainel, ProvedorDePerfis };

import { tipoDeGravura } from "@app/ui/gravuras";
import { type CapaDoTopo, EditorDoTopo } from "./lib/topo.tsx";
import "./lib/painel.css";
import "./lib/panorama.css";

export { AjustesDeAreas, CONSULTA_DAS_AREAS, SeAtiva, useAreas } from "./lib/areas.tsx";
export { useBlocosDoPainel } from "./lib/escolha-de-blocos.ts";

export function CabecalhoDoPainel({
  pessoa,
  agora,
  erro,
  acoes,
  capa,
  capitalizarData = false,
}: {
  capa?: CapaDoTopo;
  pessoa: { nome: string; inteiro?: boolean; fuso: Fuso } | null;
  agora: Instante;
  erro: boolean;
  capitalizarData?: boolean;
  /** O que quem monta o aplicativo põe no canto do cabeçalho, como o sino. */
  acoes?: ReactNode;
}) {
  const cabecalho = pessoa ? montarCabecalho({ agora, ...pessoa }) : null;
  const perfis = usePerfisDoPainel();
  const fotoRef = useRef<HTMLImageElement>(null);
  const [posicao, definirPosicao] = useState({ x: 50, y: 50 });
  const dados = capa?.consulta?.dados;
  const escolha = dados ? escolherCapa(dados).escolha : capa?.imagem ? "foto_propria" : "gravura_1";
  const foto = escolha === "foto_propria" ? capa?.imagem : null;
  useEffect(() => {
    const elemento = fotoRef.current;
    if (!elemento || !capa?.imagem) return;
    const atualizar = () => {
      if (
        !elemento.naturalWidth ||
        !elemento.naturalHeight ||
        !elemento.clientWidth ||
        !elemento.clientHeight
      )
        return;
      const largura = elemento.naturalWidth;
      const altura = elemento.naturalHeight;
      const recorte = enquadrarCapa(largura, altura, elemento.clientWidth, elemento.clientHeight, {
        x: capa.foco.focus_x / 10000,
        y: capa.foco.focus_y / 10000,
      });
      definirPosicao({
        x: largura === recorte.largura ? 50 : (recorte.x * 100) / (largura - recorte.largura),
        y: altura === recorte.altura ? 50 : (recorte.y * 100) / (altura - recorte.altura),
      });
    };
    const observador = new ResizeObserver(atualizar);
    observador.observe(elemento);
    elemento.addEventListener("load", atualizar);
    atualizar();
    return () => {
      observador.disconnect();
      elemento.removeEventListener("load", atualizar);
    };
  }, [capa?.imagem, capa?.foco.focus_x, capa?.foco.focus_y]);
  return (
    <header
      className={`painel-cabecalho${perfis ? " painel-topo" : ""}${foto ? " painel-cabecalho--capa" : ""}`}
      aria-busy={!pessoa && !erro}
      data-imagem={escolha}
    >
      {escolha !== "sem_imagem" && (
        <img
          ref={fotoRef}
          className="painel-foto"
          src={foto ?? tipoDeGravura(escolha)}
          alt=""
          style={{ "--foco-capa-x": posicao.x, "--foco-capa-y": posicao.y }}
        />
      )}
      {perfis && (
        <div className="painel-controles-topo" aria-busy={!!perfis.espera}>
          {perfis.controles}
          {capa?.consulta && <EditorDoTopo capa={capa} consulta={capa.consulta} />}
        </div>
      )}
      <h1 tabIndex={-1}>
        <span>{cabecalho?.saudacao ?? "Olá."}</span>
      </h1>
      {cabecalho && (
        <p>
          <span>
            {capitalizarData
              ? cabecalho.data.charAt(0).toUpperCase() + cabecalho.data.slice(1)
              : cabecalho.data}
          </span>
        </p>
      )}
      {!cabecalho && !erro && <div aria-hidden="true" className="painel-cabecalho-espera" />}
      {acoes && <div className="painel-acoes">{acoes}</div>}
    </header>
  );
}

export type ReferenciaDaLeitura = { origem: "servico" | "copia"; hora: Instante };

export interface BlocoDoPainel {
  id: string;
  /** O módulo dono, quando não tem o mesmo nome do bloco. */
  modulo?: string;
  titulo: string;
  Bloco: ComponentType<{ aoAbrir?: ((acionador: HTMLButtonElement) => void) | undefined }>;
  lugar: { coluna: "larga" | "estreita"; ordem: number };
  /** Modelos em que o bloco aparece inicialmente; ausente vale para todos. */
  modelos?: readonly ("trabalho" | "faculdade")[];
  acompanhamento: {
    consulta: string;
    useLeitura: () => {
      disponivel: boolean;
      fuso: Fuso | null;
      demorado: boolean;
      atualizadoEm: number | null;
      /** A casca do Mac informa quando está mostrando a cópia sem internet. */
      referencia?: ReferenciaDaLeitura | null;
      tentarDeNovo: () => void;
    };
  };
}

export interface TelaRegistrada {
  id: string;
  /** O módulo dono, quando não tem o mesmo nome da tela. */
  modulo?: string;
  titulo: string;
  endereco: string;
  icone: NomeIcone;
  Tela: ComponentType;
  Contador?: ComponentType;
  /** Só telas que declaram explicitamente recebem o assistente. */
  aceitaAssistente?: boolean;
}

interface PosicaoDaSecao {
  modulo: string;
  icone: NomeIcone;
  endereco: `/ajustes/${string}`;
  lugar: { coluna: "estreita" | "larga"; ordem: number };
  precisaDeInternet: boolean;
}

export type SecaoDeAjustes = { id: string; titulo: string; Secao: ComponentType } & (
  | PosicaoDaSecao
  // A casca instalada anterior ainda registra apenas o perfil, na coluna estreita.
  | { [Campo in keyof PosicaoDaSecao]?: never }
);

class FronteiraDoBloco extends Component<
  { titulo: string; reler: () => Promise<void>; children: ReactNode },
  { falhou: boolean; tentando: boolean }
> {
  override state = { falhou: false, tentando: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override componentDidCatch() {
    relatarFalhaDeRenderizacao();
  }
  private tentar = async () => {
    this.setState({ tentando: true });
    await this.props.reler();
    this.setState({ falhou: false, tentando: false });
  };
  override render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <TelaEstado
        titulo={this.props.titulo}
        descricao="Não foi possível mostrar este bloco."
        icone="erro"
      >
        <Botao
          variante="contorno"
          carregando={this.state.tentando}
          onClick={() => void this.tentar()}
        >
          Tentar novamente
        </Botao>
      </TelaEstado>
    );
  }
}

function CabecalhoDosAjustes() {
  const perfis = usePerfisDoPainel();
  return (
    <div className="ajustes-cabecalho">
      <h1 tabIndex={-1}>Ajustes</h1>
      <div className="ajustes-acoes">
        {/* O sino ao lado de "Personalizar", como nas outras telas (20-854). */}
        <AcaoDoCabecalho />
        {perfis?.controles}
      </div>
    </div>
  );
}

const ordemDosAjustes = [
  "perfil",
  "aparencia",
  "menu",
  "areas",
  "atalhos",
  "avisos",
  "alertas",
  "widget-mac",
  "captura-mac",
  "conexoes",
  "timbro",
  "dispositivos",
  "inteligencia-artificial",
  "agentes",
  "baixar-dados",
  "suporte",
];

const detalhesDosAjustes: Record<string, string> = {
  perfil: "Identificação, links e segurança",
  aparencia: "Tema, imagem e movimento",
  menu: "Formato e atalhos do menu",
  areas: "Escolha o que usar e mostrar",
  atalhos: "Comandos do teclado",
  avisos: "Lembretes e prazos",
  alertas: "Permissão das notificações",
  "widget-mac": "Informações exibidas no widget",
  "captura-mac": "Atalho global da captura rápida",
  conexoes: "Contas e serviços",
  timbro: "Preferências de transcrição",
  dispositivos: "Aparelhos de transcrição",
  "inteligencia-artificial": "Fontes, regras e ações",
  agentes: "Acessos autorizados",
  "baixar-dados": "Cópia dos seus registros",
  suporte: "Ajuda e código do pedido",
  "excluir-conta": "Baixe seus dados antes de excluir",
};

function ordemDaSecao({ id }: SecaoDeAjustes) {
  if (id === "excluir-conta") return ordemDosAjustes.length + 1;
  const ordem = ordemDosAjustes.indexOf(id);
  return ordem < 0 ? ordemDosAjustes.length : ordem;
}

function Ajustes({
  secoes,
  atual,
  navegar,
  semInternet,
  blocos,
}: {
  secoes: readonly SecaoDeAjustes[];
  atual: SecaoDeAjustes | undefined;
  navegar: (evento: MouseEvent<HTMLAnchorElement>, destino: string) => void;
  semInternet: boolean;
  blocos: readonly BlocoDoPainel[] | undefined;
}) {
  const lista = [...secoes].sort((a, b) => ordemDaSecao(a) - ordemDaSecao(b));
  // Mantém a identificação e os controles rápidos da janela ao lado da lista.
  const visiveis = atual
    ? [atual]
    : lista.filter(({ id, endereco }) => !endereco || id === "perfil" || id === "aparencia");
  const pagina = (
    <div className="ajustes" data-secao={atual?.id}>
      <CabecalhoDosAjustes />
      <div className="ajustes-grade">
        {!atual && (
          <nav className="bloco ajustes-lista" aria-label="Seções de Ajustes">
            {lista.map(
              ({ id, titulo, endereco, icone }) =>
                endereco && (
                  <a
                    key={id}
                    href={endereco}
                    className="ajustes-destino"
                    id={`abrir-ajustes-${id}`}
                    aria-label={id === "excluir-conta" ? "Excluir conta" : titulo}
                    onClick={(evento) => navegar(evento, endereco)}
                    data-perigo={id === "excluir-conta" || undefined}
                  >
                    <Icone nome={id === "excluir-conta" ? "excluir" : icone} tamanho={20} />
                    <span>
                      {id === "excluir-conta" ? "Excluir conta" : titulo}
                      {detalhesDosAjustes[id] && <small>{detalhesDosAjustes[id]}</small>}
                    </span>
                    <Icone nome="avancar" tamanho={16} />
                  </a>
                ),
            )}
          </nav>
        )}
        <div className="ajustes-coluna">
          {atual && (
            <a
              className="ajustes-voltar"
              href="/ajustes"
              onClick={(evento) => navegar(evento, "/ajustes")}
            >
              <Icone nome="voltar" tamanho={18} />
              Voltar aos Ajustes
            </a>
          )}
          {visiveis.map(({ id, titulo, precisaDeInternet, Secao }) => (
            <div key={id} id={`ajustes-${id}`}>
              {/* Este controle nativo só aparece quando o Mac confirma a disponibilidade. */}
              {id === "widget-mac" && (
                <div className="ajustes-ausente">
                  <TelaEstado
                    titulo={titulo}
                    icone="aparencia"
                    descricao="O ajuste do widget não está disponível neste Mac."
                  />
                </div>
              )}
              {semInternet && precisaDeInternet ? (
                <TelaEstado
                  titulo={titulo}
                  descricao={avisoSemServico("Esta seção precisa de internet.")}
                  icone="offline"
                />
              ) : (
                <ProvedorDeConsultasDoBloco>
                  {(reler) => (
                    <FronteiraDoBloco titulo={titulo} reler={reler}>
                      <Secao />
                    </FronteiraDoBloco>
                  )}
                </ProvedorDeConsultasDoBloco>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
  if (!blocos) return pagina;
  return (
    <ProvedorDePerfis registros={blocos} emAjustes>
      {pagina}
    </ProvedorDePerfis>
  );
}

class FronteiraDaTela extends Component<
  { titulo: string; voltar: () => void; children: ReactNode },
  { falhou: boolean }
> {
  override state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override componentDidCatch() {
    relatarFalhaDeRenderizacao();
  }
  override render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <div className="painel">
        <h1 tabIndex={-1}>{this.props.titulo}</h1>
        <TelaEstado
          titulo="Tela indisponível"
          descricao="Não foi possível abrir esta tela."
          icone="erro"
        >
          <Botao variante="contorno" onClick={this.props.voltar}>
            Voltar ao painel
          </Botao>
        </TelaEstado>
      </div>
    );
  }
}

class FronteiraDoContador extends Component<{ children: ReactNode }, { falhou: boolean }> {
  override state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override componentDidCatch() {
    relatarFalhaDeRenderizacao();
  }
  override render() {
    return this.state.falhou ? null : this.props.children;
  }
}

class FronteiraDaParte extends Component<
  { children: ReactNode; reserva: ReactNode },
  { falhou: boolean }
> {
  override state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override componentDidCatch() {
    relatarFalhaDeRenderizacao();
  }
  override render() {
    return this.state.falhou ? this.props.reserva : this.props.children;
  }
}

const ContextoDoMenu = createContext<{
  telas: readonly TelaRegistrada[];
  navegar: (evento: MouseEvent<HTMLAnchorElement>, destino: string) => void;
} | null>(null);

const LinkDoMenu: LinkNavegacao = ({ destino, children, onClick, ...props }) => {
  const contexto = useContext(ContextoDoMenu);
  if (!contexto) throw new Error("Falta o contexto do menu.");
  const Contador = contexto.telas.find((tela) => tela.endereco === destino)?.Contador;
  return (
    <a
      href={destino}
      {...props}
      onClick={(evento) => {
        contexto.navegar(evento, destino);
        onClick?.();
      }}
    >
      {children}
      {Contador && (
        <FronteiraDoContador>
          <Contador />
        </FronteiraDoContador>
      )}
    </a>
  );
};

/** A área que a operação desligou. A região fica sempre na tela, para o leitor anunciar. */
function AvisosDeDesligamento() {
  return (
    <div role="status">
      {useAvisosDeDesligamento().map((frase) => (
        <p className="aviso-desligado" key={frase}>
          <Icone nome="aviso" tamanho={20} />
          <span>{frase}</span>
        </p>
      ))}
    </div>
  );
}

function ComAcompanhamento({
  bloco,
  acompanhamento,
  aoAbrir,
}: {
  bloco: BlocoDoPainel["Bloco"];
  acompanhamento: BlocoDoPainel["acompanhamento"];
  aoAbrir?: ((acionador: HTMLButtonElement) => void) | undefined;
}) {
  useRegistrarConsultaDoBloco(acompanhamento.consulta);
  const leitura = acompanhamento.useLeitura();
  const { referencia, fuso } = leitura;
  const horaDaCopia =
    referencia?.origem === "copia" && leitura.disponivel && fuso
      ? new Intl.DateTimeFormat("pt-BR", {
          timeZone: fuso,
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date(referencia.hora))
      : null;
  const Bloco = bloco;
  // Área desligada: o Painel segue sem o bloco. Ele fica montado e volta quando ela voltar.
  const desligado = useConsultaDesligada(acompanhamento.consulta);
  return (
    <div className="bloco-registrado" hidden={desligado}>
      <Bloco aoAbrir={aoAbrir} />
      {leitura.demorado && (
        <div role="status">
          Ainda carregando.{" "}
          <Botao variante="texto" onClick={leitura.tentarDeNovo}>
            Tentar novamente
          </Botao>
        </div>
      )}
      {horaDaCopia && <p className="bloco-atualizacao">Dados de {horaDaCopia}</p>}
    </div>
  );
}

/** Confere também registros vindos de JavaScript, antes de montar qualquer bloco. */
function validarBloco(registro: BlocoDoPainel) {
  if (
    !registro.acompanhamento ||
    typeof registro.acompanhamento.consulta !== "string" ||
    !registro.acompanhamento.consulta.trim() ||
    typeof registro.acompanhamento.useLeitura !== "function"
  )
    throw new Error(`O bloco ${registro.id} precisa de acompanhamento e consulta.`);
  const lugar = registro.lugar;
  if (
    !lugar ||
    (lugar.coluna !== "larga" && lugar.coluna !== "estreita") ||
    !Number.isSafeInteger(lugar.ordem) ||
    lugar.ordem < 1
  )
    throw new Error(`O bloco ${registro.id} precisa de lugar com coluna e ordem positiva.`);
}

/** Aplica o acompanhamento e a fronteira a qualquer bloco registrado. */
export function BlocoRegistrado({
  registro,
  aoAbrir,
}: {
  registro: BlocoDoPainel;
  aoAbrir?: ((acionador: HTMLButtonElement) => void) | undefined;
}) {
  validarBloco(registro);
  const { titulo, Bloco, acompanhamento } = registro;
  return (
    <ProvedorDeConsultasDoBloco>
      {(reler) => (
        <FronteiraDoBloco titulo={titulo} reler={reler}>
          <ComAcompanhamento bloco={Bloco} acompanhamento={acompanhamento} aoAbrir={aoAbrir} />
        </FronteiraDoBloco>
      )}
    </ProvedorDeConsultasDoBloco>
  );
}

export type ItemSeuDia = ItemDoDia & {
  origem: string;
  selecionar: () => void;
  concluir?: (valor: boolean) => void;
};
export type FonteDoSeuDia = {
  id: string;
  mensagem: string;
  itens: ItemSeuDia[];
  erro: unknown;
  carregando: boolean;
  tentarDeNovo: () => void;
};

export function SeuDia({ fontes, fuso }: { fontes: readonly FonteDoSeuDia[]; fuso: Fuso | null }) {
  const { relogio, navegacao } = useCliente();
  const [desfazer, setDesfazer] = useState<ItemSeuDia | null>(null);
  const [restituido, setRestituido] = useState<ItemSeuDia | null>(null);
  const [removidos, setRemovidos] = useState<ReadonlySet<string>>(new Set());
  const regiao = useRef<HTMLDivElement>(null);
  const alturaGuardada = useRef<number | null>(null);
  const precisaFoco = useRef(false);
  const [alturaReservada, setAlturaReservada] = useState<number | null>(null);

  // Enquanto alguém opera um bloco abaixo, preserve a posição dos seus controles.
  useEffect(() => {
    let ponteiroAbaixo = false;
    let focoAbaixo = false;
    const abaixo = (alvo: EventTarget | null) => {
      const atual = regiao.current;
      return (
        alvo instanceof Node &&
        atual !== null &&
        atual.parentElement?.contains(alvo) === true &&
        !atual.contains(alvo) &&
        Boolean(atual.compareDocumentPosition(alvo) & Node.DOCUMENT_POSITION_FOLLOWING)
      );
    };
    const atualizar = () => {
      if (ponteiroAbaixo || focoAbaixo) {
        if (alturaGuardada.current === null && regiao.current) {
          const altura = regiao.current.getBoundingClientRect().height;
          if (altura > 0) {
            alturaGuardada.current = altura;
            setAlturaReservada(altura);
          }
        }
      } else if (alturaGuardada.current !== null) {
        alturaGuardada.current = null;
        setAlturaReservada(null);
      }
    };
    const sobre = (evento: PointerEvent) => {
      ponteiroAbaixo = abaixo(evento.target);
      atualizar();
    };
    const saiu = (evento: PointerEvent) => {
      ponteiroAbaixo = abaixo(evento.relatedTarget);
      atualizar();
    };
    const entrouFoco = (evento: FocusEvent) => {
      focoAbaixo = abaixo(evento.target);
      atualizar();
    };
    const saiuFoco = (evento: FocusEvent) => {
      focoAbaixo = abaixo(evento.relatedTarget);
      atualizar();
    };
    document.addEventListener("pointerover", sobre);
    document.addEventListener("pointerout", saiu);
    document.addEventListener("focusin", entrouFoco);
    document.addEventListener("focusout", saiuFoco);
    return () => {
      document.removeEventListener("pointerover", sobre);
      document.removeEventListener("pointerout", saiu);
      document.removeEventListener("focusin", entrouFoco);
      document.removeEventListener("focusout", saiuFoco);
    };
  }, []);
  const panorama = usePerfisDoPainel()?.panorama;
  const falhouTarefa = fontes.some((fonte) => fonte.id === "tarefas" && Boolean(fonte.erro));
  useEffect(() => {
    if (falhouTarefa) {
      setRemovidos(new Set());
      setDesfazer(null);
      setRestituido(null);
    }
  }, [falhouTarefa]);

  const agora = relogio.agora();
  // Área desativada não propõe o que fazer hoje. Cada fonte leva o nome do seu módulo.
  // Colunas já iniciou a leitura, mesmo se o perfil demorou mais que as áreas.
  const { desativadas } = useAreas({ relerAoMontar: false });
  const ativas = fontes.filter((fonte) => !desativadas.has(fonte.id));
  const declarados = ativas.flatMap((fonte) => fonte.itens);
  const restituiuNaFonte =
    restituido !== null && declarados.some((item) => item.registro === restituido.registro);
  useEffect(() => {
    if (restituiuNaFonte) setRestituido(null);
  }, [restituiuNaFonte]);
  if (restituido && !restituiuNaFonte) declarados.push(restituido);
  const itensComAcoes = declarados
    .filter((item) => !removidos.has(item.registro))
    .map((item) => {
      const acao = declarados.find(
        (outro) => outro.registro === item.registro && outro.concluir,
      )?.concluir;
      return acao ? { ...item, concluir: acao } : item;
    });
  const itens = fuso ? selecionarPrioridadesDoDia(itensComAcoes, agora, fuso, 4) : [];
  const falhas = ativas.filter((fonte) => fonte.erro);
  const carregando = ativas.some((fonte) => fonte.carregando);
  const vazio = !itens.length && !falhas.length && !carregando && !desfazer;
  useLayoutEffect(() => {
    if (!vazio && alturaGuardada.current !== null && regiao.current) {
      const altura = regiao.current.getBoundingClientRect().height;
      if (altura > alturaGuardada.current) {
        alturaGuardada.current = altura;
        setAlturaReservada(altura);
      }
    }
    if (precisaFoco.current) {
      precisaFoco.current = false;
      const controle = regiao.current?.querySelector<HTMLElement>(
        ".seu-dia-lista input:not(:disabled), .seu-dia-desfazer",
      );
      controle?.focus();
    }
  });
  if (vazio && alturaReservada === null && !panorama) return null;
  const hoje = fuso ? diaCivilDe(agora, fuso) : null;
  const detalhe = (item: ItemSeuDia) =>
    item.dia < (hoje ?? "")
      ? `Atrasado desde ${item.dia.slice(8, 10)}/${item.dia.slice(5, 7)}`
      : item.dia === hoje
        ? (item.hora ?? "hoje")
        : `${item.dia.slice(8, 10)}/${item.dia.slice(5, 7)}${item.hora ? ` às ${item.hora}` : ""}`;
  return (
    <div
      ref={regiao}
      className="seu-dia seu-dia-reservado"
      style={{ "--altura-seu-dia": alturaReservada === null ? undefined : `${alturaReservada}px` }}
    >
      <div className="seu-dia-modelo" aria-hidden="true">
        <section className="bloco bloco--cabecalho">
          <header className="bloco-cabecalho" />
          <ul className="seu-dia-lista">
            <li>
              <span className="selecao">
                <span className="selecao-caixa" />
              </span>
              <button type="button" disabled tabIndex={-1}>
                <strong>Tarefa</strong>
                <span>Tarefas</span>
              </button>
              <span>Atrasado desde 00/00</span>
            </li>
          </ul>
        </section>
      </div>
      {(!vazio || panorama) && (
        <div className="seu-dia-conteudo">
          <Bloco
            titulo="Seu dia"
            icone="calendar-days"
            acao={
              itens.length > 3 ? (
                <Botao variante="texto" onClick={() => navegacao.irPara("/tarefas")}>
                  Ver tudo
                </Botao>
              ) : undefined
            }
          >
            {vazio && (
              <div className="dia-livre">
                <p>Nenhuma prioridade para hoje.</p>
                {!desativadas.has("agenda") && (
                  <Botao variante="suave" onClick={() => navegacao.irPara("/agenda")}>
                    Ver agenda
                  </Botao>
                )}
              </div>
            )}
            {carregando && (
              <p
                role="status"
                className={
                  itens.length ? "leitor" : panorama && !falhas.length ? "dia-livre" : undefined
                }
              >
                Carregando prioridades…
              </p>
            )}
            {falhas.map((fonte) => (
              <p role="status" key={fonte.id}>
                {fonte.mensagem}{" "}
                <Botao variante="texto" onClick={fonte.tentarDeNovo}>
                  Tentar novamente
                </Botao>
              </p>
            ))}
            {itens.length > 0 && (
              <ul className="seu-dia-lista">
                {itens.slice(0, 3).map((item) => (
                  <li
                    key={item.registro}
                    className={
                      item === itens[0] && item.hora && item.dia === hoje && !item.concluir
                        ? "dia-destaque"
                        : undefined
                    }
                  >
                    {item.concluir && (
                      <Selecao
                        somenteCaixa
                        rotulo={`Concluir ${item.titulo}`}
                        checked={false}
                        onChange={() => {
                          precisaFoco.current = true;
                          setRestituido(null);
                          setDesfazer(item);
                          setRemovidos((atual) => new Set([...atual, item.registro]));
                          item.concluir?.(true);
                        }}
                      />
                    )}
                    <button type="button" onClick={item.selecionar}>
                      <strong>{item.titulo}</strong>
                      <span>{item.origem}</span>
                    </button>
                    <span>{detalhe(item)}</span>
                  </li>
                ))}
              </ul>
            )}
            {desfazer && (
              <BarraDeLote texto="Tarefa concluída.">
                <Botao
                  variante="contorno"
                  className="seu-dia-desfazer"
                  onClick={() => {
                    desfazer.concluir?.(false);
                    setRestituido(desfazer);
                    setRemovidos((atual) => {
                      const proximo = new Set(atual);
                      proximo.delete(desfazer.registro);
                      return proximo;
                    });
                    setDesfazer(null);
                  }}
                >
                  Desfazer
                </Botao>
              </BarraDeLote>
            )}
          </Bloco>
        </div>
      )}
    </div>
  );
}

export function Painel({
  blocos,
  seuDia,
  JanelaDeTarefasDoPainel,
}: {
  blocos: readonly BlocoDoPainel[];
  seuDia?: ReactNode;
  JanelaDeTarefasDoPainel?:
    | ComponentType<{ acionador: HTMLButtonElement; aoFechar: () => void }>
    | undefined;
}) {
  const janelaDasTarefas = useJanelaAberta<HTMLButtonElement>();
  const perfis = usePerfisDoPainel();
  const selecionados = perfis
    ? perfis.blocos.flatMap((escolha, indice) => {
        const registro = blocos.find((item) => item.id === escolha.id);
        return registro
          ? [{ ...registro, lugar: { coluna: escolha.tamanho, ordem: indice + 1 } }]
          : [];
      })
    : blocos;
  const lugares = new Set<string>();
  for (const bloco of selecionados) {
    validarBloco(bloco);
    const chave = `${bloco.lugar.coluna}:${bloco.lugar.ordem}`;
    if (lugares.has(chave)) throw new Error(`Dois blocos ocupam o mesmo lugar: ${chave}.`);
    lugares.add(chave);
  }
  return (
    <>
      <Colunas
        blocos={selecionados}
        seuDia={seuDia}
        panorama={perfis?.panorama ?? false}
        espera={perfis?.espera ?? null}
        temPerfil={!!perfis}
        abrirTarefas={
          JanelaDeTarefasDoPainel ? (acionador) => janelaDasTarefas.abrir(acionador) : undefined
        }
      />
      {JanelaDeTarefasDoPainel &&
        janelaDasTarefas.montar((acionador, fechar) => (
          <JanelaDeTarefasDoPainel acionador={acionador} aoFechar={fechar} />
        ))}
    </>
  );
}

function Colunas({
  blocos,
  seuDia,
  temPerfil,
  panorama,
  espera,
  abrirTarefas,
}: {
  blocos: readonly BlocoDoPainel[];
  seuDia?: ReactNode;
  temPerfil: boolean;
  panorama: boolean;
  espera: string | null;
  abrirTarefas?: ((acionador: HTMLButtonElement) => void) | undefined;
}) {
  // A área desativada não altera a posição guardada no perfil.
  const { desativadas } = useAreas();
  if (espera) {
    return (
      <div className="painel painel-espera">
        <p role="status">{espera}</p>
      </div>
    );
  }
  const ativos = blocosDeAreasAtivas(blocos, desativadas);
  if (panorama) {
    return (
      <div className="painel panorama">
        {ativos.length === 0 && <p role="status">Nenhum bloco está visível neste perfil.</p>}
        <div className="painel-blocos">
          {ordemDoPanorama(ativos).map((registro) =>
            registro ? (
              <div key={registro.id} data-bloco={registro.id}>
                <BlocoRegistrado
                  registro={registro}
                  aoAbrir={registro.id === "tarefas" ? abrirTarefas : undefined}
                />
              </div>
            ) : (
              seuDia && (
                <div key="dia" data-bloco="dia">
                  {seuDia}
                </div>
              )
            ),
          )}
        </div>
      </div>
    );
  }
  const larga = ativos
    .filter((bloco) => bloco.lugar.coluna === "larga")
    .sort((a, b) => a.lugar.ordem - b.lugar.ordem);
  const estreita = ativos
    .filter((bloco) => bloco.lugar.coluna === "estreita")
    .sort((a, b) => a.lugar.ordem - b.lugar.ordem);
  const ordemDoSeuDia = Math.max(0, ...ativos.map((bloco) => bloco.lugar.ordem)) + 1;
  const classe =
    (larga.length || seuDia) && estreita.length
      ? "painel-blocos--duas"
      : estreita.length
        ? "painel-blocos--estreita"
        : "";
  return (
    <div className="painel">
      {temPerfil && ativos.length === 0 && (
        <p role="status">Nenhum bloco está visível neste perfil.</p>
      )}
      <div className={`painel-blocos ${classe}`}>
        {[larga, estreita]
          .map((coluna, indice) => ({ coluna, larga: indice === 0 }))
          .filter(({ coluna, larga }) => coluna.length > 0 || (larga && seuDia))
          .map(({ coluna, larga }) => (
            <div className="painel-coluna" key={larga ? "larga" : "estreita"}>
              {coluna.map((registro) => (
                <div
                  key={registro.id}
                  data-bloco={registro.id}
                  style={{
                    "--ordem-do-bloco": registro.lugar.ordem,
                    "--coluna-do-bloco": registro.lugar.coluna === "estreita" ? 1 : 0,
                  }}
                >
                  <BlocoRegistrado
                    registro={registro}
                    aoAbrir={registro.id === "tarefas" ? abrirTarefas : undefined}
                  />
                </div>
              ))}
              {larga && seuDia && (
                <div style={{ "--ordem-do-bloco": ordemDoSeuDia, "--coluna-do-bloco": 0 }}>
                  {seuDia}
                </div>
              )}
            </div>
          ))}
      </div>
    </div>
  );
}

/**
 * Rola só o `nav`, de uma vez, até o item caber inteiro, com o anel de foco. Onde o menu não
 * rola de lado, nada se move.
 */
function mostrarNoMenu(nav: HTMLElement, item: Element) {
  const atual = nav.querySelector('a[aria-current="page"]');
  const estilo = getComputedStyle(nav);
  const vao = Number.parseFloat(estilo.columnGap) || 0;
  const folga = Number.parseFloat(estilo.paddingLeft) || 0;
  const caixa = nav.getBoundingClientRect();
  const { left, width } = item.getBoundingClientRect();
  let inicio = left;
  let min = caixa.left + folga;
  let max = caixa.right - folga;
  if (item === atual) {
    // O item da tela atual é preso nas bordas: o lugar dele na fila se acha pelo vizinho.
    const antes = item.previousElementSibling?.getBoundingClientRect();
    const depois = item.nextElementSibling?.getBoundingClientRect();
    if (antes) inicio = antes.right + vao;
    else if (depois) inicio = depois.left - vao - width;
  } else if (atual) {
    // Os outros param antes do item preso, quando os dois cabem juntos.
    const ocupado = atual.getBoundingClientRect().width + vao;
    if (width + ocupado <= max - min) {
      if (atual.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING) min += ocupado;
      else max -= ocupado;
    }
  }
  if (inicio < min) nav.scrollLeft -= min - inicio;
  else if (inicio + width > max) nav.scrollLeft += inicio + width - max;
}

export function Estrutura({
  telas,
  nome,
  marca,
  Rodape,
  secoes,
  navegacao,
  primeiroAcesso,
  blocosDosAjustes,
  semInternet = false,
  busca,
}: {
  telas: readonly TelaRegistrada[];
  nome: string;
  marca?: ReactNode;
  Rodape: ComponentType<{
    endereco: string;
    ativo: boolean;
    aoAbrir: (evento: MouseEvent<HTMLAnchorElement>) => void;
  }>;
  secoes: readonly SecaoDeAjustes[];
  navegacao: { endereco: string; irPara(destino: string): void };
  primeiroAcesso?: ReactNode;
  /** Os blocos do Painel, para Ajustes abrir os perfis. Sem eles, a tela não oferece a troca. */
  blocosDosAjustes?: readonly BlocoDoPainel[];
  semInternet?: boolean;
  /** A busca do aplicativo, no alto do menu. Quem monta o app entrega: o Painel não a conhece. */
  busca?: ReactNode;
}) {
  const { endereco } = navegacao;
  const conteudo = useRef<HTMLElement>(null);
  const secaoAtual = secoes.find((secao) => secao.endereco === endereco);
  const idDaSecao = secaoAtual?.id;
  const raiz = useRef<HTMLDivElement>(null);
  const anterior = useRef(endereco);
  useEffect(() => {
    if (idDaSecao) {
      const secao = document.getElementById(`ajustes-${idDaSecao}`);
      const alvo =
        idDaSecao === "widget-mac" ? secao : (secao?.querySelector<HTMLElement>("h2, h3") ?? secao);
      if (alvo) {
        alvo.tabIndex = -1;
        alvo.focus();
      }
    } else if (anterior.current !== endereco) {
      const anteriorDaLista =
        endereco === "/ajustes" && anterior.current.startsWith("/ajustes/")
          ? document.getElementById(`abrir-ajustes-${anterior.current.slice("/ajustes/".length)}`)
          : null;
      (anteriorDaLista ?? conteudo.current?.querySelector("h1"))?.focus();
    }
    anterior.current = endereco;
  }, [endereco, idDaSecao]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a cada tela, o item atual é outro.
  useEffect(() => {
    const nav = raiz.current?.querySelector<HTMLElement>(".menu nav");
    if (!nav) return;
    const emVista = () => {
      const item = nav.querySelector("a:focus") ?? nav.querySelector('a[aria-current="page"]');
      if (item) mostrarNoMenu(nav, item);
    };
    // O ajuste continua enquanto o menu recebe conteúdo; só um gesto da pessoa o encerra.
    let pessoaInteragiu = false;
    const ajustar = () => {
      if (!pessoaInteragiu) emVista();
    };
    const larguras = new ResizeObserver(ajustar);
    const mudancas = new MutationObserver(() => {
      if (pessoaInteragiu) return;
      for (const item of nav.querySelectorAll("a")) larguras.observe(item);
      ajustar();
    });
    const pararAjuste = () => {
      pessoaInteragiu = true;
      larguras.disconnect();
      mudancas.disconnect();
    };
    emVista();
    nav.addEventListener("focusin", emVista);
    nav.addEventListener("wheel", pararAjuste, { passive: true });
    nav.addEventListener("touchstart", pararAjuste, { passive: true });
    nav.addEventListener("pointerdown", pararAjuste);
    nav.addEventListener("keydown", pararAjuste);
    for (const alvo of [nav, ...nav.querySelectorAll("a")]) larguras.observe(alvo);
    mudancas.observe(nav, { childList: true, subtree: true, characterData: true });
    return () => {
      nav.removeEventListener("focusin", emVista);
      nav.removeEventListener("wheel", pararAjuste);
      nav.removeEventListener("touchstart", pararAjuste);
      nav.removeEventListener("pointerdown", pararAjuste);
      nav.removeEventListener("keydown", pararAjuste);
      pararAjuste();
    };
  }, [endereco]);
  const atual = telas.find((tela) => tela.endereco === endereco);
  const { desativadas, foraDoMenu } = useAreas();
  // Fora do menu, o endereço continua abrindo a tela: a lista completa serve ao conteúdo.
  const noMenu = telas.filter((tela) => !foraDoMenu.has(tela.modulo ?? tela.id));
  const areasDoMenu = new Set(telas.map((tela) => tela.modulo ?? tela.id));
  const atualDesativada = atual && desativadas.has(atual.modulo ?? atual.id);
  const ajustes = endereco === "/ajustes" || idDaSecao !== undefined;
  const tituloDaAba =
    endereco === "/primeiro-acesso"
      ? "Primeiro acesso"
      : ajustes
        ? "Ajustes"
        : (atual?.titulo ?? "Página não encontrada");
  useEffect(() => {
    const titulo = `${tituloDaAba} — ${nome}`;
    const atualizar = () => {
      if (document.title !== titulo) document.title = titulo;
    };
    atualizar();
    // A casca web pode terminar de inserir metadados depois da primeira pintura.
    const observador = new MutationObserver(atualizar);
    observador.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observador.disconnect();
  }, [tituloDaAba, nome]);
  function navegar(evento: MouseEvent<HTMLAnchorElement>, destino: string) {
    if (evento.button !== 0 || evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey)
      return;
    evento.preventDefault();
    if (destino === endereco) return;
    navegacao.irPara(destino);
  }
  return (
    <div className="estrutura" ref={raiz}>
      <a className="pular-conteudo" href="#conteudo">
        Pular para o conteúdo
      </a>
      <ContextoDoMenu.Provider value={{ telas, navegar }}>
        <FronteiraDaParte
          reserva={
            <nav aria-label="Navegação principal">
              {noMenu.map((tela) => (
                <a
                  key={tela.id}
                  href={tela.endereco}
                  onClick={(evento) => navegar(evento, tela.endereco)}
                >
                  {tela.titulo}
                </a>
              ))}
              <a href="/ajustes" onClick={(evento) => navegar(evento, "/ajustes")}>
                Minha conta
              </a>
            </nav>
          }
        >
          <MenuLateral
            titulo={nome}
            marca={marca}
            busca={busca && <FronteiraDaParte reserva={null}>{busca}</FronteiraDaParte>}
            rotuloNavegacao="Navegação principal"
            navegacao={LinkDoMenu}
            itens={noMenu.map((tela) => ({
              href: tela.endereco,
              rotulo: tela.titulo,
              icone: tela.icone,
              atual:
                tela.endereco === endereco ||
                (endereco === "/primeiro-acesso" && tela.id === "painel"),
            }))}
            conta={
              <FronteiraDaParte
                reserva={
                  <a
                    className="conta-rodape"
                    href="/ajustes"
                    onClick={(evento) => navegar(evento, "/ajustes")}
                  >
                    Minha conta
                  </a>
                }
              >
                <Rodape
                  endereco="/ajustes"
                  ativo={ajustes}
                  aoAbrir={(evento) => navegar(evento, "/ajustes")}
                />
              </FronteiraDaParte>
            }
          />
        </FronteiraDaParte>
      </ContextoDoMenu.Provider>
      <main id="conteudo" className="conteudo" ref={conteudo}>
        <div className="aviso-estreito" role="status">
          <Icone nome="aviso" tamanho={20} />
          <span>Esta janela é estreita. Você pode continuar.</span>
        </div>
        <AvisosDeDesligamento />
        {atualDesativada && !ajustes && (
          <p className="aviso-desligado" role="status">
            <Icone nome="aviso" tamanho={20} />
            <span>Você desativou {atual.titulo}. Aqui dá para ler, mas não para mudar.</span>
            <Botao variante="texto" onClick={() => navegacao.irPara("/ajustes/areas")}>
              Reativar em Ajustes
            </Botao>
          </p>
        )}
        {endereco === "/primeiro-acesso" && primeiroAcesso ? (
          primeiroAcesso
        ) : ajustes ? (
          <AreasDoMenu.Provider value={areasDoMenu}>
            <Ajustes
              atual={secaoAtual}
              navegar={navegar}
              secoes={secoes}
              semInternet={semInternet}
              blocos={blocosDosAjustes}
            />
          </AreasDoMenu.Provider>
        ) : atual ? (
          <FronteiraDaTela
            key={atual.id}
            titulo={atual.titulo}
            voltar={() => navegacao.irPara("/")}
          >
            <atual.Tela />
          </FronteiraDaTela>
        ) : (
          <h1 tabIndex={-1}>Página não encontrada</h1>
        )}
      </main>
    </div>
  );
}
