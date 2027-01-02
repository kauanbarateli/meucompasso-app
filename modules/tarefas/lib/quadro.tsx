import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { avisoSemConcluir, Botao, Icone, Selecao } from "@app/ui";
import { MenuDeContexto } from "@app/ui/menu-de-contexto";
import type { useSelecaoMultipla } from "@app/ui/selecao-multipla";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  COLUNAS_DO_QUADRO,
  type ColunaDoQuadro,
  colunaDoQuadro,
  type MovimentoDoQuadro,
  ordenarColunaDoQuadro,
  planejarOrdemNoQuadro,
  situacaoDoMovimento,
  type Tarefa,
} from "../dominio.ts";
import { useSemConta } from "./sem-conta.tsx";
import "./quadro.css";

const colunas = {
  open: { nome: "A fazer", icone: "circulo-tracejado", acao: "Iniciar", destino: "in_progress" },
  in_progress: { nome: "Em andamento", icone: "circulo-ponto", acao: "Concluir", destino: "done" },
  done: { nome: "Concluídas", icone: "concluido", acao: "Reabrir", destino: "open" },
} as const;

export class MovimentoRecusado extends Error {}
/** Uma concorrência já foi respondida: só um novo gesto pode pedir outro movimento. */
export class MovimentoConflito extends Error {}

const INICIAIS: Record<ColunaDoQuadro, number> = { open: 30, in_progress: 30, done: 20 };
const LOTE = 20;
const seletor = (id: Id) => `[data-alca-quadro="${CSS.escape(id)}"]`;

type Pedido = {
  tarefa: Tarefa;
  destino: MovimentoDoQuadro;
  enviar: () => Promise<void>;
};
type Fila = { atual: Pedido; proxima?: Pedido };
type Falha = { fila: Fila; mensagem: string; podeTentar?: boolean };
type Arraste = {
  tarefa: Tarefa;
  origem: ColunaDoQuadro;
  destino: MovimentoDoQuadro;
};
type Ponteiro = {
  id: number;
  x: number;
  y: number;
  arraste: Arraste;
  quadro: number | null;
  iniciou: boolean;
};

type Props = {
  tarefas: readonly Tarefa[];
  filtro: string;
  criar: (evento: MouseEvent<HTMLButtonElement>) => void;
  abrir: (tarefa: Tarefa, botao: HTMLButtonElement) => void;
  preparar: (tarefa: Tarefa, movimento: MovimentoDoQuadro) => () => Promise<void>;
  agora: () => Instante;
  prazo: (tarefa: Tarefa) => string;
  projeto: (tarefa: Tarefa) => string;
  selecao: ReturnType<typeof useSelecaoMultipla>;
  motivoDeBloqueio?: (tarefa: Tarefa) => string | undefined;
  /**
   * Para onde vai o pedido de mudar a situação de uma tarefa de fora. O cartão não sai do lugar:
   * só muda quando a origem confirmar. Sem isto, a situação é só da origem.
   */
  moverNaOrigem?: (tarefa: Tarefa, coluna: ColunaDoQuadro) => void;
};

function mostrarMovimentos(
  linhas: readonly Tarefa[],
  pedidos: ReadonlyMap<Id, Pedido>,
  agora: () => Instante,
) {
  let atuais = [...linhas];
  for (const { tarefa, destino } of pedidos.values()) {
    const base = atuais.find(({ id }) => id === tarefa.id) ?? tarefa;
    const status = situacaoDoMovimento(base.status, destino.coluna);
    if (!status) continue;
    const posicoes = new Map(
      planejarOrdemNoQuadro(atuais, base.id, destino).map(({ id, position }) => [id, position]),
    );
    atuais = [
      ...atuais.filter(({ id }) => id !== base.id),
      {
        ...base,
        status,
        completed_at: status === "done" ? (base.completed_at ?? agora()) : null,
      },
    ].map((item) => {
      const position = posicoes.get(item.id);
      return position ? { ...item, position } : item;
    });
  }
  return atuais;
}

function limitar(coluna: ColunaDoQuadro, itens: Tarefa[], limite: number) {
  if (coluna !== "done" || itens.length <= limite) return itens.slice(0, limite);
  const recentes = new Set(
    [...itens]
      .sort((a, b) => (b.completed_at ?? "").localeCompare(a.completed_at ?? ""))
      .slice(0, limite)
      .map(({ id }) => id),
  );
  return itens.filter(({ id }) => recentes.has(id));
}

