/**
 * "Buscar no ClickUp", na barra de Tarefas (MC12-02): procura na hora, abre só para consulta e não
 * traz nada. Sem quadro no Figma. O que se digita fica na memória da janela.
 */
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { useCliente, useJanelaAberta } from "@app/cliente/interface";
import {
  avisoSemServico,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  Lista,
} from "@app/ui";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  pedidoDeTarefa,
  type RespostaDaBusca,
  respostaDaBusca,
  respostaDaTarefaDoClickUp,
  type TarefaEncontrada,
} from "../contrato.ts";

const FALHOU = "Não foi possível buscar agora. Tente de novo.";
const SEM_INTERNET = avisoSemServico("Sem internet. A busca no ClickUp precisa de internet.");
/** O Mac diz o código; no navegador, a falta de resposta sem rede é a mesma coisa. */
const semInternet = (erro: unknown) =>
  erro instanceof FalhaDeDados &&
  (erro.codigo === "sem_internet" ||
    (erro.codigo === "sem_resposta" && typeof navigator !== "undefined" && !navigator.onLine));
const textoDaFalha = (erro: unknown) => {
  if (semInternet(erro)) return SEM_INTERNET;
  return erro instanceof FalhaDeDados ? erro.message : FALHOU;
};
/** Sem rede não dá para perguntar de novo se há conta: vale o que se soube enquanto havia. */
const jaConectadas = new WeakSet<PortaDeDados>();
const chaveDe = (tarefa: TarefaEncontrada) => `${tarefa.workspace}:${tarefa.id}`;
const ondeFica = ({ espaco, lista }: TarefaEncontrada) =>
  [espaco, lista].filter(Boolean).join(" / ");
const dia = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "UTC" });

/** O pedido de espera do provedor: enquanto vale, continuar não adianta. */
function useEspera(segundos: number | null, resposta: unknown) {
  const [esperando, definir] = useState(false);
  useEffect(() => {
    // Cada resposta recomeça a conta, mesmo que peça o mesmo tempo da anterior.
    definir(Boolean(resposta && segundos));
    if (!resposta || !segundos) return;
    const fim = setTimeout(() => definir(false), segundos * 1000);
    return () => clearTimeout(fim);
  }, [segundos, resposta]);
  return esperando;
}

function Falhas({ falhas }: { falhas: RespostaDaBusca["falhas"] }) {
  return falhas.map(({ conta, motivo }) => (
    <p role="alert" key={`${conta}:${motivo}`}>
      {motivo === "reconectar"
        ? `${conta}: reconecte em Ajustes, Contas e conexões.`
        : `${conta}: o ClickUp não respondeu.`}
    </p>
  ));
}

type Pedido = { identificador: string; conexao?: string };

/** Só leitura, lida de novo a cada vez que se abre: sem acesso, o detalhe não aparece. */
function Detalhe({ pedido, aoSumir }: { pedido: Pedido; aoSumir: (pedido: Pedido) => void }) {
  const { dados: porta } = useCliente();
  const [lido, definirLido] = useState<ReturnType<typeof respostaDaTarefaDoClickUp.parse>>();
  const [erro, definirErro] = useState<{ texto: string; sumiu: boolean }>();
  // Um pedido igual, em objeto novo, é a ordem de ler de novo.
  const [atual, repetir] = useState(pedido);
  const titulo = useRef<HTMLHeadingElement>(null);
  const esperando = useEspera(lido?.esperarSegundos ?? null, lido);
  useEffect(() => titulo.current?.focus(), []);
  useEffect(() => {
    let vale = true;
    definirLido(undefined);
    definirErro(undefined);
    porta.consultar("tarefaNoClickUp", { ...atual }).then(
      (resposta) => {
        if (vale) definirLido(respostaDaTarefaDoClickUp.parse(resposta));
      },
      (falha) => {
        if (!vale) return;
        const sumiu = falha instanceof FalhaDeDados && falha.codigo === "nao_encontrado";
        definirErro({
          sumiu,
          texto: sumiu
            ? "Essa tarefa não existe ou a sua conta não tem mais acesso a ela."
            : textoDaFalha(falha),
        });
        if (sumiu) aoSumir(atual);
      },
    );
    return () => {
      vale = false;
    };
  }, [porta, atual, aoSumir]);
  const tarefa = lido?.tarefa;
  return (
    <section className="clickup-busca-detalhe">
      <h3 ref={titulo} tabIndex={-1}>
        {tarefa?.titulo ?? "Tarefa do ClickUp"}
      </h3>
      {!lido && !erro && <Esqueleto rotulo="Abrindo a tarefa…" />}
      {erro && <p role="alert">{erro.texto}</p>}
      {lido && <Falhas falhas={lido.falhas} />}
      {lido?.esperarSegundos && (
        <p role="status">
          O ClickUp pediu para esperar. Dá para tentar em {lido.esperarSegundos} segundos.
        </p>
      )}
      {((erro && !erro.sumiu) || (lido && !tarefa)) && (
        <Botao variante="contorno" disabled={esperando} onClick={() => repetir({ ...atual })}>
          Tentar de novo
        </Botao>
      )}
      {tarefa && (
        <>
          <dl>
            <dt>Espaço e lista</dt>
            <dd>{ondeFica(tarefa)}</dd>
            <dt>Situação</dt>
            <dd>{tarefa.situacao}</dd>
            <dt>Prazo</dt>
            <dd>{tarefa.prazo ? dia.format(new Date(`${tarefa.prazo}T00:00:00Z`)) : "Sem data"}</dd>
            <dt>Responsáveis</dt>
            <dd>{tarefa.responsaveis.join(", ") || "Ninguém"}</dd>
            <dt>Conta</dt>
            <dd>{tarefa.conta}</dd>
          </dl>
          {tarefa.url && (
            <a href={tarefa.url} target="_blank" rel="noreferrer">
              Abrir no ClickUp
            </a>
          )}
        </>
      )}
    </section>
  );
}

