import { criarOperacao, FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { useCliente, useConsulta, useJanelaComRascunho } from "@app/cliente/interface";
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
import {
  alterarBloco,
  type BlocoNoPerfil,
  blocosVisiveis,
  criarPerfil,
  excluirPerfil,
  ID_DO_ESTADO_DO_PAINEL,
  moverBloco,
  opcoesDosBlocos,
  type PerfilDoPainel,
  perfilDeModelo,
  type RegistroDeBloco,
  renomearPerfil,
  restaurarPerfil,
  visaoGeral,
} from "../dominio.ts";
import {
  type EstadoDosPerfis as Estado,
  escreverPerfis as escrever,
  lerPerfis as ler,
} from "./perfis-gravados.ts";
import "./perfis.css";

type Dados = { version: number; state: string | null; conflito?: { outro: string | null } };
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
  const consulta = useConsulta<Dados>("perfisDoPainel", { mudaComDia: false });
  const [semPerfilInicial] = useState(!consulta.dados);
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
  const [conflito, setConflito] = useState<Estado | null>(null);
  const [ocupado, mudarOcupado] = useState(false);
  const ocupadoAtual = useRef(false);
  function setOcupado(valor: boolean) {
    ocupadoAtual.current = valor;
    mudarOcupado(valor);
  }
  const [dadosValidos, setDadosValidos] = useState(false);
  const [janela, setJanela] = useState<"escolher" | "editar" | null>(null);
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
  useLayoutEffect(() => {
    if (!consulta.dados) return;
    try {
      const geral = visaoGeral(registros);
      setEstado(
        consulta.dados.state
          ? ler(consulta.dados.state)
          : { selecionado: geral.id, perfis: [geral] },
      );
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
    if (janela) dialogo.current?.showModal();
  }, [janela]);
  const escolhido =
    estado.perfis.find((perfil) => perfil.id === estado.selecionado) ?? estado.perfis[0];
  if (!escolhido) throw new Error("Nenhum perfil no Painel.");
  // Com o tipo dito, a certeza vale também dentro das funções declaradas abaixo.
  const atual: PerfilDoPainel = escolhido;
  const sujo =
    janela === "editar" && rascunho !== null && JSON.stringify(rascunho) !== JSON.stringify(atual);

  async function salvar(proximo: Estado): Promise<boolean> {
    if (!consulta.dados || !dadosValidos || ocupadoAtual.current) return false;
    const anterior = consulta.dados;
    const state = escrever(proximo);
    const operacao = criarOperacao(
      {
        command: "mudarPainel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        observed_version: anterior.version,
        changes: { state: { seen: anterior.state, next: state } },
      },
      cliente,
    );
    setOcupado(true);
    setErro(null);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied") {
        if (recibo.result === "conflict") setConflito(proximo);
        setErro(
          recibo.result === "conflict"
            ? "Este perfil mudou em outro aparelho. Confira antes de salvar."
            : (recibo.message ?? "Não foi possível salvar os perfis."),
        );
        await consulta.revalidar();
        return false;
      }
      setEstado(proximo);
      consulta.alterar(() => ({ version: recibo.version ?? anterior.version, state }));
      return true;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) {
        setEstado(proximo);
        consulta.alterar(() => ({ version: anterior.version, state }));
        return true;
      }
      if (falha instanceof FalhaDeDados && falha.codigo === "conflito") {
        await consulta.revalidar();
        setErro("Este perfil mudou em outro aparelho. Escolha o que manter.");
      } else setErro("Não foi possível salvar os perfis. Tente novamente.");
      return false;
    } finally {
      setOcupado(false);
    }
  }
  function abrir(qual: "escolher" | "editar", alvo: HTMLElement) {
    setAcionador(alvo);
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
  }
  async function escolher(id: string) {
    if (id === estado.selecionado || (await salvar({ ...estado, selecionado: id }))) fechar(true);
  }
  async function gravarPerfil(perfil: PerfilDoPainel) {
    if (
      await salvar({
        ...estado,
        perfis: estado.perfis.map((item) => (item.id === perfil.id ? perfil : item)),
      })
    )
      fechar(true);
  }
  async function novo(modelo: "trabalho" | "faculdade" | "copiar") {
    const id = cliente.ids.novo();
    const perfil =
      modelo === "copiar"
        ? criarPerfil(id, `${atual.nome} (cópia)`, atual)
        : perfilDeModelo(id, modelo, registros);
    const proximo = { selecionado: id, perfis: [...estado.perfis, perfil] };
    if (await salvar(proximo)) {
      inicialDaJanela.current = structuredClone(perfil);
      setRascunho(perfil);
      setCriando(false);
      setAnuncio(`Perfil ${perfil.nome} criado.`);
    }
  }
  async function resolverConflito(escolha: "meu" | "outro") {
    const porta = cliente.dados as typeof cliente.dados & {
      resolverConflitoPainel?: (escolha: "meu" | "outro") => Promise<void>;
    };
    try {
      if (consulta.dados?.conflito && porta.resolverConflitoPainel) {
        await porta.resolverConflitoPainel(escolha);
        await consulta.revalidar();
      } else if (conflito && escolha === "meu") {
        if (!(await salvar(conflito))) return;
      }
      setConflito(null);
      setErro(null);
      fechar(true);
    } catch {
      setErro("Não foi possível resolver o conflito. Tente novamente.");
    }
  }
  const avisoDeConflito = (conflito || consulta.dados?.conflito) && (
    <div role="alert" className="perfis-conflito">
      <p>O Painel mudou em outro aparelho. Escolha qual versão manter.</p>
      <Botao variante="contorno" onClick={() => void resolverConflito("meu")}>
        Usar minha versão
      </Botao>
      <Botao variante="contorno" onClick={() => void resolverConflito("outro")}>
        Usar versão atual
      </Botao>
    </div>
  );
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
      {!janela && avisoDeConflito}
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
          rotulo={janela === "escolher" ? "Perfis do painel" : "Personalizar painel"}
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
            <h2>{janela === "escolher" ? "Perfis do painel" : "Personalizar painel"}</h2>
            <Botao
              variante="texto"
              className="botao-icone dialogo-fechar"
              onClick={() => fechar()}
              aria-label="Fechar"
            >
              <Icone nome="fechar" tamanho={18} />
            </Botao>
          </header>
          {janela === "escolher" ? (
            <>
              <p>Cada perfil mantém seus próprios resumos.</p>
              <ul className="perfis-lista">
                {estado.perfis.map((perfil) => (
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
                      {perfil.id === estado.selecionado && <span>Atual</span>}
                      <Icone nome="avancar" tamanho={17} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            rascunho && (
              <>
                <Botao
                  variante="contorno"
                  disabled={ocupado || sujo || estado.perfis.length >= 50}
                  aria-expanded={criando}
                  onClick={() => setCriando(!criando)}
                >
                  Novo perfil
                </Botao>
                {criando && (
                  // biome-ignore lint/a11y/useSemanticElements: o fieldset traria a moldura do navegador.
                  <div className="perfis-comecar" role="group" aria-labelledby="perfis-comecar">
                    <span id="perfis-comecar">Começar com</span>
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
                <Campo
                  id="perfis-nome-do-perfil"
                  rotulo="Nome do perfil"
                  value={rascunho.nome}
                  maxLength={80}
                  onChange={(e) => setRascunho({ ...rascunho, nome: e.currentTarget.value })}
                />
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
                <div className="perfis-rodape">
                  <Botao
                    variante="contorno"
                    disabled={ocupado}
                    onClick={() => setRascunho(restaurarPerfil(rascunho))}
                  >
                    Restaurar
                  </Botao>
                  <Botao
                    variante="contorno"
                    disabled={ocupado || sujo}
                    onClick={() => void novo("copiar")}
                  >
                    Duplicar
                  </Botao>
                  <Botao
                    variante="contorno"
                    disabled={ocupado || sujo || estado.perfis.length === 1}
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
                  <Botao
                    disabled={ocupado || !rascunho.nome.trim()}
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
                {sujo && (
                  <p>
                    Salve ou descarte as alterações antes de criar, duplicar ou excluir um perfil.
                  </p>
                )}
                {estado.perfis.length === 1 && <p>O último perfil não pode ser excluído.</p>}
              </>
            )
          )}
          {avisoDeConflito}
          {erro && !conflito && !consulta.dados?.conflito && <p role="alert">{erro}</p>}
        </JanelaDePerfil>
      )}
    </>
  );
  return (
    <contexto.Provider
      value={{
        // O panorama só substitui a disposição inicial. Nunca regrava o perfil.
        panorama: !provisoria && consulta.dados?.state === null,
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