export function Quadro({
  tarefas,
  filtro,
  criar,
  abrir,
  preparar,
  agora,
  prazo,
  projeto,
  moverNaOrigem,
  selecao,
  motivoDeBloqueio,
}: Props) {
  const nome = useId();
  const raiz = useRef<HTMLDivElement>(null);
  const [limites, setLimites] = useState(INICIAIS);
  const [arraste, setArraste] = useState<Arraste | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const [movimentos, setMovimentos] = useState<ReadonlyMap<Id, Pedido>>(new Map());
  const [falhas, setFalhas] = useState<ReadonlyMap<Id, Falha>>(new Map());
  const filas = useRef(new Map<Id, Fila>());
  const ponteiro = useRef<Ponteiro | null>(null);
  const suprimirClique = useRef(false);
  const [fixados, setFixados] = useState<ReadonlySet<Id>>(new Set());
  const focar = useRef<{ id: Id; coluna: ColunaDoQuadro } | null>(null);

  const atuais = mostrarMovimentos(tarefas, movimentos, agora).filter(
    (tarefa) => !filtro || tarefa.status === filtro,
  );
  const porColuna = COLUNAS_DO_QUADRO.map((coluna) => {
    const itens = ordenarColunaDoQuadro(atuais, coluna);
    const visiveis = limitar(coluna, itens, limites[coluna]);
    const ids = new Set(visiveis.map(({ id }) => id));
    return { coluna, itens, visiveis: itens.filter(({ id }) => ids.has(id) || fixados.has(id)) };
  });

  const vistos = (coluna: ColunaDoQuadro) =>
    porColuna.find((grupo) => grupo.coluna === coluna)?.visiveis ?? [];

  useLayoutEffect(() => {
    const pedido = focar.current;
    if (!pedido) return;
    focar.current = null;
    const elemento = raiz.current?.querySelector<HTMLElement>(seletor(pedido.id));
    const alternativa = raiz.current?.querySelector<HTMLElement>(
      `[data-titulo-coluna="${pedido.coluna}"]`,
    );
    (elemento ?? alternativa)?.focus();
  });
  useEffect(
    () => () => {
      const quadro = ponteiro.current?.quadro;
      if (quadro !== null && quadro !== undefined) cancelAnimationFrame(quadro);
    },
    [],
  );

  function atualizarMovimento(id: Id, pedido: Pedido | null) {
    setMovimentos((anteriores) => {
      const proximos = new Map(anteriores);
      if (pedido) proximos.set(id, pedido);
      else proximos.delete(id);
      return proximos;
    });
  }

  function limparFalha(id: Id) {
    setFalhas((anteriores) => {
      if (!anteriores.has(id)) return anteriores;
      const proximas = new Map(anteriores);
      proximas.delete(id);
      return proximas;
    });
  }

  async function gravar(id: Id, fila: Fila) {
    filas.current.set(id, fila);
    try {
      for (;;) {
        await fila.atual.enviar();
        const proxima = fila.proxima;
        if (!proxima) break;
        fila.atual = proxima;
        delete fila.proxima;
      }
      setAnuncio(`Cartão movido para ${colunas[fila.atual.destino.coluna].nome}.`);
    } catch (falha) {
      if (falha instanceof MovimentoRecusado) return;
      const mensagem =
        falha instanceof Error
          ? falha.message
          : avisoSemConcluir("Confira a conexão e tente de novo.", falha);
      setFalhas((anteriores) =>
        new Map(anteriores).set(id, {
          fila,
          mensagem,
          podeTentar: !(falha instanceof MovimentoConflito),
        }),
      );
      const origem = colunaDoQuadro(fila.atual.tarefa.status);
      if (
        origem &&
        (document.activeElement === document.body || document.activeElement?.matches(seletor(id)))
      )
        focar.current = { id, coluna: origem };
    } finally {
      filas.current.delete(id);
      atualizarMovimento(id, null);
    }
  }

  function mover(tarefa: Tarefa, destino: MovimentoDoQuadro) {
    const motivo = motivoDeBloqueio?.(tarefa);
    if (motivo) return setAnuncio(motivo);
    if (tarefa.source && colunaDoQuadro(tarefa.status) !== destino.coluna) {
      if ("outdated" in tarefa.source && tarefa.source.outdated === true)
        return setAnuncio("Tarefa desatualizada. Confira a conexão em Ajustes.");
      if (!moverNaOrigem) return setAnuncio("A situação desta tarefa é definida na origem.");
      setAnuncio("Confira a mudança antes de ela ir para a origem.");
      moverNaOrigem(tarefa, destino.coluna);
      return;
    }
    setFixados(new Set([tarefa.id]));
    const pedido = { tarefa, destino, enviar: preparar(tarefa, destino) };
    const fila = filas.current.get(tarefa.id);
    focar.current = { id: tarefa.id, coluna: destino.coluna };
    atualizarMovimento(tarefa.id, pedido);
    if (fila) {
      fila.proxima = pedido;
      return;
    }
    const falha = falhas.get(tarefa.id);
    limparFalha(tarefa.id);
    void gravar(
      tarefa.id,
      falha && falha.podeTentar !== false
        ? { atual: falha.fila.atual, proxima: pedido }
        : { atual: pedido },
    );
  }

  function tentarDeNovo(id: Id, { fila }: Falha) {
    const pedido = fila.proxima ?? fila.atual;
    limparFalha(id);
    focar.current = { id, coluna: pedido.destino.coluna };
    atualizarMovimento(id, pedido);
    void gravar(id, fila);
  }

  const candidatos = (tarefa: Tarefa, coluna: ColunaDoQuadro) =>
    (porColuna.find((grupo) => grupo.coluna === coluna)?.itens ?? []).filter(
      ({ id }) => id !== tarefa.id,
    );
  function indicar(movendo: Arraste, destino: ColunaDoQuadro, indice: number) {
    const disponiveis = candidatos(movendo.tarefa, destino);
    const posicao = Math.max(0, Math.min(indice, disponiveis.length));
    const proxima = {
      ...movendo,
      destino: { coluna: destino, antesDe: disponiveis[posicao]?.id ?? null },
    };
    setArraste(proxima);
    setAnuncio(
      `De ${colunas[movendo.origem].nome} para ${colunas[destino].nome}, posição ${posicao + 1}.`,
    );
    return proxima;
  }

  function inicio(tarefa: Tarefa, origem: ColunaDoQuadro): Arraste {
    const itens = porColuna.find((grupo) => grupo.coluna === origem)?.itens ?? [];
    const indice = itens.findIndex(({ id }) => id === tarefa.id);
    return { tarefa, origem, destino: { coluna: origem, antesDe: itens[indice + 1]?.id ?? null } };
  }

  function teclado(
    evento: KeyboardEvent<HTMLButtonElement>,
    tarefa: Tarefa,
    origem: ColunaDoQuadro,
  ) {
    if (evento.key === " " && !evento.repeat) {
      evento.preventDefault();
      if (arraste?.tarefa.id === tarefa.id) {
        setArraste(null);
        const original = inicio(tarefa, origem).destino;
        if (
          original.coluna !== arraste.destino.coluna ||
          original.antesDe !== arraste.destino.antesDe
        )
          mover(tarefa, arraste.destino);
        return;
      }
      setArraste(inicio(tarefa, origem));
      setAnuncio(
        `Cartão em ${colunas[origem].nome}, posição ${vistos(origem).findIndex(({ id }) => id === tarefa.id) + 1}. Use esquerda e direita para mudar de coluna, cima e baixo para mudar de posição, Espaço para soltar ou Escape para cancelar.`,
      );
      return;
    }
    if (arraste?.tarefa.id !== tarefa.id) return;
    if (evento.key === "Escape") {
      evento.preventDefault();
      const p = ponteiro.current;
      ponteiro.current = null;
      if (p?.quadro != null) cancelAnimationFrame(p.quadro);
      setArraste(null);
      setAnuncio("Movimento cancelado.");
      return;
    }
    const posicao = COLUNAS_DO_QUADRO.indexOf(arraste.destino.coluna);
    const lista = candidatos(tarefa, arraste.destino.coluna);
    const antes = lista.findIndex(({ id }) => id === arraste.destino.antesDe);
    const indice = antes < 0 ? lista.length : antes;
    const horizontal = evento.key === "ArrowLeft" ? -1 : evento.key === "ArrowRight" ? 1 : 0;
    const vertical = evento.key === "ArrowUp" ? -1 : evento.key === "ArrowDown" ? 1 : 0;
    if (!horizontal && !vertical) return;
    evento.preventDefault();
    if (tarefa.source && horizontal && !moverNaOrigem) {
      setAnuncio("A situação desta tarefa é definida na origem.");
      return;
    }
    const coluna = COLUNAS_DO_QUADRO[posicao + horizontal] ?? arraste.destino.coluna;
    indicar(arraste, coluna, indice + vertical);
  }

  function mirar(p: Ponteiro) {
    const alvo = document.elementFromPoint(p.x, p.y);
    const secao = alvo?.closest<HTMLElement>("[data-coluna-quadro]");
    if (!secao || !raiz.current?.contains(secao)) return false;
    const coluna = COLUNAS_DO_QUADRO.find((item) => item === secao.dataset.colunaQuadro);
    if (!coluna) return false;
    if (p.arraste.tarefa.source && !moverNaOrigem && coluna !== p.arraste.origem) return false;
    const lista = candidatos(p.arraste.tarefa, coluna);
    const cartao = alvo?.closest<HTMLElement>("[data-cartao-quadro]");
    if (cartao?.dataset.cartaoQuadro === p.arraste.tarefa.id || alvo?.closest(".quadro-destino"))
      return true;
    if (!cartao && secao.querySelector("[data-cartao-quadro]")) return true;
    const indice = lista.findIndex(({ id }) => id === cartao?.dataset.cartaoQuadro);
    const caixa = cartao?.getBoundingClientRect();
    const posicao =
      indice < 0 || !caixa ? lista.length : indice + (p.y > caixa.top + caixa.height / 2 ? 1 : 0);
    const antesDe = lista[posicao]?.id ?? null;
    if (p.arraste.destino.coluna !== coluna || p.arraste.destino.antesDe !== antesDe)
      p.arraste = indicar(p.arraste, coluna, posicao);
    return true;
  }

  function rolar(p: Ponteiro) {
    const passo = p.y < 58 ? -12 : p.y > innerHeight - 58 ? 12 : 0;
    if (!passo || p.quadro !== null) return;
    p.quadro = requestAnimationFrame(() => {
      p.quadro = null;
      if (ponteiro.current !== p) return;
      window.scrollBy(0, passo);
      mirar(p);
      rolar(p);
    });
  }

  function pegar(evento: PointerEvent<HTMLButtonElement>, tarefa: Tarefa, origem: ColunaDoQuadro) {
    if (evento.button !== 0) return;
    evento.currentTarget.focus();
    evento.currentTarget.setPointerCapture(evento.pointerId);
    ponteiro.current = {
      id: evento.pointerId,
      x: evento.clientX,
      y: evento.clientY,
      arraste: inicio(tarefa, origem),
      quadro: null,
      iniciou: false,
    };
  }

  function acompanhar(evento: PointerEvent<HTMLButtonElement>) {
    const p = ponteiro.current;
    if (!p || p.id !== evento.pointerId) return;
    if (!p.iniciou && Math.hypot(evento.clientX - p.x, evento.clientY - p.y) < 5) return;
    if (!p.iniciou) setArraste(p.arraste);
    p.iniciou = true;
    p.x = evento.clientX;
    p.y = evento.clientY;
    mirar(p);
    rolar(p);
  }

  function soltar(evento: PointerEvent<HTMLButtonElement>, cancelar = false) {
    const p = ponteiro.current;
    if (!p || p.id !== evento.pointerId) return;
    ponteiro.current = null;
    if (p.quadro !== null) cancelAnimationFrame(p.quadro);
    if (!p.iniciou) return;
    suprimirClique.current = true;
    window.setTimeout(() => {
      suprimirClique.current = false;
    }, 0);
    p.x = evento.clientX;
    p.y = evento.clientY;
    const noQuadro = !cancelar && mirar(p);
    setArraste(null);
    const original = inicio(p.arraste.tarefa, p.arraste.origem).destino;
    if (
      noQuadro &&
      (original.coluna !== p.arraste.destino.coluna ||
        original.antesDe !== p.arraste.destino.antesDe)
    )
      mover(p.arraste.tarefa, p.arraste.destino);
    else setAnuncio("Movimento cancelado.");
  }

  const marcador = <li className="quadro-destino">Soltar aqui</li>;

  return (
    <div ref={raiz} className="quadro-tarefas">
      <div className="quadro-leitor" role="status" aria-atomic="true">
        {anuncio}
      </div>
      {(filtro === "cancelled" || filtro === "deleted") && (
        <p className="quadro-resultado">Tarefas canceladas e excluídas aparecem na Lista.</p>
      )}
      {[...falhas].map(([id, falha]) => (
        <div role="alert" key={id} className="quadro-falha">
          Não foi possível mover {falha.fila.atual.tarefa.title}. {falha.mensagem}{" "}
          {falha.podeTentar !== false && (
            <Botao variante="texto" onClick={() => tentarDeNovo(id, falha)}>
              Tentar de novo
            </Botao>
          )}
        </div>
      ))}
      {porColuna.map(({ coluna, itens, visiveis }, i) => {
        const { nome: titulo, icone, acao, destino } = colunas[coluna];
        const marcando = arraste?.destino.coluna === coluna ? arraste.destino : null;
        return (
          <section
            aria-labelledby={`${nome}-${i}`}
            key={coluna}
            data-coluna-quadro={coluna}
            className="quadro-coluna"
            data-destino={marcando ? "sim" : undefined}
          >
            <header className="quadro-cabecalho">
              <Icone nome={icone} tamanho={19} />
              <h2 id={`${nome}-${i}`} data-titulo-coluna={coluna} tabIndex={-1}>
                {titulo}
              </h2>
              <span className="quadro-contagem">{itens.length}</span>
              {coluna === "open" && (
                <Botao variante="suave" aria-label="Adicionar tarefa em A fazer" onClick={criar}>
                  <Icone nome="mais" />
                </Botao>
              )}
            </header>
            {!itens.length && (
              <p className="quadro-vazio">
                Nenhuma tarefa {coluna === "done" ? "concluída" : titulo.toLowerCase()}.
              </p>
            )}
            <ul className="quadro-cartoes">
              {visiveis.map((tarefa) => (
                <Cartao
                  key={tarefa.id}
                  tarefa={tarefa}
                  selecao={selecao}
                  motivoDeBloqueio={motivoDeBloqueio?.(tarefa)}
                  coluna={coluna}
                  acao={acao}
                  marcador={marcando?.antesDe === tarefa.id ? marcador : null}
                  movendo={arraste?.tarefa.id === tarefa.id}
                  abrir={abrir}
                  prazo={prazo(tarefa)}
                  projeto={projeto(tarefa)}
                  mover={(novo) => mover(tarefa, { coluna: novo, antesDe: null })}
                  destino={destino}
                  teclado={(evento) => teclado(evento, tarefa, coluna)}
                  clicar={() => {
                    if (suprimirClique.current) {
                      suprimirClique.current = false;
                      return;
                    }
                    if (arraste?.tarefa.id === tarefa.id) {
                      setArraste(null);
                      const original = inicio(tarefa, coluna).destino;
                      if (
                        original.coluna !== arraste.destino.coluna ||
                        original.antesDe !== arraste.destino.antesDe
                      )
                        mover(tarefa, arraste.destino);
                    } else setArraste(inicio(tarefa, coluna));
                  }}
                  desfocar={() => {
                    setArraste(null);
                    setAnuncio("Movimento cancelado.");
                  }}
                  pegar={(evento) => pegar(evento, tarefa, coluna)}
                  acompanhar={acompanhar}
                  soltar={soltar}
                />
              ))}
              {marcando && !marcando.antesDe && marcador}
            </ul>
            {itens.length > visiveis.length && (
              <Botao
                variante="texto"
                aria-label={`Ver mais em ${titulo}`}
                onClick={() =>
                  setLimites((antes) => ({ ...antes, [coluna]: antes[coluna] + LOTE }))
                }
              >
                Ver mais
              </Botao>
            )}
          </section>
        );
      })}
    </div>
  );
}

