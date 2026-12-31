import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha, Dialogo, Icone, PerguntaDeDescarte, Selecao } from "@app/ui";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { mudancaDoPainel } from "../contrato.ts";
import {
  alterarBloco,
  type BlocoNoPerfil,
  blocosDeAreasAtivas,
  blocosVisiveis,
  criarPerfil,
  type EstadoDosPerfis as Estado,
  excluirPerfil,
  ID_DO_DESENHO_NOVO,
  LIMITE_DE_PERFIS,
  moverBloco,
  opcoesDosBlocos,
  ordemDoPanorama,
  type PerfilDoPainel,
  panoramaInicial,
  perfilDeModelo,
  perfisDaPessoa,
  type RegistroDeBloco,
  renomearPerfil,
  restaurarPerfil,
  usarDesenhoNovo,
  visaoGeral,
  voltarParaArrumacao,
} from "../dominio.ts";
import { useAreas } from "./areas.tsx";
import { escreverPerfis as escrever, lerPerfis as ler } from "./perfis-gravados.ts";
import { type Dados, useProfileSync } from "./perfis-rede.ts";
import "./perfis.css";

type Mudanca = "editar" | "selecionar" | "desenho";
type Contexto = {
  panorama: boolean;
  espera: string | null;
  blocos: BlocoNoPerfil[];
  controles: ReactNode;
  /** Para quem abre as janelas de fora dos controles, como a tela de Ajustes. */
  perfil: {
    nome: string;
    disponivel: boolean;
    abrir: (janela: "escolher" | "editar", alvo: HTMLElement) => void;
  };
};
const contexto = createContext<Contexto | null>(null);
export const usePerfisDoPainel = () => useContext(contexto);

/** "Personalizar", no cabeçalho de Ajustes (20-854). */
function BotaoPersonalizar({
  falha,
  precisaReler,
  ocupado,
  tentar,
}: {
  falha: string | null;
  precisaReler: boolean;
  ocupado: boolean;
  tentar: () => void;
}) {
  const perfis = usePerfisDoPainel();
  return (
    <Botao
      className="perfis-personalizar"
      disabled={ocupado || (!perfis?.perfil.disponivel && !falha)}
      title={falha ?? undefined}
      aria-label={falha ? `${falha} ${precisaReler ? "Tentar perfis" : "Personalizar"}` : undefined}
      onClick={(e) => (precisaReler ? tentar() : perfis?.perfil.abrir("editar", e.currentTarget))}
    >
      <Icone nome={falha ? "aviso" : "ajustes"} tamanho={16} />
      {precisaReler ? "Tentar perfis" : "Personalizar"}
    </Botao>
  );
}

/** A primeira linha de Aparência em Ajustes (20-1176). */
export function LinhaDoPerfilDoPainel() {
  const perfis = usePerfisDoPainel();
  if (!perfis) return null;
  return (
    <button
      type="button"
      className="perfis-linha"
      aria-haspopup="dialog"
      disabled={!perfis.perfil.disponivel}
      onClick={(e) => perfis.perfil.abrir("escolher", e.currentTarget)}
    >
      <span>Perfil do painel</span>
      <span className="perfis-linha-valor">
        {perfis.perfil.nome} <Icone nome="avancar" tamanho={17} />
      </span>
    </button>
  );
}

