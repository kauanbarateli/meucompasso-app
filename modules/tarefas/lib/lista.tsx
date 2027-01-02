"use client";

import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import {
  type PortaDeNavegacao,
  substituirEndereco,
  useCliente,
  useJanelaAberta,
  useProtegerRascunho,
} from "@app/cliente/interface";
import { executarLote, type TrabalhoDeLote } from "@app/cliente/lote";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Botao,
  CampoEscolha,
  Esqueleto,
  Grupo,
  Icone,
  Selecao,
  useAdotarCampo,
  useCliqueAntesDaCarga,
} from "@app/ui";
import { ConfirmarExclusao } from "@app/ui/confirmar-exclusao";
import { MenuDeContexto } from "@app/ui/menu-de-contexto";
import { BarraDeLote, contagemDoLote, useSelecaoMultipla } from "@app/ui/selecao-multipla";
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  agruparTarefas,
  type ColunaDoQuadro,
  colunaDoQuadro,
  type MovimentoDoQuadro,
  ordenarColunaDoQuadro,
  planejarOrdemNoQuadro,
  situacaoDoMovimento,
  type Tarefa,
  type TarefaDoDia,
  type TarefasDeHoje,
  transicaoDaTarefa,
} from "../dominio.ts";
import {
  type AcaoRegistradaDaBarra,
  type AcaoRegistradaDaTarefa,
  type ColunaRegistradaDaTarefa,
  LimiteDaAcaoRegistrada,
} from "./acoes-registradas.tsx";
import { AvisoDaOrigem } from "./aviso-de-origem.tsx";
import { Detalhe } from "./detalhe.tsx";
import { DetalheDeOrigem } from "./detalhe-origem.tsx";
import type { EscritaDeTarefasNoPainel } from "./escrita-local.ts";
import { ConfirmarEsvaziamento } from "./esvaziar.tsx";
import { MovimentoConflito, MovimentoRecusado, Quadro } from "./quadro.tsx";
import { useSemConta } from "./sem-conta.tsx";
import { type Acao, acoes, acoesDisponiveis, nomesDasSituacoes } from "./situacoes.ts";
import "./lista.css";

const grupos: Record<string, string> = {
  atrasadas: "Atrasadas",
  hoje: "Hoje",
  proximas: "Próximas",
  sem_data: "Sem data",
  concluidas_antes: "Concluídas antes",
  cancelled: "Canceladas",
  deleted: "Excluídas",
};
const periodos = [
  ["", "Todas"],
  ["hoje", "Hoje"],
  ["proximas", "Próximas"],
  ["done", "Concluídas"],
] as const;
type FocusRequest = { id: string; generation: number };
type Conclusao = { antes: Tarefa; depois: Tarefa; movimento?: MovimentoDoQuadro };

const diaCurto = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});

function prazoCurto(tarefa: Tarefa, hoje: string) {
  if (!tarefa.due_on) return "Sem data";
  if (tarefa.due_on === hoje) return tarefa.due_time || "Hoje";
  const data = diaCurto
    .format(new Date(`${tarefa.due_on}T00:00:00Z`))
    .replace(" de ", " ")
    .replace(".", "");
  return tarefa.due_on.slice(0, 4) === hoje.slice(0, 4)
    ? data
    : `${data} ${tarefa.due_on.slice(0, 4)}`;
}

const escreverDia = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  timeZone: "UTC",
  day: "numeric",
  month: "long",
});

const textoDaData = (tarefa: Tarefa, hoje: string, atrasada: boolean) => {
  if (!tarefa.due_on) return "Sem data";
  const texto =
    tarefa.due_on === hoje
      ? "Hoje"
      : new Intl.DateTimeFormat("pt-BR", {
          timeZone: "UTC",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
        }).format(new Date(`${tarefa.due_on}T00:00:00Z`));
  return `${atrasada ? "Atrasada · " : ""}${texto}${tarefa.due_time ? ` às ${tarefa.due_time}` : ""}`;
};
const lerParametro = (nome: string) => new URLSearchParams(location.search).get(nome);
const alterarEndereco = (navegacao: PortaDeNavegacao, nome: string, valor: string | null) => {
  const url = new URL(location.href);
  if (valor) url.searchParams.set(nome, valor);
  else url.searchParams.delete(nome);
  substituirEndereco(navegacao, url);
};

const SEM_VALOR = () => "";
const useSemColuna = () => SEM_VALOR;
const SEM_DESENHO = () => null;
const useSemMiniatura = () => SEM_DESENHO;

export type AcoesDaOrigem = (
  tarefa: Tarefa,
  aoMudar: () => void,
  /** Presente quando o cartão foi levado para outra coluna do Quadro. */
  destino?: { coluna: ColunaDoQuadro; aoFechar: () => void },
) => ReactNode;

function BotaoDeVisao({
  modo,
  ativa,
  escolher,
}: {
  modo: "lista" | "quadro";
  ativa: boolean;
  escolher: () => void;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botao, `visao-${modo}`);
  return (
    <Botao
      ref={botao}
      {...antesDaCarga}
      variante="texto"
      aria-pressed={ativa}
      data-comando={ativa ? undefined : "tarefas.alternar"}
      onClick={escolher}
    >
      <Icone nome={modo === "lista" ? "lista-simples" : "painel"} tamanho={16} />
      {modo === "lista" ? "Lista" : "Quadro"}
    </Botao>
  );
}

export function resumoDeHoje(feitas: number, total: number) {
  return `${feitas} de ${total} ${total === 1 ? "concluída" : "concluídas"}`;
}