function Cartao({
  tarefa,
  selecao,
  motivoDeBloqueio,
  coluna,
  acao,
  destino,
  marcador,
  movendo,
  abrir,
  prazo,
  projeto,
  mover,
  teclado,
  clicar,
  desfocar,
  pegar,
  acompanhar,
  soltar,
}: {
  tarefa: Tarefa;
  selecao: Props["selecao"];
  motivoDeBloqueio?: string | undefined;
  coluna: ColunaDoQuadro;
  acao: string;
  destino: ColunaDoQuadro;
  marcador: React.ReactNode;
  movendo: boolean;
  abrir: Props["abrir"];
  prazo: string;
  projeto: string;
  mover: (coluna: ColunaDoQuadro) => void;
  teclado: (evento: KeyboardEvent<HTMLButtonElement>) => void;
  clicar: () => void;
  desfocar: () => void;
  pegar: (evento: PointerEvent<HTMLButtonElement>) => void;
  acompanhar: (evento: PointerEvent<HTMLButtonElement>) => void;
  soltar: (evento: PointerEvent<HTMLButtonElement>, cancelar?: boolean) => void;
}) {
  const semConta = useSemConta();
  const concluida = coluna === "done";
  const motivoId = useId();
  return (
    <>
      {marcador}
      <li
        className="quadro-cartao"
        data-cartao-quadro={tarefa.id}
        data-concluida={concluida || undefined}
        data-movendo={movendo || undefined}
      >
        {(!semConta || projeto || tarefa.source?.id === "clickup") && (
          <div className="quadro-cartao-metadados">
            {projeto ? (
              <span>
                <Icone nome="pasta" tamanho={16} />
                {projeto}
              </span>
            ) : (
              <span />
            )}
            {(!semConta || tarefa.source?.id === "clickup") && (
              <span>{tarefa.source?.name ?? "Pessoal"}</span>
            )}
          </div>
        )}
        <div className="quadro-cartao-topo">
          <span className="tarefas-selecionar">
            <Selecao
              somenteCaixa
              superficie="janela"
              data-selecao-lote=""
              rotulo={`Selecionar ${tarefa.title}`}
              checked={selecao.escolhidos.has(tarefa.id)}
              onChange={() => {}}
              onKeyDown={(evento) => selecao.teclado(evento, tarefa.id)}
              onClick={(evento) =>
                selecao.escolher(tarefa.id, { intervalo: evento.shiftKey, adicionar: true })
              }
            />
          </span>
          {!tarefa.source ? (
            <Selecao
              data-comando="tarefas.concluir"
              somenteCaixa
              superficie="janela"
              rotulo={`${concluida ? "Reabrir" : "Concluir"} ${tarefa.title}`}
              checked={concluida}
              disabled={Boolean(motivoDeBloqueio)}
              aria-describedby={motivoDeBloqueio ? motivoId : undefined}
              tabIndex={coluna === "open" ? 0 : -1}
              onChange={() => mover(concluida ? "open" : "done")}
            />
          ) : (
            <span aria-hidden="true" />
          )}
          <MenuDeContexto
            rotulo={`Menu da tarefa ${tarefa.title}`}
            acoes={[
              {
                id: "abrir",
                texto: "Abrir",
                executar: () => selecao.elementos.current.get(tarefa.id)?.click(),
              },
            ]}
          >
            <button
              type="button"
              className="quadro-titulo"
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
          <Botao
            variante="texto"
            className="quadro-alca"
            aria-label={`Mover ${tarefa.title}`}
            disabled={Boolean(motivoDeBloqueio)}
            aria-describedby={motivoDeBloqueio ? motivoId : undefined}
            aria-pressed={movendo}
            data-alca-quadro={tarefa.id}
            onKeyDown={teclado}
            onClick={clicar}
            onBlur={desfocar}
            onPointerDown={pegar}
            onPointerMove={acompanhar}
            onPointerUp={(evento) => soltar(evento)}
            onPointerCancel={(evento) => soltar(evento, true)}
            onLostPointerCapture={(evento) => soltar(evento, true)}
          >
            <span className="quadro-alca-icone" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
            </span>
          </Botao>
        </div>
        {motivoDeBloqueio && <span id={motivoId}>{motivoDeBloqueio}</span>}
        {tarefa.source && (
          <span>
            {tarefa.source.original_status}
            {tarefa.source.pending && " · Delegação pendente"}
            {"outdated" in tarefa.source && tarefa.source.outdated === true && " · Desatualizada"} ·
            Ordem só aqui
          </span>
        )}
        {tarefa.status === "paused" && <span className="quadro-pausa">Pausada</span>}
        <div className="quadro-cartao-rodape">
          <span className="quadro-prazo">
            <Icone nome="calendario" tamanho={16} />
            {prazo}
          </span>
          {tarefa.source ? (
            <span>A situação é da origem.</span>
          ) : (
            <Botao
              variante="texto"
              disabled={Boolean(motivoDeBloqueio)}
              aria-describedby={motivoDeBloqueio ? motivoId : undefined}
              onClick={() => mover(destino)}
            >
              {acao}
            </Botao>
          )}
        </div>
      </li>
    </>
  );
}