/** Só segura a disposição. O perfil recebido continua disponível, sem outra leitura ou gravação. */
function useColunasProvisorias(
  falhou: boolean,
  dadosValidos: boolean,
  atual: PerfilDoPainel,
  personalizar: RefObject<HTMLButtonElement | null>,
) {
  const { registroDeJanelas } = useCliente();
  const [provisoria, setProvisoria] = useState<PerfilDoPainel | null>(null);
  const foco = useRef<{ bloco: string; rotulo: string | null } | null>(null);
  if (falhou && !dadosValidos && !provisoria) setProvisoria(atual);

  useLayoutEffect(() => {
    if (!provisoria || !dadosValidos) return;
    // Mesmo sem texto, uma janela aberta pertence ao bloco que a troca pode desmontar.
    function aplicar() {
      if (
        document.querySelector("dialog[open]") ||
        registroDeJanelas?.temTexto() ||
        registroDeJanelas?.algumaSegurada()
      )
        return;
      const alvo = document.activeElement;
      if (alvo?.closest(".painel")) {
        const bloco = alvo.closest<HTMLElement>("[data-bloco]")?.dataset.bloco ?? "dia";
        const rotulo = alvo.getAttribute("aria-label") ?? alvo.textContent?.trim() ?? null;
        foco.current = { bloco, rotulo };
      }
      setProvisoria(null);
    }
    // O diálogo devolve o foco no evento close. Deixe o acionador recebê-lo antes da troca.
    let quadro = 0;
    const aoFechar = () => {
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(aplicar);
    };
    const parar = registroDeJanelas?.observar(aoFechar);
    document.addEventListener("close", aoFechar, true);
    aplicar();
    return () => {
      parar?.();
      document.removeEventListener("close", aoFechar, true);
      cancelAnimationFrame(quadro);
    };
  }, [provisoria, dadosValidos, registroDeJanelas]);

  useLayoutEffect(() => {
    if (provisoria) return;
    const anterior = foco.current;
    foco.current = null;
    // Se a ação ficou onde estava ou a pessoa já mudou de foco, não o desvie.
    if (!anterior || document.activeElement !== document.body) return;
    const bloco = document.querySelector(`.painel [data-bloco="${CSS.escape(anterior.bloco)}"]`);
    const acao = anterior.rotulo
      ? bloco?.querySelector<HTMLElement>(`[aria-label="${CSS.escape(anterior.rotulo)}"]`)
      : null;
    acao?.focus();
    if (document.activeElement === document.body) personalizar.current?.focus();
  }, [provisoria, personalizar]);
  return provisoria;
}

/** Só os títulos entram na prévia. Montar os componentes aqui repetiria suas consultas. */
function PreviaDoDesenho({
  perfil,
  registros,
  substitui,
}: {
  perfil: PerfilDoPainel;
  registros: readonly RegistroDeBloco[];
  substitui: boolean;
}) {
  const { desativadas } = useAreas({ relerAoMontar: false });
  const ativos = blocosDeAreasAtivas(registros, desativadas);
  const visiveis = blocosVisiveis(perfil, ativos);
  return (
    <figure className="perfis-previa">
      <figcaption>A arrumação em colunas fica salva. Você pode voltar quando quiser.</figcaption>
      <ol className="perfis-mapa" aria-label="Ordem dos blocos">
        {ordemDoPanorama(visiveis).map((bloco) => (
          <li key={bloco?.id ?? "dia"} data-resumo={bloco?.id ?? "dia"}>
            {bloco
              ? (ativos.find((registro) => registro.id === bloco.id)?.titulo ?? bloco.id)
              : "Seu dia"}
          </li>
        ))}
      </ol>
      <p>Os blocos ocultos continuam ocultos. A largura se ajusta à tela.</p>
      {substitui && <p>Ao confirmar, você substitui os ajustes anteriores do desenho novo.</p>}
    </figure>
  );
}