function Janela({ aoFechar }: { aoFechar: () => void }) {
  const { dados: porta } = useCliente();
  const base = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const acionador = useRef<HTMLElement | null>(null);
  const pedidoAtual = useRef(0);
  const [termo, definirTermo] = useState("");
  const [procurado, definirProcurado] = useState("");
  const [resultado, definirResultado] = useState<RespostaDaBusca>();
  const [buscando, definirBuscando] = useState(false);
  const [erro, definirErro] = useState("");
  const [aberta, definirAberta] = useState<Pedido>();
  const esperando = useEspera(resultado?.esperarSegundos ?? null, resultado);
  useEffect(() => {
    dialogo.current?.showModal();
  }, []);

  async function procurar(texto: string, continuar?: string) {
    const numero = ++pedidoAtual.current;
    definirBuscando(true);
    definirErro("");
    if (!continuar) {
      definirResultado(undefined);
      definirProcurado(texto);
    }
    try {
      const nova = respostaDaBusca.parse(
        await porta.consultar("procurarNoClickUp", {
          termo: texto,
          ...(continuar && { continuar }),
        }),
      );
      if (numero !== pedidoAtual.current) return;
      definirResultado((anterior) => {
        if (!continuar || !anterior) return nova;
        const vistas = new Set(anterior.tarefas.map(chaveDe));
        const novas = nova.tarefas.filter((tarefa) => !vistas.has(chaveDe(tarefa)));
        return { ...nova, tarefas: [...anterior.tarefas, ...novas] };
      });
    } catch (falha) {
      if (numero === pedidoAtual.current) definirErro(textoDaFalha(falha));
    } finally {
      if (numero === pedidoAtual.current) definirBuscando(false);
    }
  }
  function pelotitulo(evento: FormEvent) {
    evento.preventDefault();
    const texto = termo.trim();
    if (texto.length < 2) return definirErro("Escreva pelo menos 2 letras do título.");
    void procurar(texto);
  }
  function peloIdentificador(botao: HTMLElement) {
    const pedido = pedidoDeTarefa.safeParse({ identificador: termo.trim() });
    if (!pedido.success)
      return definirErro("O identificador tem só letras, números, hífen e sublinhado.");
    definirErro("");
    acionador.current = botao;
    definirAberta({ identificador: pedido.data.identificador });
  }
  const retirar = useCallback((pedido: Pedido) => {
    definirResultado(
      (atual) =>
        atual && {
          ...atual,
          tarefas: atual.tarefas.filter(
            (t) => t.id !== pedido.identificador || t.conexao !== pedido.conexao,
          ),
        },
    );
  }, []);
  function voltar() {
    definirAberta(undefined);
    // Depois de a lista reaparecer; o item que sumiu devolve o foco ao campo.
    requestAnimationFrame(() => {
      const alvo = acionador.current;
      (alvo?.isConnected ? alvo : campo.current)?.focus();
    });
  }

  return (
    <Dialogo
      ref={dialogo}
      className="clickup-busca"
      aria-labelledby={`${base}-titulo`}
      focoInicialRef={campo}
      onClose={aoFechar}
    >
      <DialogoCabecalho>
        <h2 id={`${base}-titulo`}>Buscar no ClickUp</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {aberta && <Detalhe pedido={aberta} aoSumir={retirar} />}
        <div className="clickup-busca-procura" hidden={Boolean(aberta)}>
          <form onSubmit={pelotitulo}>
            <Campo
              ref={campo}
              id={`${base}-termo`}
              rotulo="Título ou identificador"
              value={termo}
              maxLength={200}
              autoComplete="off"
              onChange={(evento) => definirTermo(evento.currentTarget.value)}
            />
            <div className="clickup-busca-acoes">
              <Botao type="submit" disabled={buscando}>
                Buscar pelo título
              </Botao>
              <Botao
                variante="contorno"
                disabled={buscando || !termo.trim()}
                onClick={(evento) => peloIdentificador(evento.currentTarget)}
              >
                Abrir pelo identificador
              </Botao>
            </div>
          </form>
          <p>Nada é trazido para a sua lista.</p>
          {erro && <p role="alert">{erro}</p>}
          {buscando && <Esqueleto rotulo="Buscando no ClickUp…" />}
          {resultado && <Falhas falhas={resultado.falhas} />}
          {resultado?.semEspacos && (
            <p role="status">
              Para buscar pelo título, escolha espaços ou listas em Ajustes, Contas e conexões.
            </p>
          )}
          {resultado && !resultado.semEspacos && !resultado.tarefas.length && !buscando && (
            <p role="status">
              {resultado.parcial
                ? "Nada com esse título no que já foi olhado."
                : "Nenhuma tarefa com esse título nos espaços escolhidos."}
            </p>
          )}
          {resultado && resultado.tarefas.length > 0 && (
            <Lista aria-label="Tarefas encontradas">
              {resultado.tarefas.map((tarefa) => (
                <li key={chaveDe(tarefa)}>
                  <button
                    type="button"
                    className="clickup-busca-item"
                    onClick={(evento) => {
                      acionador.current = evento.currentTarget;
                      definirAberta({ identificador: tarefa.id, conexao: tarefa.conexao });
                    }}
                  >
                    <span>{tarefa.titulo}</span>
                    <span>
                      {[tarefa.conta, ondeFica(tarefa), tarefa.situacao]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span>{tarefa.responsaveis.join(", ") || "Sem responsável"}</span>
                  </button>
                </li>
              ))}
            </Lista>
          )}
          {resultado?.parcial && <p role="status">Resultado parcial: falta tarefa por olhar.</p>}
          {resultado?.esperarSegundos && (
            <p role="status">
              O ClickUp pediu para esperar. Dá para continuar em {resultado.esperarSegundos}{" "}
              segundos.
            </p>
          )}
          {resultado?.continuar && (
            <Botao
              variante="contorno"
              disabled={buscando || esperando}
              onClick={() => void procurar(procurado, resultado.continuar ?? undefined)}
            >
              Continuar buscando
            </Botao>
          )}
        </div>
      </DialogoCorpo>
      <DialogoRodape>
        {aberta && (
          <Botao variante="texto" onClick={voltar}>
            Voltar
          </Botao>
        )}
        <Botao variante="contorno" onClick={() => dialogo.current?.close()}>
          Fechar
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

/** Só aparece com uma conta conectada. */
function BotaoDaBusca() {
  const { dados: porta } = useCliente();
  const [conectado, definirConectado] = useState(() => jaConectadas.has(porta));
  const janela = useJanelaAberta<true>();
  useEffect(() => {
    let vale = true;
    porta.consultar("tarefasClickUp", undefined, { somenteServico: true }).then(
      (resposta) => {
        const ha = (resposta as { conectado?: unknown }).conectado === true;
        if (ha) jaConectadas.add(porta);
        else jaConectadas.delete(porta);
        if (vale) definirConectado(ha);
      },
      // Sem resposta, a barra fica como estava.
      () => undefined,
    );
    return () => {
      vale = false;
    };
  }, [porta]);
  if (!conectado) return null;
  return (
    <>
      <Botao variante="contorno" onClick={() => janela.abrir(true)}>
        <Icone nome="vinculo" tamanho={18} />
        Buscar no ClickUp
      </Botao>
      {janela.montar((_, fechar) => (
        <Janela aoFechar={fechar} />
      ))}
    </>
  );
}

export const buscaDoClickUp = { id: "buscar-no-clickup", Acao: BotaoDaBusca };