export function ListaDeTarefas({
  vinculada,
  acoesExtras,
  acoesDaBarra,
  colunaExtra,
  hoje,
  erroDoDia,
  relerDia,
  mostrar,
  relerHoje,
  criar,
  criada,
  retorno,
  somenteLeitura = false,
  escritaLocal,
  motivoIndisponivel,
  avisoDoEnvio,
  observarAlteracoes,
  acoesDaOrigem,
}: {
  vinculada?: { id: string; aoFechar: () => void } | undefined;
  /** O que a origem de uma tarefa externa deixa fazer no detalhe dela. */
  acoesDaOrigem?: AcoesDaOrigem | undefined;
  avisoDoEnvio?: ((tarefa: Tarefa) => ReactNode) | undefined;
  observarAlteracoes?: ((ouvir: () => void) => () => void) | undefined;
  acoesExtras?: readonly AcaoRegistradaDaTarefa[] | undefined;
  acoesDaBarra?: readonly AcaoRegistradaDaBarra[] | undefined;
  /** Fixa enquanto a tela existir: o `useValor` dela é um hook. */
  colunaExtra?: ColunaRegistradaDaTarefa | undefined;
  hoje: TarefasDeHoje | null;
  erroDoDia: Error | null;
  relerDia: () => void;
  mostrar: (tarefa: TarefaDoDia) => void;
  relerHoje: () => Promise<void>;
  criar: (evento: MouseEvent<HTMLButtonElement>) => void;
  criada: Tarefa | null;
  retorno: RefObject<HTMLButtonElement | null>;
  somenteLeitura?: boolean;
  escritaLocal?: EscritaDeTarefasNoPainel | undefined;
  motivoIndisponivel?: string | undefined;
}) {
  const { dados: porta, ids, relogio, navegacao } = useCliente();
  const semConta = useSemConta();
  const podeEscreverLocal = somenteLeitura && Boolean(escritaLocal?.alterarLocal);
  const bloqueada = somenteLeitura && !podeEscreverLocal;
  const semRedeAtual = useRef(somenteLeitura);
  semRedeAtual.current = somenteLeitura;
  const usarFila = (id: string) => {
    const estado = escritaLocal?.estado(id);
    return Boolean(
      escritaLocal?.alterarLocal &&
        (semRedeAtual.current || (estado && estado.situacao !== "em_dia")),
    );
  };
  const observarRetomada = navegacao.observarRetomada;
  const useColuna = colunaExtra?.useValor ?? useSemColuna;
  const valorDaColuna = useColuna();
  const useMiniaturaDaColuna = colunaExtra?.useMiniatura ?? useSemMiniatura;
  const miniaturaDaColuna = useMiniaturaDaColuna();
  const campoFiltro = useRef<HTMLSelectElement>(null);
  const botaoDeNova = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botaoDeNova, "nova-tarefa");
  const [filtro, setFiltro] = useState("");
  const [periodo, setPeriodo] = useState("");
  const [abertos, setAbertos] = useState(false);
  const filtros = useRef<HTMLDivElement>(null);
  const botaoFiltros = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!abertos) return;
    const fecharFora = (evento: Event) => {
      if (
        evento.target instanceof Node &&
        !filtros.current?.contains(evento.target) &&
        !document.querySelector("dialog[open]")
      )
        setAbertos(false);
    };
    const fecharComTecla = (evento: KeyboardEvent) => {
      if (
        evento.key === "Escape" &&
        !evento.defaultPrevented &&
        !document.querySelector("dialog[open]")
      ) {
        setAbertos(false);
        botaoFiltros.current?.focus();
      }
    };
    document.addEventListener("pointerdown", fecharFora);
    document.addEventListener("focusin", fecharFora);
    document.addEventListener("keydown", fecharComTecla);
    return () => {
      document.removeEventListener("pointerdown", fecharFora);
      document.removeEventListener("focusin", fecharFora);
      document.removeEventListener("keydown", fecharComTecla);
    };
  }, [abertos]);
  const [filtroOrigem, setFiltroOrigem] = useState("");
  const [origens, setOrigens] = useState<readonly { id: string; name: string }[]>([]);
  useAdotarCampo(campoFiltro, (valor) => {
    if (valor) {
      alterarEndereco(navegacao, "situacao", valor);
      setFiltro(valor);
    }
  });
  const [visao, setVisao] = useState<"lista" | "quadro">("lista");
  const [conclusao, setConclusao] = useState<Conclusao | null>(null);
  const [loteEmCurso, setLoteEmCurso] = useState(false);
  const [destinoDoLote, setDestinoDoLote] = useState<ColunaDoQuadro | "">("");
  const esvaziamento = useJanelaAberta<{ acionador: HTMLElement; quantidade: number }>();
  const exclusaoEmLote = useJanelaAberta<HTMLElement>();
  const [resultadoDoLote, setResultadoDoLote] = useState<{
    texto: string;
    falhas: Array<{ id: string; texto: string }>;
    feitas: Conclusao[];
    movimentos?: Array<{
      antes: Tarefa;
      depois: Tarefa;
      origem: ColunaDoQuadro;
      vizinho: Tarefa["id"] | null;
    }>;
  } | null>(null);
  useProtegerRascunho(loteEmCurso);
  const [id, setId] = useState<string | null>(null);
  const pedida = vinculada?.id;
  useLayoutEffect(() => {
    if (pedida) setId(pedida);
  }, [pedida]);
  const [resultado, setTarefas] = useState<Tarefa[] | null>(null);
  const [filtroLido, setFiltroLido] = useState(filtro);
  // Ao abrir Excluídas, nunca ofereça Restaurar nas linhas da consulta anterior.
  const tarefas = semConta && filtroLido !== filtro ? null : resultado;
  const [erro, setErro] = useState<string | null>(null);
  const [acessoNegado, setAcessoNegado] = useState(false);
  const [erroDeLeitura, setErroDeLeitura] = useState<string | null>(null);
  const ultimoFiltro = useRef(filtro);
  const [revisao, setRevisao] = useState(0);
  const [indisponiveis, setIndisponiveis] = useState<readonly string[]>();
  const [quantidade, setQuantidade] = useState(100);
  const [excluida, setExcluida] = useState<{
    tarefa: Tarefa;
    operacao: Operacao;
    local?: boolean;
  } | null>(null);
  const pendentes = useRef(new Map<string, { tarefa: Tarefa; operacao: Operacao }>());
  const [semRecibo, setSemRecibo] = useState<readonly Tarefa[]>([]);
  const emEnvio = useRef(new Set<string>());
  const gravacoes = useRef(0);
  const leiturasEmCurso = useRef(new Map<string, Promise<void>>());
  useEffect(
    () => observarAlteracoes?.(() => setRevisao((valor) => valor + 1)),
    [observarAlteracoes],
  );
  const filtroAtual = useRef(filtro);
  filtroAtual.current = filtro;
  const focusGeneration = useRef(0);
  const focoAposReleitura = useRef<FocusRequest | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const acionador = useRef<{ id: string; botao: HTMLButtonElement } | null>(null);
  const cabecalho = useRef<HTMLHeadingElement>(null);
  const lista = useRef<HTMLElement>(null);

  const alvoDaTarefa = useCallback(
    (id: string) =>
      lista.current?.querySelector<HTMLButtonElement>(`button[data-tarefa="${CSS.escape(id)}"]`) ??
      cabecalho.current,
    [],
  );
  const focarTarefa = useCallback(
    (id: string) => {
      const foco = document.activeElement;
      if (foco?.isConnected && foco !== document.body && foco !== document.documentElement) return;
      alvoDaTarefa(id)?.focus({ preventScroll: true });
    },
    [alvoDaTarefa],
  );
  function captureFocus(taskId: string): FocusRequest {
    return { id: taskId, generation: focusGeneration.current };
  }
  useEffect(() => {
    const cancel = () => {
      focusGeneration.current++;
    };
    document.addEventListener("focusin", cancel, true);
    document.addEventListener("pointerdown", cancel, true);
    window.addEventListener("blur", cancel);
    return () => {
      document.removeEventListener("focusin", cancel, true);
      document.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("blur", cancel);
    };
  }, []);
  useLayoutEffect(() => {
    // O próximo quadro pode chegar antes de o React recolocar a linha ou mudar seu grupo.
    if (focusRequest?.generation === focusGeneration.current) focarTarefa(focusRequest.id);
  }, [focusRequest, focarTarefa]);

  useEffect(() => {
    const reler = () => setRevisao((valor) => valor + 1);
    window.addEventListener("focus", reler);
    const parar = observarRetomada?.(reler);
    return () => {
      parar?.();
      window.removeEventListener("focus", reler);
    };
  }, [observarRetomada]);

  useLayoutEffect(() => {
    const voltar = () => {
      const situacao = lerParametro("situacao") ?? "";
      setFiltro(situacao);
      const grupo = lerParametro("periodo");
      setPeriodo(grupo === "hoje" || grupo === "proximas" ? grupo : "");
      if (campoFiltro.current) campoFiltro.current.value = situacao;
      setVisao(lerParametro("visualizacao") === "quadro" ? "quadro" : "lista");
      const pedida = lerParametro("tarefa");
      // A folha aberta só sai pelo histórico dela, que protege rascunho e envio.
      setId((aberta) => aberta ?? pedida);
    };
    voltar();
    window.addEventListener("popstate", voltar);
    return () => window.removeEventListener("popstate", voltar);
  }, []);
  useEffect(() => {
    void revisao; // A tentativa explícita relê a mesma consulta.
    let ativo = true;
    if (filtro !== ultimoFiltro.current) {
      ultimoFiltro.current = filtro;
      setTarefas(null);
      setErro(null);
    }
    setErroDeLeitura(null);
    const anterior = leiturasEmCurso.current.get(filtro);
    const pedido = (async () => {
      // Releituras do mesmo filtro se sucedem. Uma troca de filtro pode começar de imediato.
      if (anterior) await anterior;
      if (!ativo) return;
      const versao = gravacoes.current;
      const aceitarResposta = () => {
        if (!ativo) return false;
        if (versao === gravacoes.current) return true;
        setRevisao((valor) => valor + 1);
        return false;
      };
      try {
        const valor = await porta.consultar(
          "listaDeTarefas",
          filtro ? { status: filtro } : undefined,
        );
        if (!aceitarResposta()) return;
        const resposta = valor as {
          tarefas: Tarefa[];
          sources?: { id: string; name: string }[];
          indisponiveis?: string[];
        };
        setAcessoNegado(false);
        setOrigens(resposta.sources ?? []);
        setIndisponiveis(resposta.indisponiveis);
        setFiltroLido(filtro);
        setTarefas(resposta.tarefas);
      } catch (falha) {
        if (!aceitarResposta()) return;
        const negada = falha instanceof FalhaDeDados && falha.codigo === "sem_permissao";
        if (negada) {
          setAcessoNegado(true);
          setTarefas(null);
          setOrigens([]);
          setIndisponiveis(undefined);
          setConclusao(null);
          setResultadoDoLote(null);
        }
        setErroDeLeitura(
          negada
            ? "Você não tem permissão para ver estas tarefas."
            : falha instanceof FalhaDeDados
              ? falha.message
              : "Não foi possível carregar as tarefas.",
        );
      }
      if (focoAposReleitura.current) {
        setFocusRequest(focoAposReleitura.current);
        focoAposReleitura.current = null;
      }
    })();
    leiturasEmCurso.current.set(filtro, pedido);
    void pedido.finally(() => {
      if (leiturasEmCurso.current.get(filtro) === pedido) leiturasEmCurso.current.delete(filtro);
    });
    return () => {
      ativo = false;
    };
  }, [porta, filtro, revisao]);
  useLayoutEffect(() => {
    if (criada) gravacoes.current++;
  }, [criada]);
  useEffect(() => {
    if (!criada || filtro === "deleted" || (filtro && criada.status !== filtro)) return;
    setTarefas((atuais) => {
      if (!atuais) return atuais;
      if (!atuais.some((tarefa) => tarefa.id === criada.id)) return [...atuais, criada];
      return atuais.map((tarefa) =>
        tarefa.id === criada.id && tarefa.version <= criada.version ? criada : tarefa,
      );
    });
  }, [criada, filtro]);

  // Só aplica versões novas: o pedido de lista pode já ter recebido uma versão posterior.
  const leituraAnterior = useRef(hoje);
  useEffect(() => {
    const anterior = leituraAnterior.current;
    leituraAnterior.current = hoje;
    if (!hoje || !anterior || filtro === "deleted") return;
    const versoes = new Map(anterior.tarefas.map(({ id, version }) => [id, version]));
    const mudancas = hoje.tarefas.filter(({ id, version }) => version > (versoes.get(id) ?? 0));
    if (!mudancas.length) return;
    setTarefas((atuais) => {
      if (!atuais) return atuais;
      const linhas = new Map(atuais.map((tarefa) => [tarefa.id, tarefa]));
      for (const tarefa of mudancas) {
        if ((linhas.get(tarefa.id)?.version ?? 0) >= tarefa.version) continue;
        if (filtro && tarefa.status !== filtro) linhas.delete(tarefa.id);
        else linhas.set(tarefa.id, { ...linhas.get(tarefa.id), ...tarefa });
      }
      return [...linhas.values()];
    });
  }, [hoje, filtro]);
  const atualizar = (tarefa: Tarefa) => {
    gravacoes.current++;
    setTarefas(
      (antes) =>
        antes
          ?.map((item) => (item.id === tarefa.id ? { ...item, ...tarefa } : item))
          .filter((item) => !filtro || filtro === "deleted" || item.status === filtro) ?? null,
    );
    mostrar({ ...tarefa, completed_at: tarefa.completed_at ?? null });
  };
  function esquecerConfirmacao(id: string) {
    if (pendentes.current.delete(id))
      setSemRecibo([...pendentes.current.values()].map(({ tarefa }) => tarefa));
  }
  async function enviar(tarefa: Tarefa, operacao: Operacao) {
    const id = operacao.entity_id;
    if (emEnvio.current.has(id)) throw new Error("Aguarde a alteração em andamento.");
    const anterior = pendentes.current.get(id)?.operacao;
    if (
      anterior &&
      (anterior.command !== operacao.command ||
        anterior.observed_version !== operacao.observed_version ||
        anterior.after !== operacao.after ||
        JSON.stringify(anterior.changes) !== JSON.stringify(operacao.changes))
    )
      throw new Error("Confirme a alteração anterior antes de fazer outra.");
    const envio = anterior ?? operacao;
    emEnvio.current.add(id);
    try {
      const recibo = await porta.enviar(envio);
      if (recibo.result === "applied") gravacoes.current++;
      else if (semConta) {
        setRevisao((valor) => valor + 1);
        void relerHoje();
      }
      pendentes.current.delete(id);
      return recibo;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) esquecerConfirmacao(id);
      else pendentes.current.set(id, { tarefa, operacao: envio });
      // A repetição já está disponível no aviso da lista, inclusive ao trocar de visão.
      if (semConta && envio.command === "moverTarefa")
        throw new MovimentoRecusado("Não foi salvo.");
      throw falha;
    } finally {
      setSemRecibo([...pendentes.current.values()].map(({ tarefa }) => tarefa));
      emEnvio.current.delete(id);
    }
  }
  function prepararMovimento(tarefa: Tarefa, movimento: MovimentoDoQuadro) {
    if (tarefa.source && !tarefa.source.move_command)
      return async () => {
        throw new MovimentoRecusado("Esta origem não permite ordenar tarefas.");
      };
    const pedido = {
      command: tarefa.source?.move_command ?? "moverTarefa",
      entity_id: tarefa.id,
      observed_version: tarefa.version,
      changes: {
        board_move: {
          seen: null,
          next: {
            source_column: colunaDoQuadro(tarefa.status),
            column: movimento.coluna,
            before_id: movimento.antesDe,
          },
        },
      },
    };
    let operacao = criarOperacao(pedido, { ids, relogio });
    return async () => {
      if (emEnvio.current.has(tarefa.id)) throw new Error("Aguarde a alteração em andamento.");
      if (tarefa.source && semRedeAtual.current)
        throw new MovimentoRecusado(
          avisoSemServico("Esta origem precisa de internet para ordenar tarefas."),
        );
      if (!tarefa.source && usarFila(tarefa.id) && escritaLocal?.alterarLocal) {
        const origem = colunaDoQuadro(tarefa.status);
        if (!origem) throw new MovimentoRecusado("Essa tarefa não pode ser movida.");
        const resultado = await escritaLocal.alterarLocal(tarefa, "moverTarefa", {
          board_move: {
            source_column: origem,
            column: movimento.coluna,
            before_id: movimento.antesDe,
          },
        });
        if (resultado.operationId) esquecerConfirmacao(tarefa.id);
        if (!resultado.tarefa)
          throw new MovimentoRecusado("Não foi possível abrir a tarefa neste Mac.");
        const movida = resultado.tarefa;
        setTarefas((anteriores) => {
          if (!anteriores) return anteriores;
          const chaves = new Map(
            planejarOrdemNoQuadro(anteriores, movida.id, movimento).map(({ id, position }) => [
              id,
              position,
            ]),
          );
          return anteriores.map((item) => {
            const position = chaves.get(item.id);
            const atual = item.id === movida.id ? movida : item;
            return position ? { ...atual, position } : atual;
          });
        });
        mostrar({ ...movida, completed_at: movida.completed_at ?? null });
        setRevisao((valor) => valor + 1);
        void relerHoje();
        return movida;
      }
      const recibo = tarefa.source ? await porta.enviar(operacao) : await enviar(tarefa, operacao);
      if (semConta && recibo.result !== "applied")
        throw new MovimentoConflito("A tarefa mudou. Confira a lista antes de movê-la.");
      if (recibo.result === "conflict" && tarefa.source) {
        setRevisao((valor) => valor + 1);
        void relerHoje();
        throw new MovimentoRecusado("A tarefa mudou na origem. Confira antes de ordenar.");
      }
      if (recibo.result === "conflict") {
        setRevisao((valor) => valor + 1);
        void relerHoje();
        let mensagem = "A tarefa mudou em outro aparelho. Recarregue para conferir onde está.";
        try {
          const atual = (await porta.consultar("detalheDaTarefa", { id: tarefa.id })) as Tarefa;
          if (atual) {
            atualizar(atual);
            mensagem = `A tarefa está em ${nomesDasSituacoes[atual.status]}. Confira antes de movê-la.`;
          }
        } catch {
          // O conflito é definitivo mesmo se a releitura falhar; o pedido não é repetido.
        }
        throw new MovimentoConflito(mensagem);
      }
      if (recibo.result !== "applied" || recibo.version === null) {
        // Recusa respondida encerra o pedido. Sem recibo, o reenvio usa a mesma operação.
        operacao = criarOperacao(pedido, { ids, relogio });
        setRevisao((valor) => valor + 1);
        void relerHoje();
        throw new MovimentoRecusado(recibo.message ?? "Não foi possível mover a tarefa.");
      }
      const versao = recibo.version;
      const status = situacaoDoMovimento(tarefa.status, movimento.coluna);
      if (!status) throw new MovimentoRecusado("Esta tarefa não pode ser movida.");
      const atualizarSituacao = (anterior: Tarefa) => ({
        ...anterior,
        version: versao,
        status:
          colunaDoQuadro(tarefa.status) === movimento.coluna
            ? anterior.status
            : (situacaoDoMovimento(anterior.status, movimento.coluna) ?? anterior.status),
        completed_at:
          colunaDoQuadro(tarefa.status) === movimento.coluna
            ? (anterior.completed_at ?? null)
            : status === "done"
              ? (anterior.completed_at ?? relogio.agora())
              : null,
      });
      setTarefas((anteriores) => {
        if (!anteriores || filtroAtual.current === "deleted") return anteriores;
        const base = anteriores.find(({ id }) => id === tarefa.id) ?? tarefa;
        if (base.version > versao) return anteriores;
        const movida = atualizarSituacao(base);
        const chaves = new Map(
          planejarOrdemNoQuadro(anteriores, movida.id, movimento).map(({ id, position }) => [
            id,
            position,
          ]),
        );
        return [...anteriores.filter(({ id }) => id !== movida.id), movida]
          .filter(({ status }) => !filtroAtual.current || status === filtroAtual.current)
          .map((item) => {
            const position = chaves.get(item.id);
            return position ? { ...item, position } : item;
          });
      });
      if (recibo.version === tarefa.version + 1) mostrar(atualizarSituacao(tarefa));
      setRevisao((valor) => valor + 1);
      void relerHoje();
      return atualizarSituacao(tarefa);
    };
  }

  const executar = async (tarefa: Tarefa, acao: Acao) => {
    if (emEnvio.current.has(tarefa.id)) return null;
    const escolha = acoes[acao];
    const destino = transicaoDaTarefa(tarefa.status, escolha.acao);
    if (!destino) return null;
    if (usarFila(tarefa.id) && escritaLocal?.alterarLocal) {
      const resultado = await escritaLocal.alterarLocal(tarefa, escolha.comando, {
        status: destino,
      });
      if (resultado.operationId) esquecerConfirmacao(tarefa.id);
      if (!resultado.tarefa) throw new Error("Não foi possível abrir a tarefa neste Mac.");
      atualizar(resultado.tarefa);
      return resultado.tarefa;
    }
    const operacao = criarOperacao(
      {
        command: escolha.comando,
        entity_id: tarefa.id,
        observed_version: tarefa.version,
        changes: { status: { seen: tarefa.status, next: destino } },
      },
      { ids, relogio },
    );
    const recibo = await enviar(tarefa, operacao);
    if (recibo.result !== "applied" || !recibo.version)
      throw new FalhaDeDados(recibo.result, recibo.message ?? "A tarefa mudou. Atualize a lista.");
    const atualizada =
      recibo.version === tarefa.version + 1
        ? {
            ...tarefa,
            status: destino,
            version: recibo.version,
            completed_at: destino === "done" ? relogio.agora() : null,
          }
        : ((await porta.consultar("detalheDaTarefa", { id: tarefa.id })) as Tarefa);
    atualizar(atualizada);
    return atualizada;
  };
  const executarComAviso = async (antes: Tarefa, acao: Acao) => {
    const depois = await executar(antes, acao);
    if (depois) {
      if (
        acao === "Concluir" &&
        depois.status === "done" &&
        (usarFila(antes.id) || depois.version === antes.version + 1)
      ) {
        setConclusao({ antes, depois });
      } else setConclusao((atual) => (atual?.antes.id === antes.id ? null : atual));
    }
    return depois;
  };
  const agirNaLista = async (tarefa: Tarefa, acao: Acao) => {
    if (bloqueada) return;
    if (emEnvio.current.has(tarefa.id)) return;
    setErro(null);
    const jaPendia = pendentes.current.get(tarefa.id);
    const focus = captureFocus(tarefa.id);
    try {
      if (await executarComAviso(tarefa, acao)) setFocusRequest(focus);
    } catch (falha) {
      // O envio desta vez que ficou sem resposta já aparece em "Confirmar alteração anterior". A
      // recusa de outra ação, com uma confirmação pendente, precisa ser dita: nada foi guardado.
      const pendencia = pendentes.current.get(tarefa.id);
      if (!pendencia || pendencia === jaPendia)
        setErro(falha instanceof Error ? falha.message : "Não foi possível atualizar.");
    }
  };
  const excluir = async (tarefa: Tarefa) => {
    setConclusao(null);
    const operacao = criarOperacao(
      {
        command: "excluirTarefa",
        entity_id: tarefa.id,
        observed_version: tarefa.version,
        changes: {},
      },
      { ids, relogio },
    );
    if (emEnvio.current.has(tarefa.id)) throw new Error("Aguarde a alteração em andamento.");
    if (usarFila(tarefa.id) && escritaLocal?.alterarLocal) {
      const resultado = await escritaLocal.alterarLocal(tarefa, "excluirTarefa", {});
      if (!resultado.operationId) throw new Error("Não foi possível guardar a exclusão.");
      esquecerConfirmacao(tarefa.id);
      setTarefas((antes) => antes?.filter((item) => item.id !== tarefa.id) ?? null);
      setExcluida({
        tarefa,
        operacao: { ...operacao, operation_id: resultado.operationId },
        local: true,
      });
      void relerHoje();
      return;
    }
    const recibo = await enviar(tarefa, operacao);
    if (recibo.result !== "applied" || !recibo.version)
      throw new FalhaDeDados(
        recibo.result,
        recibo.message ?? "A tarefa mudou. Atualize antes de excluir.",
      );
    const versaoExcluida = recibo.version;
    // O filtro de excluídas pode já ter recebido a versão nova enquanto o recibo chegava.
    setTarefas(
      (antes) =>
        antes?.filter((item) => item.id !== tarefa.id || item.version >= versaoExcluida) ?? null,
    );
    mostrar({ ...tarefa, deleted_at: relogio.agora(), completed_at: null });
    setExcluida({
      tarefa: { ...tarefa, version: recibo.version },
      operacao: { ...operacao, operation_id: recibo.operation_id },
    });
  };
  function refreshWithFocus(request: FocusRequest) {
    if (request.generation === focusGeneration.current) focoAposReleitura.current = request;
    setRevisao((valor) => valor + 1);
  }
  const restaurar = async (tarefa: Tarefa, anterior?: Operacao) => {
    // O diálogo já sumiu, mas seu evento close ainda pode chegar. Depois de Desfazer,
    // só a lista pode devolver o foco, e apenas se a pessoa não tiver ido a outro lugar.
    if (anterior && id === tarefa.id) detailWithoutFocus.current = vez;
    const focus = captureFocus(tarefa.id);
    if (excluida?.local && anterior && escritaLocal?.desfazerLocal) {
      try {
        await escritaLocal.desfazerLocal(anterior.operation_id);
        gravacoes.current++;
        setExcluida(null);
        refreshWithFocus(focus);
        void relerHoje();
      } catch (falha) {
        setErro(falha instanceof Error ? falha.message : "Não foi possível desfazer.");
      }
      return;
    }
    if (somenteLeitura) return;
    if (emEnvio.current.has(tarefa.id)) return;
    setErro(null);
    const operacao = criarOperacao(
      {
        command: "restaurarTarefa",
        entity_id: tarefa.id,
        observed_version: anterior ? null : tarefa.version,
        changes: { deleted: { seen: true, next: false } },
      },
      { ids, relogio },
    );
    if (anterior) operacao.after = anterior.operation_id;
    try {
      const recibo = await enviar(tarefa, operacao);
      if (recibo.result !== "applied" || !recibo.version)
        throw new Error(recibo.message ?? "Não foi possível restaurar.");
      setExcluida(null);
      refreshWithFocus(focus);
      mostrar({
        ...tarefa,
        version: recibo.version,
        deleted_at: null,
        completed_at: tarefa.completed_at ?? null,
      });
    } catch (falha) {
      if (!pendentes.current.has(tarefa.id))
        setErro(falha instanceof Error ? falha.message : "Não foi possível restaurar.");
    }
  };
  const confirmarEnvio = async (idPendente: string) => {
    const pendente = pendentes.current.get(idPendente);
    if (!pendente) return false;
    const { tarefa, operacao } = pendente;
    const recibo = await enviar(tarefa, operacao);
    setRevisao((valor) => valor + 1);
    void relerHoje();
    if (recibo.result !== "applied" || recibo.version === null)
      throw new Error(recibo.message ?? "Não foi possível aplicar a alteração.");
    if (operacao.command === "restaurarTarefa") setExcluida(null);
    if (operacao.command === "excluirTarefa") {
      setExcluida({
        tarefa: { ...tarefa, version: recibo.version },
        operacao,
      });
      return true;
    }
    return false;
  };
  /** Cartão de origem externa levado para outra coluna: a mudança é conferida antes de sair. */
  const naOrigem = useJanelaAberta<{ id: string; coluna: ColunaDoQuadro }>();
  const levada = tarefas?.find((tarefa) => tarefa.id === naOrigem.aberta?.id);
  /** Conta os pedidos de abrir: a mesma tarefa pedida de novo é outra janela. */
  const abertura = useRef(0);
  const detailWithoutFocus = useRef<number | null>(null);
  const [vez, setVez] = useState(0);
  const abrir = (tarefa: Tarefa, botao: HTMLButtonElement) => {
    acionador.current = { id: tarefa.id, botao };
    abertura.current += 1;
    setVez(abertura.current);
    alterarEndereco(navegacao, "tarefa", tarefa.id);
    setId(tarefa.id);
  };
  const fechar = (fechada: string) => {
    if (lerParametro("tarefa") === fechada) alterarEndereco(navegacao, "tarefa", null);
    setId((atual) => (atual === fechada ? null : atual));
    if (acionador.current?.id === fechada) acionador.current = null;
    if (vinculada?.id === fechada) vinculada.aoFechar();
  };
  /** A janela que fechou ainda avisa depois, e esse aviso não vale para a pedida em seguida. */
  const fecharDaVez = (fechada: string) => {
    if (detailWithoutFocus.current === vez) detailWithoutFocus.current = null;
    if (vez === abertura.current) fechar(fechada);
  };
  const excluidasLocais = semConta && filtro === "deleted";
  const quadroVisivel = visao === "quadro" && !excluidasLocais;
  const dia = hoje?.hoje;
  const dataExtensa = dia ? escreverDia.format(new Date(`${dia}T00:00:00Z`)) : "";
  const ativo = filtro === "done" ? "done" : periodo;
  const totalFiltros = Number(!!filtro) + Number(!!filtroOrigem);
  function filtrar(situacao: string, grupo: string) {
    if (campoFiltro.current) campoFiltro.current.value = situacao;
    const destino = new URL(location.href);
    if (situacao) destino.searchParams.set("situacao", situacao);
    else destino.searchParams.delete("situacao");
    if (grupo) destino.searchParams.set("periodo", grupo);
    else destino.searchParams.delete("periodo");
    substituirEndereco(navegacao, destino);
    setPeriodo(grupo);
    setFiltro(situacao);
    setQuantidade(100);
  }
  function escolherPeriodo(valor: string) {
    filtrar(valor === "done" ? "done" : "", valor === "done" ? "" : valor);
  }
  const totalHoje = hoje?.tarefas.length ?? 0;
  const feitasHoje = hoje?.concluidas ?? 0;
  const contagem = resumoDeHoje(feitasHoje, totalHoje);
  const daOrigem = tarefas?.filter(
    (tarefa) =>
      !filtroOrigem ||
      (filtroOrigem === "@pessoal" ? !tarefa.source : tarefa.source?.id === filtroOrigem),
  );
  const externaAberta = id
    ? tarefas?.find((tarefa) => tarefa.id === id && tarefa.source)
    : undefined;
  const colecao =
    daOrigem?.length && hoje
      ? filtro === "cancelled" || filtro === "deleted"
        ? [{ grupo: filtro, tarefas: daOrigem }]
        : agruparTarefas(daOrigem, hoje.hoje, hoje.fuso).filter(
            ({ grupo }) => !periodo || grupo === periodo,
          )
      : [];
  const filtradas = periodo ? colecao.flatMap((grupo) => grupo.tarefas) : daOrigem;
  const ordemSelecionavel = excluidasLocais
    ? []
    : quadroVisivel
      ? (["open", "in_progress", "done"] as const).flatMap((coluna) =>
          ordenarColunaDoQuadro(filtradas ?? [], coluna).map((tarefa) => tarefa.id),
        )
      : colecao.flatMap(({ tarefas: itens }) =>
          itens.slice(0, quantidade).map((tarefa) => tarefa.id),
        );
  const selecao = useSelecaoMultipla(ordemSelecionavel);
  function executarLoteDaTela<T, R>(
    trabalhos: readonly TrabalhoDeLote<T>[],
    enviarItem: (trabalho: TrabalhoDeLote<T>) => Promise<R>,
    opcoes: { simultaneos?: number } = {},
  ) {
    return executarLote(trabalhos, enviarItem, {
      simultaneos: escritaLocal || semConta ? 1 : 4,
      ...opcoes,
      ...(semConta ? {} : { acompanhamento: { conta: porta.conta, acao: "Lote de tarefas" } }),
    });
  }
  const concluirSelecionadas = async () => {
    if (loteEmCurso || bloqueada) return;
    const escolhidas = ordemSelecionavel.flatMap((id) => {
      const tarefa = filtradas?.find((item) => item.id === id);
      return tarefa && selecao.escolhidos.has(id) ? [tarefa] : [];
    });
    const externas = escolhidas.filter((tarefa) => tarefa.source);
    const internas = escolhidas.filter((tarefa) => !tarefa.source);
    setLoteEmCurso(true);
    try {
      const resultado = await executarLoteDaTela(
        internas.map((tarefa) => ({ id: tarefa.id, titulo: tarefa.title, pedido: tarefa })),
        async ({ pedido }) => {
          const depois = await executar(pedido, "Concluir");
          if (!depois) throw new Error("Esta tarefa não pode ser concluída agora.");
          return depois;
        },
      );
      const falhas = resultado.falhas.map(({ trabalho }) => ({
        id: trabalho.id,
        texto: trabalho.titulo,
      }));
      const confirmadas = resultado.enviados.filter(
        ({ trabalho, resposta }) =>
          usarFila(trabalho.id) || resposta.version === trabalho.pedido.version + 1,
      );
      const incertas = resultado.enviados.filter(
        ({ trabalho, resposta }) =>
          !usarFila(trabalho.id) && resposta.version !== trabalho.pedido.version + 1,
      );
      const feitas = confirmadas.map(({ trabalho, resposta }) => ({
        antes: trabalho.pedido,
        depois: resposta,
      }));
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "tarefa concluída", "tarefas concluídas")}.`,
        falhas: [
          ...falhas,
          ...incertas.map(({ trabalho }) => ({
            id: trabalho.id,
            texto: `${trabalho.titulo}: mudou durante a conclusão; confira antes de desfazer.`,
          })),
          ...externas.map((tarefa) => ({
            id: tarefa.id,
            texto: `${tarefa.title}: tarefa externa precisa de confirmação própria.`,
          })),
        ],
        feitas,
      });
      selecao.limpar();
      const foco = escolhidas[0]?.id;
      if (foco) requestAnimationFrame(() => focarTarefa(foco));
      void relerHoje();
    } finally {
      setLoteEmCurso(false);
    }
  };
  const moverSelecionadas = async () => {
    if (!destinoDoLote || loteEmCurso || bloqueada) return;
    const base = filtradas ?? [];
    const escolhidas = base.filter((tarefa) => selecao.escolhidos.has(tarefa.id));
    const externas = escolhidas.filter((tarefa) => tarefa.source);
    const movimentaveis = (["open", "in_progress", "done"] as const).flatMap((origem) => {
      const ordenadas = ordenarColunaDoQuadro(base, origem);
      return ordenadas.flatMap((tarefa, indice) =>
        !tarefa.source && selecao.escolhidos.has(tarefa.id)
          ? [{ antes: tarefa, origem, vizinho: ordenadas[indice + 1]?.id ?? null }]
          : [],
      );
    });
    setLoteEmCurso(true);
    try {
      const resultado = await executarLoteDaTela(
        movimentaveis.map((item) => ({
          id: item.antes.id,
          titulo: item.antes.title,
          pedido: item,
        })),
        async ({ pedido }) => {
          const depois = await prepararMovimento(pedido.antes, {
            coluna: destinoDoLote,
            antesDe: null,
          })();
          return { ...pedido, depois };
        },
        { simultaneos: 1 },
      );
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "tarefa movida", "tarefas movidas")}.`,
        feitas: [],
        movimentos: resultado.enviados.map(({ resposta }) => resposta),
        falhas: [
          ...resultado.falhas.map(({ trabalho }) => ({ id: trabalho.id, texto: trabalho.titulo })),
          ...externas.map((tarefa) => ({
            id: tarefa.id,
            texto: `${tarefa.title}: tarefa externa precisa de confirmação própria.`,
          })),
        ],
      });
      selecao.limpar();
      const foco = escolhidas[0]?.id;
      if (foco) requestAnimationFrame(() => focarTarefa(foco));
    } finally {
      setLoteEmCurso(false);
    }
  };
  const desfazerMovimentos = async () => {
    if (!resultadoDoLote?.movimentos || loteEmCurso) return;
    const movimentos = [...resultadoDoLote.movimentos].reverse();
    setLoteEmCurso(true);
    try {
      const resultado = await executarLoteDaTela(
        movimentos.map((item) => ({ id: item.antes.id, titulo: item.antes.title, pedido: item })),
        async ({ pedido }) => {
          const atual = (await porta.consultar("detalheDaTarefa", {
            id: pedido.antes.id,
          })) as Tarefa | null;
          if (!atual || colunaDoQuadro(atual.status) !== colunaDoQuadro(pedido.depois.status)) {
            throw new MovimentoConflito("A coluna mudou. Confira antes de desfazer.");
          }
          const visto = { ...pedido.depois, ...atual };
          await prepararMovimento(visto, {
            coluna: pedido.origem,
            antesDe: pedido.vizinho,
          })();
        },
        { simultaneos: 1 },
      );
      setResultadoDoLote({
        texto: `${resultado.enviados.length} ${resultado.enviados.length === 1 ? "movimento desfeito" : "movimentos desfeitos"}.`,
        feitas: [],
        falhas: resultado.falhas.map(({ trabalho }) => ({
          id: trabalho.id,
          texto: trabalho.titulo,
        })),
      });
      const foco = movimentos[0]?.antes.id;
      if (foco) requestAnimationFrame(() => focarTarefa(foco));
    } finally {
      setLoteEmCurso(false);
    }
  };
  const excluirSelecionadas = async () => {
    if (loteEmCurso || bloqueada) return;
    const escolhidas = ordemSelecionavel.flatMap((id) => {
      const tarefa = filtradas?.find((item) => item.id === id);
      return tarefa && selecao.escolhidos.has(id) ? [tarefa] : [];
    });
    const externas = escolhidas.filter((tarefa) => tarefa.source);
    setLoteEmCurso(true);
    try {
      const resultado = await executarLoteDaTela(
        escolhidas
          .filter((tarefa) => !tarefa.source)
          .map((tarefa) => ({ id: tarefa.id, titulo: tarefa.title, pedido: tarefa })),
        async ({ pedido }) => excluir(pedido),
      );
      setExcluida(null);
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "tarefa excluída", "tarefas excluídas")}.`,
        feitas: [],
        falhas: [
          ...resultado.falhas.map(({ trabalho }) => ({ id: trabalho.id, texto: trabalho.titulo })),
          ...externas.map((tarefa) => ({
            id: tarefa.id,
            texto: `${tarefa.title}: tarefa externa precisa de confirmação própria.`,
          })),
        ],
      });
      selecao.limpar();
      const foco = escolhidas[0]?.id;
      if (foco) requestAnimationFrame(() => focarTarefa(foco));
    } finally {
      setLoteEmCurso(false);
    }
  };
  async function reverterConclusao(pedido: Conclusao) {
    let atual = pedido.movimento
      ? await prepararMovimento(pedido.depois, pedido.movimento)()
      : await executar(pedido.depois, "Reabrir");
    if (!atual) throw new Error("Não foi possível reabrir.");
    try {
      if (
        (pedido.antes.status === "in_progress" || pedido.antes.status === "paused") &&
        !usarFila(pedido.antes.id) &&
        atual.version !== pedido.depois.version + 1
      ) {
        throw new Error("A tarefa mudou antes de ser reaberta.");
      }
      if (
        !pedido.movimento &&
        (pedido.antes.status === "in_progress" || pedido.antes.status === "paused")
      ) {
        const iniciada = await executar(atual, "Iniciar");
        if (!iniciada) throw new Error("Não foi possível restaurar a situação.");
        atual = iniciada;
      }
      if (pedido.antes.status === "paused") {
        const pausada = await executar(atual, "Pausar");
        if (!pausada) throw new Error("Não foi possível restaurar a situação.");
        atual = pausada;
      }
    } catch {
      throw new Error(
        `reaberta; última situação confirmada: ${nomesDasSituacoes[atual.status]}. Confira a tarefa.`,
      );
    }

    return atual;
  }

  function focarDepoisDeDesfazer(request: FocusRequest) {
    // A conclusão pode ter tirado a linha do filtro, inclusive fora de Hoje.
    if (filtroAtual.current) refreshWithFocus(request);
    else setFocusRequest(request);
  }

  async function desfazerConclusao(pedido: Conclusao) {
    if (loteEmCurso || bloqueada) return;
    const focus = captureFocus(pedido.antes.id);
    setLoteEmCurso(true);
    setErro(null);
    try {
      await reverterConclusao(pedido);
      void relerHoje();
      focarDepoisDeDesfazer(focus);
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível desfazer a conclusão.");
      setRevisao((n) => n + 1);
    } finally {
      setConclusao((atual) => (atual === pedido ? null : atual));
      setLoteEmCurso(false);
    }
  }

  const desfazerLoteDeTarefas = async () => {
    if (!resultadoDoLote || loteEmCurso) return;
    const feitas = resultadoDoLote.feitas;
    const focus = feitas[0] && captureFocus(feitas[0].antes.id);
    setLoteEmCurso(true);
    try {
      const resultado = await executarLoteDaTela(
        feitas.map((item) => ({ id: item.antes.id, titulo: item.antes.title, pedido: item })),
        ({ pedido }) => reverterConclusao(pedido),
      );
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "tarefa desfeita", "tarefas desfeitas")}.`,
        falhas: resultado.falhas.map(({ trabalho, erro }) => ({
          id: trabalho.id,
          texto: `${trabalho.titulo}: ${erro instanceof Error ? erro.message : "não foi possível desfazer."}`,
        })),
        feitas: [],
      });
      if (focus) focarDepoisDeDesfazer(focus);
      void relerHoje();
    } finally {
      setLoteEmCurso(false);
    }
  };
  const semPermissao =
    acessoNegado || (erroDoDia instanceof FalhaDeDados && erroDoDia.codigo === "sem_permissao");
  const falhaDaLeitura = semPermissao
    ? "Você não tem permissão para ver estas tarefas."
    : (erroDeLeitura ?? (!hoje && erroDoDia ? "Não foi possível carregar as tarefas." : null));
  return (
    <section className="tarefas-lista" data-visao={excluidasLocais ? "lista" : visao} ref={lista}>
      <div className="tarefas-topo">
        <div>
          <h1 ref={cabecalho} tabIndex={-1}>
            Tarefas
          </h1>
          <div className="tarefas-resumo">
            {dia && (
              <time dateTime={dia}>
                {dataExtensa[0]?.toUpperCase()}
                {dataExtensa.slice(1)}
              </time>
            )}
            {!semPermissao && totalHoje > 0 && (
              <div className="tarefas-progresso">
                <progress
                  className="tarefas-trilha"
                  max={totalHoje}
                  value={feitasHoje}
                  aria-label={contagem}
                />
                <span aria-hidden="true">{contagem}</span>
              </div>
            )}
          </div>
        </div>
        <AcaoDoCabecalho />
        {excluidasLocais ? (
          tarefas &&
          tarefas.length > 0 &&
          !falhaDaLeitura && (
            <Botao
              variante="contorno"
              disabled={bloqueada || loteEmCurso || semRecibo.length > 0}
              onClick={(evento) => {
                if (emEnvio.current.size || pendentes.current.size) return;
                esvaziamento.abrir({ acionador: evento.currentTarget, quantidade: tarefas.length });
              }}
            >
              <Icone nome="excluir" /> Esvaziar
            </Botao>
          )
        ) : (
          <Botao
            variante="principal"
            data-comando="tarefas.nova"
            onClick={criar}
            disabled={!hoje || bloqueada || semPermissao}
            aria-describedby={bloqueada ? motivoIndisponivel : undefined}
            ref={botaoDeNova}
            {...antesDaCarga}
          >
            <Icone nome="mais" /> Nova tarefa
          </Botao>
        )}
      </div>
      {esvaziamento.montar(({ acionador, quantidade }, fechar) => (
        <ConfirmarEsvaziamento
          acionador={acionador}
          quantidade={quantidade}
          retorno={cabecalho}
          aoFechar={fechar}
          aoEsvaziar={() => {
            gravacoes.current++;
            setExcluida(null);
            setConclusao(null);
            setResultadoDoLote(null);
            selecao.limpar();
            setTarefas([]);
            setErro(null);
            setRevisao((valor) => valor + 1);
          }}
        />
      ))}
      {somenteLeitura && !semPermissao && (
        <p role="status" className="tarefas-rede">
          {podeEscreverLocal ? "Alterações salvas neste Mac" : "Somente leitura"}
        </p>
      )}
      {somenteLeitura && !semPermissao && origens.length > 0 && (
        <p role="status">
          Tarefas de {origens.map((origem) => origem.name).join(", ")} precisam de internet.
        </p>
      )}
      <div className="tarefas-barra">
        <Grupo className="tarefas-periodos" aria-label="Período">
          {periodos.map(([valor, nome]) => (
            <Botao
              key={valor}
              variante="texto"
              aria-pressed={ativo === valor}
              onClick={() => escolherPeriodo(valor)}
            >
              {nome}
            </Botao>
          ))}
        </Grupo>
        <div className="tarefas-periodo">
          <CampoEscolha
            id="periodo-tarefas"
            rotulo="Período"
            variante="linha"
            value={ativo}
            onChange={(evento) => escolherPeriodo(evento.currentTarget.value)}
          >
            {periodos.map(([valor, nome]) => (
              <option key={valor} value={valor}>
                {nome}
              </option>
            ))}
          </CampoEscolha>
        </div>
        {!excluidasLocais && (
          <fieldset aria-label="Visualização" className="tarefas-visualizacao">
            {(["lista", "quadro"] as const).map((modo) => (
              <BotaoDeVisao
                key={modo}
                modo={modo}
                ativa={visao === modo}
                escolher={() => {
                  alterarEndereco(navegacao, "visualizacao", modo === "quadro" ? modo : null);
                  setVisao(modo);
                }}
              />
            ))}
          </fieldset>
        )}
        <div ref={filtros} className="tarefas-filtros">
          <Botao
            className="tarefas-filtros-abrir"
            ref={botaoFiltros}
            variante="texto"
            aria-controls="filtros-tarefas"
            aria-expanded={abertos}
            aria-label={`Filtros, ${totalFiltros} ${totalFiltros === 1 ? "ativo" : "ativos"}`}
            onClick={() => setAbertos(!abertos)}
          >
            <Icone nome="aparencia" tamanho={18} />
            {totalFiltros > 0 && <span>{totalFiltros}</span>}
          </Botao>
          <div id="filtros-tarefas" className="tarefas-escolhas" data-abertos={abertos}>
            {origens.length > 0 && (
              <CampoEscolha
                id="filtro-origem"
                rotulo="Origem"
                variante="linha"
                value={filtroOrigem}
                onChange={(evento) => setFiltroOrigem(evento.currentTarget.value)}
              >
                <option value="">Todas as origens</option>
                <option value="@pessoal">Pessoal</option>
                {origens.map((origem) => (
                  <option key={origem.id} value={origem.id}>
                    {origem.name}
                  </option>
                ))}
              </CampoEscolha>
            )}
            <CampoEscolha
              ref={campoFiltro}
              id="filtro-situacao"
              rotulo="Situação"
              variante="linha"
              defaultValue=""
              onChange={(evento) => {
                const valor = evento.currentTarget.value;
                filtrar(valor, "");
              }}
            >
              <option value="">Todas as situações</option>
              <option value="open">A fazer</option>
              <option value="in_progress">Em andamento</option>
              <option value="paused">Pausadas</option>
              <option value="done">Concluídas</option>
              <option value="cancelled">Canceladas</option>
              <option value="deleted">Excluídas</option>
            </CampoEscolha>
            {!semPermissao &&
              acoesDaBarra?.map(({ id: idDaAcao, Acao }) => (
                <LimiteDaAcaoRegistrada key={idDaAcao}>
                  <Acao />
                </LimiteDaAcaoRegistrada>
              ))}
          </div>
        </div>
      </div>
      {(erro || falhaDaLeitura) && (
        <div className="tarefas-aviso">
          <Icone nome={semPermissao ? "permissao" : "aviso"} />
          <span role="alert">
            {falhaDaLeitura ?? erro}
            {erroDeLeitura && tarefas && !semPermissao && " As tarefas podem estar desatualizadas."}
          </span>{" "}
          <Botao
            variante="texto"
            onClick={() => {
              setErro(null);
              if (erroDoDia) relerDia();
              setRevisao((n) => n + 1);
            }}
          >
            Tentar de novo
          </Botao>
        </div>
      )}
      {!semPermissao && (
        <>
          <AvisoDaOrigem indisponiveis={indisponiveis} tentar={() => setRevisao((n) => n + 1)} />
          <BarraDeLote
            texto={
              selecao.escolhidos.size
                ? contagemDoLote(
                    selecao.escolhidos.size,
                    "tarefa selecionada",
                    "tarefas selecionadas",
                  )
                : undefined
            }
          >
            <Botao
              variante="contorno"
              aria-label="Concluir selecionadas"
              disabled={loteEmCurso || bloqueada}
              onClick={() => void concluirSelecionadas()}
            >
              Concluir
            </Botao>
            <Botao
              variante="contorno"
              aria-label="Excluir selecionadas"
              disabled={loteEmCurso || bloqueada}
              onClick={(evento) => exclusaoEmLote.abrir(evento.currentTarget)}
            >
              Excluir
            </Botao>
            <Botao
              variante="contorno"
              onClick={() => {
                const foco = [...selecao.escolhidos][0];
                selecao.limpar();
                if (foco) requestAnimationFrame(() => focarTarefa(foco));
              }}
            >
              Limpar seleção
            </Botao>
            {quadroVisivel && (
              <div className="barra-lote-destino">
                <CampoEscolha
                  variante="linha"
                  id="destino-lote"
                  rotulo="Mover para"
                  value={destinoDoLote}
                  onChange={(evento) =>
                    setDestinoDoLote(evento.currentTarget.value as ColunaDoQuadro | "")
                  }
                >
                  <option value="">Escolha a coluna</option>
                  <option value="open">A fazer</option>
                  <option value="in_progress">Em andamento</option>
                  <option value="done">Concluídas</option>
                </CampoEscolha>
                <Botao
                  variante="contorno"
                  aria-label="Mover selecionadas"
                  disabled={loteEmCurso || bloqueada || !destinoDoLote}
                  onClick={() => void moverSelecionadas()}
                >
                  Mover
                </Botao>
              </div>
            )}
          </BarraDeLote>
          {exclusaoEmLote.montar((acionador, fechar) => (
            <ConfirmarExclusao
              quantidade={selecao.escolhidos.size}
              nome={selecao.escolhidos.size === 1 ? "tarefa" : "tarefas"}
              acionador={acionador}
              aoFechar={fechar}
              aoConfirmar={() => void excluirSelecionadas()}
            />
          ))}
          {conclusao && (
            <div className="tarefas-retorno">
              <Icone nome="concluido" tamanho={18} />
              <span role="status">Tarefa concluída.</span>
              <Botao
                variante="texto"
                disabled={loteEmCurso || bloqueada}
                aria-label={
                  resultadoDoLote?.feitas.length || resultadoDoLote?.movimentos?.length || excluida
                    ? "Desfazer conclusão individual"
                    : undefined
                }
                onClick={() => void desfazerConclusao(conclusao)}
              >
                Desfazer
              </Botao>
              <Botao
                variante="texto"
                aria-label="Dispensar aviso de conclusão"
                onClick={() => setConclusao(null)}
              >
                <Icone nome="fechar" tamanho={16} />
              </Botao>
            </div>
          )}
          <BarraDeLote
            texto={resultadoDoLote?.texto}
            falhas={resultadoDoLote?.falhas}
            tituloFalhas="Não foi possível alterar:"
          >
            {resultadoDoLote && (
              <>
                {resultadoDoLote.movimentos && resultadoDoLote.movimentos.length > 0 && (
                  <Botao
                    variante="contorno"
                    disabled={loteEmCurso}
                    onClick={() => void desfazerMovimentos()}
                  >
                    Desfazer
                  </Botao>
                )}
                {resultadoDoLote.feitas.length > 0 && (
                  <Botao
                    variante="contorno"
                    disabled={loteEmCurso}
                    onClick={() => void desfazerLoteDeTarefas()}
                  >
                    Desfazer
                  </Botao>
                )}
              </>
            )}
          </BarraDeLote>
          {semRecibo
            .filter((tarefa) => tarefa.id !== id)
            .map((tarefa) => (
              <div key={tarefa.id} className="tarefas-aviso">
                <span role="alert">
                  {semConta
                    ? `Não foi salvo. Confira “${tarefa.title}”.`
                    : `Não foi possível confirmar a alteração em ${tarefa.title}.`}
                </span>
                <Botao
                  variante="texto"
                  onClick={() =>
                    void confirmarEnvio(tarefa.id).catch((falha: unknown) => {
                      if (!pendentes.current.has(tarefa.id))
                        setErro(
                          falha instanceof Error ? falha.message : "Não foi possível confirmar.",
                        );
                    })
                  }
                >
                  {semConta ? "Tentar de novo" : "Confirmar alteração anterior"}
                </Botao>
              </div>
            ))}
          {excluida && (
            <p className="tarefas-aviso">
              <span role="status">Tarefa excluída.</span>
              <Botao
                variante="texto"
                disabled={somenteLeitura && !excluida.local}
                onClick={() => void restaurar(excluida.tarefa, excluida.operacao)}
              >
                Desfazer
              </Botao>
            </p>
          )}
          {!tarefas || !hoje ? (
            falhaDaLeitura ? null : (
              <div className="tarefas-carregando">
                {!semConta && <span aria-hidden="true">Carregando tarefas…</span>}
                <Esqueleto rotulo="Carregando tarefas…" />
              </div>
            )
          ) : quadroVisivel ? (
            <Quadro
              tarefas={filtro === "deleted" || filtro === "cancelled" ? [] : (filtradas ?? [])}
              filtro={filtro}
              projeto={(tarefa) => valorDaColuna(tarefa.id)}
              selecao={selecao}
              motivoDeBloqueio={(tarefa) =>
                somenteLeitura && (bloqueada || Boolean(tarefa.source))
                  ? avisoSemServico("Conecte-se à internet para mover tarefas.")
                  : undefined
              }
              criar={criar}
              abrir={abrir}
              preparar={(tarefa, movimento) => {
                const pedido = prepararMovimento(tarefa, movimento);
                const origem = colunaDoQuadro(tarefa.status);
                const coluna = origem && ordenarColunaDoQuadro(tarefas, origem);
                const indice = coluna?.findIndex((item) => item.id === tarefa.id) ?? -1;
                return async () => {
                  const depois = await pedido();
                  if (
                    !tarefa.source &&
                    origem &&
                    origem !== "done" &&
                    movimento.coluna === "done" &&
                    (usarFila(tarefa.id) || depois.version === tarefa.version + 1)
                  ) {
                    setConclusao({
                      antes: tarefa,
                      depois,
                      movimento: { coluna: origem, antesDe: coluna?.[indice + 1]?.id ?? null },
                    });
                  } else setConclusao((atual) => (atual?.antes.id === tarefa.id ? null : atual));
                };
              }}
              {...(acoesDaOrigem && {
                moverNaOrigem: (tarefa: Tarefa, coluna: ColunaDoQuadro) =>
                  naOrigem.abrir({ id: tarefa.id, coluna }),
              })}
              agora={() => relogio.agora()}
              prazo={(tarefa) =>
                textoDaData(
                  tarefa,
                  hoje.hoje,
                  !!tarefa.due_on && tarefa.due_on < hoje.hoje && tarefa.status !== "done",
                )
              }
            />
          ) : (
            <div className="tarefas-painel">
              {colecao.length === 0 && (
                <p className="tarefas-vazia" role={excluidasLocais ? "status" : undefined}>
                  {excluidasLocais ? "Nenhuma tarefa excluída." : "Nenhuma tarefa nesta lista."}
                </p>
              )}
              {colecao.map(({ grupo, tarefas: itens }) => (
                <section className="tarefas-grupo" key={grupo}>
                  <h2>
                    {grupos[grupo]}
                    <span>
                      {itens.length} {itens.length === 1 ? "tarefa" : "tarefas"}
                    </span>
                  </h2>
                  <ul>
                    {itens.slice(0, quantidade).map((tarefa) => (
                      <li className="tarefas-linha" data-situacao={tarefa.status} key={tarefa.id}>
                        <div
                          className="tarefas-nome"
                          onMouseDownCapture={(evento) => {
                            // O WebKit tira o foco do menu antes de entregar o clique ao item.
                            if (
                              evento.target instanceof Element &&
                              evento.target.closest('[role="menuitem"]')
                            )
                              evento.preventDefault();
                          }}
                        >
                          {!excluidasLocais && (
                            <span className="tarefas-selecionar">
                              <Selecao
                                somenteCaixa
                                data-selecao-lote=""
                                rotulo={`Selecionar ${tarefa.title}`}
                                checked={selecao.escolhidos.has(tarefa.id)}
                                onChange={() => {}}
                                onKeyDown={(evento) => selecao.teclado(evento, tarefa.id)}
                                onClick={(evento) =>
                                  selecao.escolher(tarefa.id, {
                                    intervalo: evento.shiftKey,
                                    adicionar: true,
                                  })
                                }
                              />
                            </span>
                          )}
                          {filtro !== "deleted" &&
                            tarefa.status !== "cancelled" &&
                            !tarefa.source && (
                              <Selecao
                                data-comando="tarefas.concluir"
                                somenteCaixa
                                rotulo={`${tarefa.status === "done" ? "Reabrir" : "Concluir"} ${tarefa.title}`}
                                checked={tarefa.status === "done"}
                                disabled={bloqueada}
                                aria-describedby={bloqueada ? motivoIndisponivel : undefined}
                                onChange={() =>
                                  void agirNaLista(
                                    tarefa,
                                    tarefa.status === "done" ? "Reabrir" : "Concluir",
                                  )
                                }
                              />
                            )}
                          {filtro === "deleted" ? (
                            <span className="tarefas-excluida">{tarefa.title}</span>
                          ) : (
                            <MenuDeContexto
                              rotulo={`Menu da tarefa ${tarefa.title}`}
                              acoes={[
                                {
                                  id: "abrir",
                                  texto: "Abrir",
                                  executar: () => selecao.elementos.current.get(tarefa.id)?.click(),
                                },
                                {
                                  id: "selecionar",
                                  texto: "Selecionar",
                                  executar: () => selecao.escolher(tarefa.id, { adicionar: true }),
                                },
                                ...(!tarefa.source
                                  ? acoesDisponiveis(tarefa.status).map((acao) => ({
                                      id: acao,
                                      texto: acao,
                                      desabilitada: bloqueada,
                                      executar: () => void agirNaLista(tarefa, acao),
                                    }))
                                  : []),
                              ]}
                            >
                              <button
                                type="button"
                                className="tarefas-abrir"
                                data-tarefa={tarefa.id}
                                ref={(elemento) => {
                                  if (elemento) selecao.elementos.current.set(tarefa.id, elemento);
                                  else selecao.elementos.current.delete(tarefa.id);
                                }}
                                onKeyDown={(evento) => selecao.teclado(evento, tarefa.id)}
                                onClick={(evento) => {
                                  if (evento.shiftKey || evento.metaKey || evento.ctrlKey) {
                                    evento.preventDefault();
                                    selecao.escolher(tarefa.id, {
                                      intervalo: evento.shiftKey,
                                      adicionar: evento.metaKey || evento.ctrlKey,
                                    });
                                  } else abrir(tarefa, evento.currentTarget);
                                }}
                              >
                                {tarefa.title}
                              </button>
                            </MenuDeContexto>
                          )}
                        </div>
                        <span className="tarefas-contexto">
                          {colunaExtra && (
                            <span className="tarefas-extra" title={colunaExtra.titulo}>
                              {miniaturaDaColuna(tarefa.id)}
                              {valorDaColuna(tarefa.id)}
                            </span>
                          )}
                          {tarefa.source && (
                            <span className="tarefas-procedencia">
                              <Icone nome="vinculo" tamanho={16} />
                              {tarefa.source.name}
                            </span>
                          )}
                          <span
                            className={
                              tarefa.source || !["open", "done"].includes(tarefa.status)
                                ? "tarefas-etiqueta"
                                : "tarefas-etiqueta leitor"
                            }
                            data-situacao={tarefa.status}
                          >
                            {tarefa.source?.original_status ?? nomesDasSituacoes[tarefa.status]}
                            {tarefa.source?.pending && " · Delegação pendente"}
                            {tarefa.source &&
                              "outdated" in tarefa.source &&
                              tarefa.source.outdated === true &&
                              " · Desatualizada"}
                          </span>
                        </span>
                        <span
                          className={`tarefas-prazo${grupo === "atrasadas" ? " tarefas-prazo--atrasado" : ""}`}
                          title={textoDaData(tarefa, hoje.hoje, grupo === "atrasadas")}
                        >
                          <span className="leitor">
                            {textoDaData(tarefa, hoje.hoje, grupo === "atrasadas")}
                          </span>
                          <span aria-hidden="true">
                            {grupo === "atrasadas" && <Icone nome="aviso" tamanho={16} />}
                            {prazoCurto(tarefa, hoje.hoje)}
                          </span>
                        </span>
                        {avisoDoEnvio?.(tarefa)}
                        <span
                          className={
                            filtro === "deleted"
                              ? "tarefas-situacao tarefas-restaurar"
                              : "tarefas-situacao"
                          }
                        >
                          {tarefa.source ? null : filtro === "deleted" ? (
                            <Botao
                              variante="texto"
                              disabled={somenteLeitura}
                              aria-describedby={somenteLeitura ? motivoIndisponivel : undefined}
                              onClick={() => void restaurar(tarefa)}
                            >
                              Restaurar
                            </Botao>
                          ) : (
                            <CampoEscolha
                              id={`acao-${tarefa.id}`}
                              rotulo={`Ações de ${tarefa.title}`}
                              disabled={bloqueada}
                              aria-describedby={bloqueada ? motivoIndisponivel : undefined}
                              variante="linha"
                              value=""
                              onChange={(evento) => {
                                const acao = evento.currentTarget.value as Acao | "";
                                if (acao) void agirNaLista(tarefa, acao);
                              }}
                            >
                              <option value="">Ações</option>
                              {acoesDisponiveis(tarefa.status).map((acao) => (
                                <option value={acao} key={acao}>
                                  {acao}
                                </option>
                              ))}
                            </CampoEscolha>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {itens.length > quantidade && (
                    <Botao variante="texto" onClick={() => setQuantidade((antes) => antes + 100)}>
                      Mostrar mais {grupos[grupo]}
                    </Botao>
                  )}
                </section>
              ))}
              {!excluidasLocais && (
                <Botao
                  ref={retorno}
                  className="tarefas-adicionar"
                  variante="texto"
                  onClick={criar}
                  disabled={bloqueada}
                  aria-describedby={bloqueada ? motivoIndisponivel : undefined}
                >
                  <Icone nome="mais" /> Adicionar tarefa
                </Botao>
              )}
            </div>
          )}
          {levada &&
            naOrigem.montar((pedida, fechar) =>
              acoesDaOrigem?.(levada, () => setRevisao((valor) => valor + 1), {
                coluna: pedida.coluna,
                aoFechar: fechar,
              }),
            )}
          {externaAberta && id && (
            <DetalheDeOrigem
              key={`${id}:${vez}`}
              tarefa={externaAberta}
              acoes={(aposFechar) => (
                <>
                  {acoesExtras
                    ?.filter(
                      (acao) =>
                        !acao.posicao && acao.origens?.includes(externaAberta.source?.id ?? ""),
                    )
                    .map(({ id: idDaAcao, Acao }) => (
                      <LimiteDaAcaoRegistrada key={idDaAcao}>
                        <Acao tarefa={externaAberta} aposFechar={aposFechar} />
                      </LimiteDaAcaoRegistrada>
                    ))}
                  {acoesDaOrigem?.(externaAberta, () => setRevisao((valor) => valor + 1))}
                </>
              )}
              caminho={acoesExtras
                ?.filter(
                  (acao) =>
                    acao.posicao === "caminho" &&
                    acao.origens?.includes(externaAberta.source?.id ?? ""),
                )
                .map(({ id: idDaAcao, Acao }) => (
                  <LimiteDaAcaoRegistrada key={idDaAcao}>
                    <Acao tarefa={externaAberta} />
                  </LimiteDaAcaoRegistrada>
                ))}
              acoesRodape={(aposFechar) =>
                acoesExtras
                  ?.filter(
                    (acao) =>
                      acao.posicao === "rodape" &&
                      (!acao.somenteConcluida || externaAberta.status === "done") &&
                      acao.origens?.includes(externaAberta.source?.id ?? ""),
                  )
                  .map(({ id: idDaAcao, Acao }) => (
                    <LimiteDaAcaoRegistrada key={idDaAcao}>
                      <Acao tarefa={externaAberta} aposFechar={aposFechar} />
                    </LimiteDaAcaoRegistrada>
                  ))
              }
              aoFechar={() => fecharDaVez(id)}
            />
          )}
          {id && tarefas && !externaAberta && (
            <Detalhe
              key={`${id}:${vez}`}
              id={id}
              projeto={valorDaColuna(id)}
              indisponivel={bloqueada}
              salvarLocal={
                usarFila(id) && escritaLocal?.alterarLocal
                  ? async (tarefa, changes) => {
                      if (emEnvio.current.has(tarefa.id))
                        throw new Error("Aguarde a alteração em andamento.");
                      const resultado = await escritaLocal.alterarLocal?.(
                        tarefa,
                        "editarTarefa",
                        changes,
                      );
                      if (resultado?.operationId) esquecerConfirmacao(tarefa.id);
                      return resultado?.tarefa ?? null;
                    }
                  : undefined
              }
              motivoIndisponivel={motivoIndisponivel}
              acoesExtras={somenteLeitura ? [] : acoesExtras?.filter((acao) => !acao.somenteOrigem)}
              acionador={acionador.current?.id === id ? acionador.current.botao : null}
              focoAlternativo={{
                get current() {
                  return detailWithoutFocus.current === vez ? null : alvoDaTarefa(id);
                },
              }}
              aoFechar={() => fecharDaVez(id)}
              aoAtualizar={atualizar}
              aoExcluir={excluir}
              aoExecutar={executarComAviso}
              confirmarEnvio={
                semRecibo.some((tarefa) => tarefa.id === id) ? () => confirmarEnvio(id) : undefined
              }
            />
          )}
        </>
      )}
    </section>
  );
}