export function ProvedorDePerfis({
  registros,
  emAjustes = false,
  children,
}: {
  registros: readonly RegistroDeBloco[];
  /** Em Ajustes o cabeçalho leva só "Personalizar"; a escolha do perfil fica em Aparência. */
  emAjustes?: boolean;
  children?: ReactNode;
}) {
  const cliente = useCliente();
  const consulta = useProfileSync();
  const [semPerfilInicial] = useState(!consulta.dados);
  const [inicial, setInicial] = useState(consulta.dados?.state === null);
  const [estado, setEstado] = useState<Estado>(() => {
    // A primeira resposta da web ou a memória da sessão já pode trazer um perfil salvo.
    if (consulta.dados?.state) {
      try {
        return ler(consulta.dados.state);
      } catch {
        // A mesma validação na montagem oferece a releitura e impede gravar por cima.
      }
    }
    const geral = visaoGeral(registros);
    return { selecionado: geral.id, perfis: [geral] };
  });
  const [erro, setErro] = useState<string | null>(null);
  const [conflito, setConflito] = useState<{ pedido: Estado; tipo: Mudanca } | null>(null);
  const referencia = useRef<Dados | undefined>(undefined);
  const [saving, mudarOcupado] = useState(false);
  const ocupado = saving || !!consulta.pending?.sending;
  const ocupadoAtual = useRef(false);
  function setOcupado(valor: boolean) {
    ocupadoAtual.current = valor;
    mudarOcupado(valor);
  }
  const [dadosValidos, setDadosValidos] = useState(false);
  const [janela, setJanela] = useState<"escolher" | "editar" | "previa" | null>(null);
  const [acionador, setAcionador] = useState<HTMLElement | null>(null);
  const [rascunho, mudarRascunho] = useState<PerfilDoPainel | null>(null);
  const rascunhoAtual = useRef<PerfilDoPainel | null>(null);
  const inicialDaJanela = useRef<PerfilDoPainel | null>(null);
  function setRascunho(valor: PerfilDoPainel | null) {
    rascunhoAtual.current = valor;
    mudarRascunho(valor);
  }
  const controleDaJanela = useRef<{ fechar: () => void; salvo: () => void } | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const [criando, setCriando] = useState(false);
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (!consulta.dados) return;
    try {
      const geral = visaoGeral(registros);
      setEstado(
        consulta.dados.state
          ? ler(consulta.dados.state)
          : { selecionado: geral.id, perfis: [geral] },
      );
      setInicial(consulta.dados.state === null);
      setDadosValidos(true);
      setErro(null);
    } catch {
      setDadosValidos(false);
      setErro("Não foi possível abrir os perfis do Painel.");
    }
  }, [consulta.dados, registros]);
  useEffect(() => {
    const atualizar = () => void consulta.revalidar();
    window.addEventListener("perfis-do-painel-atualizados", atualizar);
    return () => window.removeEventListener("perfis-do-painel-atualizados", atualizar);
  }, [consulta.revalidar]);
  useEffect(() => {
    if (!janela) return;
    if (!dialogo.current?.open) dialogo.current?.showModal();
    else titulo.current?.focus();
  }, [janela]);
  const escolhido =
    estado.perfis.find((perfil) => perfil.id === estado.selecionado) ?? estado.perfis[0];
  if (!escolhido) throw new Error("Nenhum perfil no Painel.");
  // Com o tipo dito, a certeza vale também dentro das funções declaradas abaixo.
  const atual: PerfilDoPainel = inicial ? panoramaInicial(escolhido) : escolhido;
  const panorama = inicial || atual.id === ID_DO_DESENHO_NOVO;
  const pessoais = perfisDaPessoa(estado.perfis);
  const reservado = rascunho?.id === ID_DO_DESENHO_NOVO;
  const cheio = estado.perfis.length >= LIMITE_DE_PERFIS;
  const semEspaco = pessoais.length >= LIMITE_DE_PERFIS;
  const rotulo =
    janela === "escolher"
      ? "Perfis do painel"
      : janela === "previa"
        ? "Prévia do desenho novo"
        : "Personalizar painel";
  const sujo =
    janela === "editar" &&
    rascunho !== null &&
    JSON.stringify(rascunho) !== JSON.stringify(inicialDaJanela.current);

  async function salvar(proximo: Estado, tipo: Mudanca = "editar", confirmado = false) {
    const anterior = consulta.ler();
    if (!anterior || !dadosValidos || ocupadoAtual.current || consulta.pending?.sending)
      return false;
    if (!confirmado && (conflito || anterior.conflito || consulta.pending?.remote)) return false;
    // A confirmação da fila do Mac avança a versão sem mudar a escolha já vista.
    // Compare o registro inteiro e envie a versão mais recente, inclusive após a volta do foco.
    if (!confirmado && referencia.current && referencia.current.state !== anterior.state) {
      setConflito({ pedido: proximo, tipo });
      return false;
    }
    const state = escrever(proximo);
    if (!mudancaDoPainel.safeParse({ state }).success) {
      setConflito(null);
      setErro("Não há espaço para essa alteração. Revise os perfis e tente de novo.");
      return false;
    }
    if (consulta.defer(anterior, state)) {
      registrar(anterior.version, true);
      return true;
    }
    const operacao = consulta.operation(anterior, state);
    setOcupado(true);
    setErro(null);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied") {
        if (recibo.result === "conflict") setConflito({ pedido: proximo, tipo });
        await consulta.revalidar();
        if (recibo.result !== "conflict")
          setErro(recibo.message ?? "Não foi possível salvar os perfis.");
        return false;
      }
      registrar(recibo.version ?? anterior.version);
      return true;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) {
        registrar(anterior.version);
        return true;
      }
      if (
        falha instanceof FalhaDeDados &&
        falha.codigo === "sem_resposta" &&
        consulta.defer(anterior, state, operacao)
      ) {
        registrar(anterior.version, true);
        return true;
      }
      if (falha instanceof FalhaDeDados && falha.codigo === "conflito") {
        setConflito({ pedido: proximo, tipo });
        await consulta.revalidar();
      } else setErro("Não foi possível salvar os perfis. Tente novamente.");
      return false;
    } finally {
      setOcupado(false);
    }

    function registrar(version: number, pending = false) {
      const dados = { version, state };
      referencia.current = dados;
      setInicial(false);
      setEstado(proximo);
      if (!pending) consulta.alterar(() => dados);
    }
  }
  function abrir(qual: "escolher" | "editar", alvo: HTMLElement) {
    referencia.current = consulta.ler();
    setAcionador(alvo);
    setAnuncio("");
    setCriando(false);
    setErro(null);
    inicialDaJanela.current = structuredClone(atual);
    setRascunho(structuredClone(atual));
    setJanela(qual);
  }
  function fechar(forcar = false) {
    if (forcar) controleDaJanela.current?.salvo();
    else controleDaJanela.current?.fechar();
  }
  function finalizarJanela() {
    setJanela(null);
    setRascunho(null);
    setConflito(null);
    setErro(null);
  }
  async function escolher(id: string) {
    if (
      (!inicial && id === estado.selecionado) ||
      (await salvar({ ...estado, selecionado: id }, "selecionar"))
    )
      fechar(true);
  }
  function mostrarLista() {
    referencia.current = consulta.ler();
    setConflito(null);
    setErro(null);
    setJanela("escolher");
  }
  async function voltar() {
    const anterior = voltarParaArrumacao(estado);
    if (!anterior) mostrarLista();
    else if (await salvar(anterior, "selecionar")) fechar(true);
  }
  async function usar(perfil: PerfilDoPainel) {
    const proximo = usarDesenhoNovo({ ...estado, selecionado: perfil.id }, perfil.blocos);
    if (!proximo) return mostrarLista();
    if (await salvar(proximo, "desenho")) fechar(true);
  }
  async function gravarPerfil(perfil: PerfilDoPainel) {
    if (inicial && perfil.nome === atual.nome) {
      if (!sujo) fechar(true);
      else await usar(perfil);
      return;
    }
    if (
      await salvar(
        {
          ...estado,
          perfis: estado.perfis.map((item) => (item.id === perfil.id ? perfil : item)),
        },
        perfil.id === ID_DO_DESENHO_NOVO ? "desenho" : "editar",
      )
    )
      fechar(true);
  }
  async function novo(modelo: "trabalho" | "faculdade" | "copiar") {
    if (cheio) return;
    const id = cliente.ids.novo();
    const perfil =
      modelo === "copiar"
        ? criarPerfil(id, `${[...atual.nome].slice(0, 72).join("")} (cópia)`, atual)
        : perfilDeModelo(id, modelo, registros);
    const proximo = { selecionado: id, perfis: [...estado.perfis, perfil] };
    if (await salvar(proximo)) {
      inicialDaJanela.current = structuredClone(perfil);
      setRascunho(perfil);
      setJanela("editar");
      setCriando(false);
      setAnuncio(`Perfil ${perfil.nome} criado.`);
    }
  }
  async function resolverConflito(escolha: "meu" | "outro") {
    if (ocupadoAtual.current) return;
    const porta = cliente.dados as typeof cliente.dados & {
      resolverConflitoPainel?: (escolha: "meu" | "outro") => Promise<void>;
    };
    try {
      if (consulta.pending?.remote) {
        consulta.resolve(escolha);
        if (sujo) return;
      } else if (consulta.dados?.conflito && porta.resolverConflitoPainel) {
        setOcupado(true);
        await porta.resolverConflitoPainel(escolha);
        await consulta.revalidar();
        if (sujo) return;
      } else if (conflito && escolha === "meu") {
        // Reaplique só a escolha sobre a versão atual. Uma troca não substitui os
        // perfis que a pessoa criou ou editou em outro aparelho.
        const { pedido, tipo } = conflito;
        let proximo = pedido;
        if (tipo === "selecionar") {
          if (!pessoais.some((item) => item.id === pedido.selecionado)) return mostrarLista();
          proximo = { ...estado, selecionado: pedido.selecionado };
        } else if (tipo === "desenho") {
          if (semEspaco) {
            setConflito(null);
            setErro("Exclua um dos 50 perfis para usar o desenho novo.");
            return;
          }
          const desenho = pedido.perfis.find((item) => item.id === ID_DO_DESENHO_NOVO);
          const origem = voltarParaArrumacao(pedido);
          if (!desenho || !origem || !pessoais.some((item) => item.id === origem.selecionado))
            return mostrarLista();
          proximo = { selecionado: desenho.id, perfis: [...pessoais, desenho] };
        }
        if (!(await salvar(proximo, tipo, true))) return;
      }
      setConflito(null);
      setErro(null);
      fechar(true);
    } catch {
      setErro("Não foi possível resolver o conflito. Tente novamente.");
    } finally {
      setOcupado(false);
    }
  }
  const avisoDeConflito = (conflito || consulta.dados?.conflito || consulta.pending?.remote) && (
    <div role="alert" className="perfis-conflito">
      <p>O Painel mudou em outro aparelho. Escolha qual versão manter.</p>
      {erro && <p>{erro}</p>}
      <Botao variante="contorno" disabled={ocupado} onClick={() => void resolverConflito("meu")}>
        Usar minha versão
      </Botao>
      <Botao variante="contorno" disabled={ocupado} onClick={() => void resolverConflito("outro")}>
        Usar versão atual
      </Botao>
    </div>
  );
  const pendingNotice =
    !avisoDeConflito &&
    consulta.pending &&
    (consulta.pending.failed ? (
      <div className="perfis-conflito" role="alert">
        <p>Perfis ainda não enviados.</p>
        <Botao variante="contorno" onClick={() => void consulta.send()}>
          Tentar novamente
        </Botao>
      </div>
    ) : (
      <span className="perfis-espera" role="status">
        {consulta.pending.sending ? "Enviando perfis…" : "Aguardando conexão"}
      </span>
    ));
  const falhaDaLeitura = consulta.erro
    ? consulta.erro instanceof FalhaDeDados && consulta.erro.codigo === "sem_permissao"
      ? "Você não tem permissão para abrir os perfis."
      : "Não foi possível carregar os perfis."
    : !dadosValidos && erro
      ? erro
      : null;
  const mensagemForaDaJanela =
    !janela && !conflito && !consulta.dados?.conflito ? (falhaDaLeitura ?? erro) : null;
  // Na primeira leitura, espere o efeito aplicar a ordem salva antes de montar os blocos.
  // Se a ordem veio no HTML ou da memória da sessão, a releitura não interrompe o uso.
  const personalizar = useRef<HTMLButtonElement>(null);
  const provisoria = useColunasProvisorias(
    !emAjustes && !!falhaDaLeitura,
    dadosValidos,
    atual,
    personalizar,
  );
  const aguardando = !falhaDaLeitura && !provisoria && semPerfilInicial && !dadosValidos;
  const lendo = !falhaDaLeitura && (!consulta.dados || !dadosValidos);
  const espera = aguardando
    ? consulta.demorado
      ? "Os perfis estão demorando para carregar."
      : "Carregando perfis…"
    : null;
  const controles = (
    <>
      {!janela && (avisoDeConflito || pendingNotice)}
      {emAjustes ? (
        <BotaoPersonalizar
          falha={mensagemForaDaJanela}
          precisaReler={Boolean(falhaDaLeitura)}
          ocupado={ocupado}
          tentar={consulta.tentarDeNovo}
        />
      ) : (
        <div className="perfis-controles">
          <Botao
            variante="suave"
            disabled={ocupado || (lendo && !provisoria)}
            aria-disabled={lendo && !!provisoria}
            onClick={(e) => {
              if (falhaDaLeitura) consulta.tentarDeNovo();
              else abrir("escolher", e.currentTarget);
            }}
            title={mensagemForaDaJanela ?? undefined}
            aria-label={
              mensagemForaDaJanela
                ? `${mensagemForaDaJanela} ${falhaDaLeitura ? "Tentar novamente" : "Escolher perfil"}`
                : `Escolher perfil: ${atual.nome}`
            }
          >
            <Icone nome={mensagemForaDaJanela ? "aviso" : "perfis"} tamanho={16} />{" "}
            <span>{falhaDaLeitura ? "Tentar perfis" : atual.nome}</span>{" "}
            <Icone nome="detalhe" tamanho={14} />
          </Botao>
          <Botao
            ref={personalizar}
            variante="suave"
            disabled={!consulta.dados || !dadosValidos || ocupado}
            onClick={(e) => abrir("editar", e.currentTarget)}
            aria-label="Personalizar painel"
          >
            <Icone nome="aparencia" tamanho={16} />
          </Botao>
        </div>
      )}
      {mensagemForaDaJanela && (
        <span role="alert" className="leitor">
          {mensagemForaDaJanela}
        </span>
      )}
      {emAjustes && espera && (
        <span role="status" className="leitor">
          {espera}
        </span>
      )}
      {janela && (
        <JanelaDePerfil
          dialogo={dialogo}
          acionador={acionador}
          rotulo={rotulo}
          controle={controleDaJanela}
          ocupado={() => ocupadoAtual.current}
          mudou={() => {
            const atual = rascunhoAtual.current;
            if (janela !== "editar" || !atual) return false;
            const nome =
              dialogo.current?.querySelector<HTMLInputElement>('input[maxlength="80"]')?.value ??
              atual.nome;
            return JSON.stringify({ ...atual, nome }) !== JSON.stringify(inicialDaJanela.current);
          }}
          aoFechar={finalizarJanela}
        >
          <header>
            <h2 ref={titulo} tabIndex={-1}>
              {rotulo}
            </h2>
            <Botao
              variante="texto"
              className="botao-icone dialogo-fechar"
              onClick={() => fechar()}
              aria-label="Fechar"
            >
              <Icone nome="fechar" tamanho={18} />
            </Botao>
          </header>
          {janela === "previa" && rascunho ? (
            <>
              <PreviaDoDesenho
                perfil={rascunho}
                registros={registros}
                substitui={pessoais.length !== estado.perfis.length}
              />
              <div className="perfis-rodape">
                <Botao variante="contorno" disabled={ocupado} onClick={() => fechar()}>
                  Cancelar
                </Botao>
                <Botao disabled={ocupado || !!avisoDeConflito} onClick={() => void usar(rascunho)}>
                  Usar o desenho novo
                </Botao>
              </div>
            </>
          ) : janela === "escolher" ? (
            <>
              {pessoais.length === 0 ? (
                <>
                  <p>Você ainda não tem um perfil em colunas.</p>
                  <Botao disabled={ocupado} onClick={() => void novo("copiar")}>
                    Criar uma cópia em colunas
                  </Botao>
                </>
              ) : (
                <p>
                  {panorama
                    ? "Escolha um perfil para usar em colunas."
                    : "Cada perfil mantém seus próprios resumos."}
                </p>
              )}
              <ul className="perfis-lista">
                {pessoais.map((perfil) => (
                  <li key={perfil.id}>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => void escolher(perfil.id)}
                    >
                      <Icone
                        nome={
                          perfil.nome === "Trabalho"
                            ? "tarefas"
                            : perfil.nome === "Faculdade"
                              ? "capelo"
                              : "painel"
                        }
                        tamanho={19}
                      />
                      <span className="perfis-nome">{perfil.nome}</span>
                      {!panorama && perfil.id === estado.selecionado && <span>Atual</span>}
                      <Icone nome="avancar" tamanho={17} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            rascunho && (
              <>
                <div className="perfis-desenho">
                  {panorama ? (
                    <Botao
                      variante="suave"
                      disabled={ocupado || sujo}
                      onClick={() => void voltar()}
                    >
                      Voltar à minha arrumação
                    </Botao>
                  ) : (
                    <Botao
                      variante="suave"
                      disabled={ocupado || sujo || semEspaco}
                      onClick={() => setJanela("previa")}
                    >
                      Usar o desenho novo
                    </Botao>
                  )}
                  <Botao
                    variante="contorno"
                    disabled={ocupado || sujo || cheio}
                    aria-expanded={criando}
                    onClick={() => setCriando(!criando)}
                  >
                    Novo perfil
                  </Botao>
                </div>
                {cheio && (
                  <p>
                    {semEspaco
                      ? "Exclua um dos 50 perfis para usar o desenho novo."
                      : "O limite de 50 perfis inclui o desenho novo."}
                  </p>
                )}
                {panorama && <p>Para escolher a largura dos blocos, use um perfil em colunas.</p>}
                {criando && (
                  // biome-ignore lint/a11y/useSemanticElements: o fieldset traria a moldura do navegador.
                  <div className="perfis-comecar" role="group" aria-labelledby="perfis-comecar">
                    <span id="perfis-comecar">Começar com</span>
                    {panorama && <span>O novo perfil abre em colunas.</span>}
                    <Botao
                      variante="contorno"
                      disabled={ocupado || sujo}
                      onClick={() => void novo("trabalho")}
                    >
                      Trabalho
                    </Botao>
                    <Botao
                      variante="contorno"
                      disabled={ocupado || sujo}
                      onClick={() => void novo("faculdade")}
                    >
                      Faculdade
                    </Botao>
                    <Botao
                      variante="contorno"
                      disabled={ocupado || sujo}
                      onClick={() => void novo("copiar")}
                    >
                      Copiar o atual
                    </Botao>
                  </div>
                )}
                {!reservado && (
                  <Campo
                    id="perfis-nome-do-perfil"
                    rotulo="Nome do perfil"
                    value={rascunho.nome}
                    maxLength={80}
                    onChange={(e) => setRascunho({ ...rascunho, nome: e.currentTarget.value })}
                  />
                )}
                <h3>Blocos</h3>
                <ol className="perfis-blocos">
                  {opcoesDosBlocos(rascunho, registros).map((bloco) => (
                    <li key={bloco.id}>
                      <strong>
                        {registros.find((registro) => registro.id === bloco.id)?.titulo ?? bloco.id}
                      </strong>
                      {!bloco.disponivel ? (
                        <span>Indisponível</span>
                      ) : (
                        <>
                          <Selecao
                            rotulo="Mostrar"
                            superficie="janela"
                            checked={bloco.visivel}
                            onChange={(e) =>
                              setRascunho(
                                alterarBloco(rascunho, registros, bloco.id, {
                                  visivel: e.currentTarget.checked,
                                }),
                              )
                            }
                          />
                          {!panorama && (
                            <CampoEscolha
                              id={`perfis-tamanho-${bloco.id}`}
                              rotulo="Tamanho"
                              variante="linha"
                              value={bloco.tamanho}
                              onChange={(e) =>
                                setRascunho(
                                  alterarBloco(rascunho, registros, bloco.id, {
                                    tamanho: e.currentTarget.value as "larga" | "estreita",
                                  }),
                                )
                              }
                            >
                              <option value="larga">Largo</option>
                              <option value="estreita">Estreito</option>
                            </CampoEscolha>
                          )}
                          {(["subir", "descer"] as const).map((direcao) => (
                            <Botao
                              key={direcao}
                              variante="texto"
                              aria-label={`${direcao === "subir" ? "Subir" : "Descer"} ${registros.find((registro) => registro.id === bloco.id)?.titulo ?? bloco.id}`}
                              onClick={() => {
                                const novoPerfil = moverBloco(
                                  rascunho,
                                  registros,
                                  bloco.id,
                                  direcao,
                                );
                                setRascunho(novoPerfil);
                                const posicao =
                                  novoPerfil.blocos.findIndex((item) => item.id === bloco.id) + 1;
                                setAnuncio(`${bloco.id} na posição ${posicao}.`);
                              }}
                            >
                              {direcao === "subir" ? "Subir" : "Descer"}
                            </Botao>
                          ))}
                        </>
                      )}
                    </li>
                  ))}
                </ol>
                <p className="perfis-anuncio" role="status" aria-live="polite">
                  {anuncio}
                </p>
                {inicial && rascunho.nome.trim() !== atual.nome && (
                  <p>Ao salvar o novo nome, o perfil abre em colunas.</p>
                )}
                <div className="perfis-rodape">
                  {!reservado && (
                    <Botao
                      variante="contorno"
                      disabled={ocupado}
                      onClick={() => setRascunho(restaurarPerfil(rascunho))}
                    >
                      Restaurar
                    </Botao>
                  )}
                  <Botao
                    variante="contorno"
                    disabled={ocupado || sujo || cheio}
                    onClick={() => void novo("copiar")}
                  >
                    {panorama ? "Duplicar em colunas" : "Duplicar"}
                  </Botao>
                  {!reservado && (
                    <Botao
                      variante="contorno"
                      disabled={ocupado || sujo || pessoais.length <= 1}
                      onClick={() => {
                        const resultado = excluirPerfil(
                          estado.perfis,
                          rascunho.id,
                          estado.selecionado,
                        );
                        if (resultado.situacao === "excluido")
                          void salvar({
                            perfis: resultado.perfis,
                            selecionado: resultado.selecionado,
                          }).then((feito) => {
                            if (feito) fechar(true);
                          });
                      }}
                    >
                      Excluir
                    </Botao>
                  )}
                  <Botao
                    disabled={ocupado || !rascunho.nome.trim() || !!avisoDeConflito}
                    onClick={() => {
                      try {
                        void gravarPerfil(renomearPerfil(rascunho, rascunho.nome));
                      } catch {
                        setErro("Informe um nome válido.");
                      }
                    }}
                  >
                    Salvar
                  </Botao>
                </div>
                {sujo && <p>Salve ou descarte as alterações antes de trocar de perfil.</p>}
                {!reservado && pessoais.length === 1 && (
                  <p>O último perfil não pode ser excluído.</p>
                )}
              </>
            )
          )}
          {avisoDeConflito}
          {!avisoDeConflito && (erro ? <p role="alert">{erro}</p> : pendingNotice)}
        </JanelaDePerfil>
      )}
    </>
  );
  return (
    <contexto.Provider
      value={{
        panorama: !provisoria && panorama,
        espera,
        blocos: blocosVisiveis(provisoria ?? atual, registros),
        controles,
        perfil: {
          nome: atual.nome,
          disponivel: !!consulta.dados && dadosValidos && !ocupado,
          abrir,
        },
      }}
    >
      {children}
    </contexto.Provider>
  );
}

function JanelaDePerfil({
  dialogo,
  acionador,
  rotulo,
  controle,
  ocupado,
  mudou,
  aoFechar,
  children,
}: {
  dialogo: RefObject<HTMLDialogElement | null>;
  acionador: HTMLElement | null;
  rotulo: string;
  controle: { current: { fechar: () => void; salvo: () => void } | null };
  ocupado: () => boolean;
  mudou: () => boolean;
  aoFechar: () => void;
  children: ReactNode;
}) {
  const janela = useJanelaComRascunho({ dialogoRef: dialogo, ocupado, mudou, aoFechar });
  useLayoutEffect(() => {
    controle.current = janela;
    return () => {
      controle.current = null;
    };
  }, [controle, janela]);
  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      aria-label={rotulo}
      className="perfis-janela"
      onCancel={(evento) => {
        evento.preventDefault();
        janela.fechar();
      }}
      onClose={janela.finalizar}
    >
      {janela.perguntando && (
        <PerguntaDeDescarte
          continuarRef={janela.continuarRef}
          continuar={janela.continuar}
          descartar={janela.descartar}
        />
      )}
      <div className="perfis-conteudo" hidden={janela.perguntando}>
        {children}
      </div>
    </Dialogo>
  );
}
