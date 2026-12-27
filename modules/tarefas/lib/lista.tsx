"use client";

import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import {
  Botao,
  CampoEscolha,
  Esqueleto,
  Icone,
  Selecao,
  useAdotarCampo,
  useCliqueAntesDaCarga,
} from "@app/ui";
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
import { Detalhe } from "./detalhe.tsx";
import { DetalheDeOrigem } from "./detalhe-origem.tsx";
import type { EscritaDeTarefasNoPainel } from "./escrita-local.ts";
import { MovimentoConflito, MovimentoRecusado, Quadro } from "./quadro.tsx";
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
const desenhoDaSituacao = {
  open: "circulo-tracejado",
  in_progress: "circulo-ponto",
  paused: "pausa",
  done: "concluido",
  cancelled: "fechar",
} as const;

const escreverDia = new Intl.DateTimeFormat("pt-BR", {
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
const alterarEndereco = (nome: string, valor: string | null) => {
  const url = new URL(location.href);
  if (valor) url.searchParams.set(nome, valor);
  else url.searchParams.delete(nome);
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
};

const SEM_VALOR = () => "";
const useSemColuna = () => SEM_VALOR;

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

export function ListaDeTarefas({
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
  const campoFiltro = useRef<HTMLSelectElement>(null);
  const botaoDeNova = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botaoDeNova, "nova-tarefa");
  const [filtro, setFiltro] = useState("");
  const [filtroOrigem, setFiltroOrigem] = useState("");
  const [origens, setOrigens] = useState<readonly { id: string; name: string }[]>([]);
  useAdotarCampo(campoFiltro, (valor) => {
    if (valor) {
      alterarEndereco("situacao", valor);
      setFiltro(valor);
    }
  });
  const [visao, setVisao] = useState<"lista" | "quadro">("lista");
  const [id, setId] = useState<string | null>(null);
  const [tarefas, setTarefas] = useState<Tarefa[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroDeLeitura, setErroDeLeitura] = useState<string | null>(null);
  const ultimoFiltro = useRef(filtro);
  const [revisao, setRevisao] = useState(0);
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
  const focoAposReleitura = useRef<string | null>(null);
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
    const focarDepois = () => {
      const tarefa = focoAposReleitura.current;
      if (tarefa) {
        focoAposReleitura.current = null;
        requestAnimationFrame(() => focarTarefa(tarefa));
      }
    };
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
        const resposta = valor as { tarefas: Tarefa[]; sources?: { id: string; name: string }[] };
        setOrigens(resposta.sources ?? []);
        setTarefas(resposta.tarefas);
      } catch (falha) {
        if (!aceitarResposta()) return;
        setErroDeLeitura(
          falha instanceof FalhaDeDados ? falha.message : "Não foi possível carregar as tarefas.",
        );
      }
      focarDepois();
    })();
    leiturasEmCurso.current.set(filtro, pedido);
    void pedido.finally(() => {
      if (leiturasEmCurso.current.get(filtro) === pedido) leiturasEmCurso.current.delete(filtro);
    });
    return () => {
      ativo = false;
    };
  }, [porta, filtro, revisao, focarTarefa]);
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
      pendentes.current.delete(id);
      return recibo;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) esquecerConfirmacao(id);
      else pendentes.current.set(id, { tarefa, operacao: envio });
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
        throw new MovimentoRecusado("Esta origem precisa de internet para ordenar tarefas.");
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
        return;
      }
      const recibo = tarefa.source ? await porta.enviar(operacao) : await enviar(tarefa, operacao);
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
      if (!status) return;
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
  const agirNaLista = async (tarefa: Tarefa, acao: Acao) => {
    if (bloqueada) return;
    if (emEnvio.current.has(tarefa.id)) return;
    setErro(null);
    const jaPendia = pendentes.current.get(tarefa.id);
    try {
      if (await executar(tarefa, acao)) requestAnimationFrame(() => focarTarefa(tarefa.id));
    } catch (falha) {
      // O envio desta vez que ficou sem resposta já aparece em "Confirmar alteração anterior". A
      // recusa de outra ação, com uma confirmação pendente, precisa ser dita: nada foi guardado.
      const pendencia = pendentes.current.get(tarefa.id);
      if (!pendencia || pendencia === jaPendia)
        setErro(falha instanceof Error ? falha.message : "Não foi possível atualizar.");
    }
  };
  const excluir = async (tarefa: Tarefa) => {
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
  const restaurar = async (tarefa: Tarefa, anterior?: Operacao) => {
    if (excluida?.local && anterior && escritaLocal?.desfazerLocal) {
      try {
        await escritaLocal.desfazerLocal(anterior.operation_id);
        setExcluida(null);
        setRevisao((valor) => valor + 1);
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
      focoAposReleitura.current = tarefa.id;
      setRevisao((valor) => valor + 1);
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
  const [naOrigem, setNaOrigem] = useState<{ id: string; coluna: ColunaDoQuadro } | null>(null);
  const levada = naOrigem && tarefas?.find((tarefa) => tarefa.id === naOrigem.id);
  const abrir = (tarefa: Tarefa, botao: HTMLButtonElement) => {
    acionador.current = { id: tarefa.id, botao };
    alterarEndereco("tarefa", tarefa.id);
    setId(tarefa.id);
  };
  const fechar = (fechada: string) => {
    if (lerParametro("tarefa") === fechada) alterarEndereco("tarefa", null);
    setId((atual) => (atual === fechada ? null : atual));
    if (acionador.current?.id === fechada) acionador.current = null;
  };
  const quadroVisivel = visao === "quadro";
  const dia = hoje?.hoje;
  const totalHoje = hoje?.tarefas.length ?? 0;
  const feitasHoje = hoje?.concluidas ?? 0;
  const contagem = `${feitasHoje} de ${totalHoje} concluídas`;
  const filtradas = tarefas?.filter(
    (tarefa) =>
      !filtroOrigem ||
      (filtroOrigem === "@pessoal" ? !tarefa.source : tarefa.source?.id === filtroOrigem),
  );
  const externaAberta = id
    ? tarefas?.find((tarefa) => tarefa.id === id && tarefa.source)
    : undefined;
  const colecao =
    filtradas?.length && hoje
      ? filtro === "cancelled" || filtro === "deleted"
        ? [{ grupo: filtro, tarefas: filtradas }]
        : agruparTarefas(filtradas, hoje.hoje, hoje.fuso)
      : [];
  const falhaDaLeitura =
    erroDeLeitura ?? (!hoje && erroDoDia ? "Não foi possível carregar as tarefas." : null);
  return (
    <section className="tarefas-lista" data-visao={visao} ref={lista}>
      <div className="tarefas-topo">
        <h1 ref={cabecalho} tabIndex={-1}>
          Tarefas
        </h1>
        <Botao
          variante="principal"
          data-comando="tarefas.nova"
          onClick={criar}
          disabled={!hoje || bloqueada}
          aria-describedby={bloqueada ? motivoIndisponivel : undefined}
          ref={botaoDeNova}
          {...antesDaCarga}
        >
          <Icone nome="mais" /> Nova tarefa
        </Botao>
      </div>
      {somenteLeitura && origens.length > 0 && (
        <p role="status">
          Tarefas de {origens.map((origem) => origem.name).join(", ")} precisam de internet.
        </p>
      )}
      <div className="tarefas-barra">
        <fieldset aria-label="Visualização" className="tarefas-visualizacao">
          {(["lista", "quadro"] as const).map((modo) => (
            <BotaoDeVisao
              key={modo}
              modo={modo}
              ativa={visao === modo}
              escolher={() => {
                alterarEndereco("visualizacao", modo === "quadro" ? modo : null);
                setVisao(modo);
              }}
            />
          ))}
        </fieldset>
        {dia && (
          <time dateTime={dia} className="tarefas-data">
            Hoje, {escreverDia.format(new Date(`${dia}T00:00:00Z`))}
          </time>
        )}
        {totalHoje > 0 && (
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
        {origens.length > 0 && (
          <CampoEscolha
            id="filtro-origem"
            rotulo="Origem"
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
            alterarEndereco("situacao", valor || null);
            setFiltro(valor);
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
        {acoesDaBarra?.map(({ id: idDaAcao, Acao }) => (
          <LimiteDaAcaoRegistrada key={idDaAcao}>
            <Acao />
          </LimiteDaAcaoRegistrada>
        ))}
      </div>
      {(erro || falhaDaLeitura) && (
        <div role="alert">
          {falhaDaLeitura ?? erro}{" "}
          <Botao
            variante="texto"
            onClick={() => {
              setErro(null);
              if (!hoje && erroDoDia) relerDia();
              setRevisao((n) => n + 1);
            }}
          >
            Tentar de novo
          </Botao>
        </div>
      )}
      {semRecibo
        .filter((tarefa) => tarefa.id !== id)
        .map((tarefa) => (
          <div key={tarefa.id} role="alert">
            Não foi possível confirmar a alteração em {tarefa.title}.{" "}
            <Botao
              variante="texto"
              onClick={() =>
                void confirmarEnvio(tarefa.id).catch((falha: unknown) => {
                  if (!pendentes.current.has(tarefa.id))
                    setErro(falha instanceof Error ? falha.message : "Não foi possível confirmar.");
                })
              }
            >
              Confirmar alteração anterior
            </Botao>
          </div>
        ))}
      {excluida && (
        <p role="status">
          Tarefa excluída.{" "}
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
          <Esqueleto rotulo="Carregando tarefas…" />
        )
      ) : quadroVisivel ? (
        <Quadro
          tarefas={filtro === "deleted" || filtro === "cancelled" ? [] : (filtradas ?? [])}
          filtro={filtro}
          criar={criar}
          abrir={abrir}
          preparar={prepararMovimento}
          {...(acoesDaOrigem && {
            moverNaOrigem: (tarefa: Tarefa, coluna: ColunaDoQuadro) =>
              setNaOrigem({ id: tarefa.id, coluna }),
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
        <div
          className="tarefas-painel"
          data-origens={origens.length > 0 ? "sim" : undefined}
          data-coluna-extra={colunaExtra ? "" : undefined}
        >
          <div className="tarefas-cabecalho">
            <span>Tarefa</span>
            {colunaExtra && <span>{colunaExtra.titulo}</span>}
            <span>Prazo</span>
            {origens.length > 0 && <span>Origem</span>}
            <span>Situação</span>
            <span />
          </div>
          {colecao.length === 0 && <p className="tarefas-vazia">Nenhuma tarefa nesta lista.</p>}
          {colecao.map(({ grupo, tarefas: itens }) => (
            <section className="tarefas-grupo" key={grupo}>
              <h2>
                {grupos[grupo]} · {itens.length}
              </h2>
              <ul>
                {itens.slice(0, quantidade).map((tarefa) => (
                  <li className="tarefas-linha" data-situacao={tarefa.status} key={tarefa.id}>
                    <div className="tarefas-nome">
                      {filtro !== "deleted" && tarefa.status !== "cancelled" && !tarefa.source && (
                        <Selecao
                          somenteCaixa
                          data-comando="tarefas.concluir"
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
                        <span>{tarefa.title}</span>
                      ) : (
                        <button
                          type="button"
                          className="tarefas-abrir"
                          data-tarefa={tarefa.id}
                          onClick={(evento) => abrir(tarefa, evento.currentTarget)}
                        >
                          {tarefa.title}
                        </button>
                      )}
                    </div>
                    {colunaExtra && (
                      <span className="tarefas-extra">{valorDaColuna(tarefa.id)}</span>
                    )}
                    <span
                      className={`tarefas-prazo${grupo === "atrasadas" ? " tarefas-prazo--atrasado" : ""}`}
                    >
                      {dia && textoDaData(tarefa, dia, grupo === "atrasadas")}
                      {avisoDoEnvio?.(tarefa)}
                    </span>
                    {origens.length > 0 && <span>{tarefa.source?.name ?? "Pessoal"}</span>}
                    <span
                      className={
                        filtro === "deleted"
                          ? "tarefas-situacao tarefas-restaurar"
                          : "tarefas-situacao"
                      }
                    >
                      <span className="tarefas-etiqueta" data-situacao={tarefa.status}>
                        <Icone nome={desenhoDaSituacao[tarefa.status]} />
                        {tarefa.source?.original_status ?? nomesDasSituacoes[tarefa.status]}
                      </span>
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
                    {filtro !== "deleted" && <Icone nome="avancar" className="tarefas-seta" />}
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
        </div>
      )}
      {naOrigem &&
        levada &&
        acoesDaOrigem?.(levada, () => setRevisao((valor) => valor + 1), {
          coluna: naOrigem.coluna,
          aoFechar: () => setNaOrigem(null),
        })}
      {externaAberta && id && (
        <DetalheDeOrigem
          tarefa={externaAberta}
          acoes={acoesDaOrigem?.(externaAberta, () => setRevisao((valor) => valor + 1))}
          aoFechar={() => fechar(id)}
        />
      )}
      {id && tarefas && !externaAberta && (
        <Detalhe
          key={id}
          id={id}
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
          acoesExtras={somenteLeitura ? [] : acoesExtras}
          acionador={acionador.current?.id === id ? acionador.current.botao : null}
          focoAlternativo={{
            get current() {
              return alvoDaTarefa(id);
            },
          }}
          aoFechar={() => fechar(id)}
          aoAtualizar={atualizar}
          aoExcluir={excluir}
          aoExecutar={executar}
          confirmarEnvio={
            semRecibo.some((tarefa) => tarefa.id === id) ? () => confirmarEnvio(id) : undefined
          }
        />
      )}
    </section>
  );
}
