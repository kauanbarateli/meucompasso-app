import type { Fuso } from "@app/base/tempo";
import { type Comando, criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo, useProtegerRascunho } from "@app/cliente/interface";
import { AvisoDeRascunho, useRascunhoProtegido } from "@app/cliente/rascunhos-interface";
import {
  avisoSemServico,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Grupo,
  Icone,
  Radio,
  Selecao,
} from "@app/ui";
import {
  type ComponentType,
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { novaReserva, respostaDetalheDaReserva, respostaDetalheDoEvento } from "../contrato.ts";
import { DURACAO_MAXIMA_MINUTOS } from "../dominio.ts";
import {
  type Acao,
  comparar,
  criarComandoDeEvento,
  destinoNoFuso,
  diasDoRascunho,
  duracoes,
  type Escopo,
  type EventoLido,
  editarComandoDeEvento,
  excluirComando,
  horarioDoRascunho,
  horarioVisto,
  type JanelaAberta,
  lerEvento,
  ocorrenciaAindaExiste,
  type Rascunho,
  type ReservaLida,
  rascunhoDaJanela,
  terminoDoRascunho,
} from "./edicao.ts";
import { avisoDoEventoIncerto, eventoPendente, prepararEvento } from "./eventos-pendentes.ts";
import { envioIncerto } from "./falhas-de-envio.ts";
import { useAgendaLocal, useSaidaDaAgenda } from "./local.tsx";
import { HorariosJaReservados, useReservasDaTarefa } from "./reservas-da-tarefa.tsx";
import { avisoDaReservaIncerta, prepararReserva, reservaPendente } from "./reservas-pendentes.ts";
import {
  faltaRespostaDaAgenda,
  type HorarioDaSemana,
  nomesDasCategorias,
  type Semana,
} from "./semana.ts";

const AVISO_DO_MOVIMENTO =
  "O horário mudou em outro aparelho. Veja o horário atual e reabra para mover.";

type Detalhe = { evento?: EventoLido; reserva?: ReservaLida };
/** Encaixe na janela de um evento já gravado. Quem monta o aplicativo diz o que entra. */
export type NoEvento = ComponentType<{ evento: { id: string } }>;

type Salvar = (texto: string, desfazer: Comando | undefined, focarNovoEvento: boolean) => void;

const tarefasLidas = z.object({
  tarefas: z.array(z.object({ id: z.string(), title: z.string() })),
});
const diasDaSemana = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const nomeDaRepeticao = { daily: "Todo dia", weekly: "Toda semana", monthly: "Todo mês" };
const emData = (iso: string) => iso.split("-").reverse().join("/");
const listaDeDias = new Intl.ListFormat("pt-BR", { type: "conjunction" });

/** A repetição como a pessoa a diria, com a semana a começar na segunda. */
function repeticaoPorExtenso(dados: Rascunho) {
  if (!dados.repeticao) return "Não se repete";
  const dias = [...diasDoRascunho(dados)]
    .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
    .map((dia) => diasDaSemana[dia]?.toLowerCase() ?? "");
  const ate = terminoDoRascunho(dados);
  return [
    nomeDaRepeticao[dados.repeticao],
    ...(dados.repeticao === "weekly" ? [listaDeDias.format(dias)] : []),
    ate ? `até ${emData(ate)}` : "sem data para acabar",
  ].join(", ");
}

// Só os campos da janela de compromisso entram; nunca formulários de credenciais ou confirmação.
const regraDoRascunho = z.discriminatedUnion("frequency", [
  z.strictObject({ frequency: z.literal("daily"), until: z.string().nullable() }),
  z.strictObject({ frequency: z.literal("monthly"), until: z.string().nullable() }),
  z.strictObject({
    frequency: z.literal("weekly"),
    until: z.string().nullable(),
    weekdays: z.array(z.int().min(0).max(6)).max(7),
  }),
]);
const formatoDoRascunho = z.strictObject({
  tipo: z.literal("evento"),
  tarefa: z.string().max(128),
  title: z.string().max(200),
  location: z.string().max(200),
  description: z.string().max(10_000),
  category: z.enum(["meetings", "work", "study", "personal"]),
  date: z.string().max(10),
  time: z.string().max(5),
  duracao: z.string().max(8),
  minutos: z.string().max(8),
  diaInteiro: z.boolean(),
  repeticao: z.enum(["", "daily", "weekly", "monthly"]),
  dias: z.array(z.int().min(0).max(6)).max(7).nullable(),
  ate: z.string().max(10).nullable(),
  repeticaoInicial: z.strictObject({ data: z.string().max(10), regra: regraDoRascunho }).nullable(),
});

function valoresDaComparacao(dados: Rascunho): readonly [string, string][] {
  const vazio = (texto: string) => texto || "Vazio";
  return [
    ["Título", vazio(dados.title)],
    ["Data", vazio(emData(dados.date))],
    ["Horário", dados.diaInteiro ? "Sem horário" : vazio(dados.time)],
    ["Dia inteiro", dados.diaInteiro ? "Sim" : "Não"],
    [
      "Duração",
      dados.diaInteiro
        ? "Dia inteiro"
        : `${dados.duracao === "custom" ? dados.minutos : dados.duracao} minutos`,
    ],
    ["Categoria", nomesDasCategorias[dados.category]],
    ["Local", vazio(dados.location)],
    ["Descrição", vazio(dados.description)],
    ["Repetição", repeticaoPorExtenso(dados)],
  ];
}

/** O detalhe da edição fica intacto. A comparação usa só o que voltou na releitura da semana. */
function resumoDoConflito(valor: Rascunho | HorarioDaSemana, fuso: Fuso) {
  const horario = "schedule" in valor ? valor.schedule : horarioDoRascunho(valor, fuso);
  return [
    valor.title,
    emData(horario.date),
    horario.time === null ? "Dia inteiro" : `${horario.time} (${horario.duration_minutes} min)`,
    horario.time_zone !== fuso && horario.time_zone,
    nomesDasCategorias[valor.category],
    valor.location,
  ]
    .filter(Boolean)
    .join(" · ");
}

function CompararAlteracoes({
  antes,
  atual,
  pedido,
  fuso,
  aviso,
  indisponivel,
}: {
  antes: Rascunho | HorarioDaSemana;
  atual: Rascunho | HorarioDaSemana | undefined;
  pedido: Rascunho;
  fuso: Fuso;
  aviso: string;
  indisponivel: string;
}) {
  const painel = useRef<HTMLElement>(null);
  useEffect(() => {
    painel.current?.focus();
  }, []);
  return (
    <section
      ref={painel}
      tabIndex={-1}
      className="agenda-conflito"
      aria-label="Comparar alterações"
    >
      <p role="alert">{aviso}</p>
      <dl>
        <dt>Antes</dt>
        <dd>{resumoDoConflito(antes, fuso)}</dd>
        <dt>Agora</dt>
        <dd aria-live="polite">{atual ? resumoDoConflito(atual, fuso) : indisponivel}</dd>
        <dt>Sua alteração</dt>
        <dd>{resumoDoConflito(pedido, fuso)}</dd>
      </dl>
      {atual && "schedule" in atual && (
        <p>Para conferir a descrição e a repetição atuais, reabra o compromisso.</p>
      )}
    </section>
  );
}

function textoDaFalha(erro: unknown, padrao: string) {
  return erro instanceof FalhaDeDados ? erro.message : padrao;
}

function TarefaDaReserva({
  id,
  valor,
  aoMudar,
}: {
  id: string;
  valor: string;
  aoMudar: (id: string) => void;
}) {
  const { dados } = useCliente();
  const [lista, setLista] = useState<z.infer<typeof tarefasLidas>["tarefas"] | null>(null);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tentativa pede nova leitura depois de uma falha.
  useEffect(() => {
    let vigente = true;
    setErro(false);
    void dados
      .consultar("listaDeTarefas")
      .then((dados) => {
        const resposta = tarefasLidas.parse(dados);
        if (vigente) setLista(resposta.tarefas);
      })
      .catch(() => {
        if (vigente) setErro(true);
      });
    return () => {
      vigente = false;
    };
  }, [dados, tentativa]);
  if (erro)
    return (
      <div role="status">
        Não foi possível ler as tarefas.{" "}
        <Botao variante="texto" onClick={() => setTentativa((valor) => valor + 1)}>
          Tentar novamente
        </Botao>
      </div>
    );
  if (!lista) return <Esqueleto rotulo="Carregando tarefas…" />;
  if (lista.length === 0) return <p role="status">Crie uma tarefa para reservar tempo para ela.</p>;
  return (
    <CampoEscolha
      id={id}
      rotulo="Tarefa"
      required
      value={valor}
      onChange={(evento) => aoMudar(evento.currentTarget.value)}
    >
      <option value="">Selecione uma tarefa</option>
      {lista.map(({ id, title }) => (
        <option key={id} value={id}>
          {title}
        </option>
      ))}
    </CampoEscolha>
  );
}

function CamposDoCompromisso({
  id,
  dados,
  mudar,
  modo,
  checagem,
  temErro,
}: {
  id: string;
  dados: Rascunho;
  mudar: (campos: Partial<Rascunho>) => void;
  modo: JanelaAberta["modo"];
  checagem?: ReactNode;
  temErro: boolean;
}) {
  const local = useAgendaLocal();
  const reserva = dados.tipo === "reserva";
  const mover = modo === "mover";
  const diasMarcados = diasDoRascunho(dados);
  const [maisOpcoes, setMaisOpcoes] = useState(false);
  const compacto = modo === "nova" && !reserva;
  const extrasPreenchidos = Boolean(
    dados.diaInteiro ||
      dados.duracao !== "30" ||
      dados.minutos !== "30" ||
      dados.category !== "work" ||
      dados.repeticao ||
      dados.ate ||
      dados.dias?.length ||
      dados.location ||
      dados.description,
  );
  const opcoesAbertas = !compacto || maisOpcoes || extrasPreenchidos || temErro;
  const campoHorario = !dados.diaInteiro && (
    <Campo
      id={`${id}-horario`}
      rotulo="Horário"
      type="time"
      required
      value={dados.time}
      onChange={(evento) => mudar({ time: evento.currentTarget.value })}
    />
  );
  const campoData = (
    <Campo
      id={`${id}-data`}
      rotulo="Data"
      type="date"
      required
      value={dados.date}
      onChange={(evento) => mudar({ date: evento.currentTarget.value })}
    />
  );
  const seletorDeTipo = (
    <CampoEscolha
      id={`${id}-tipo`}
      rotulo="Tipo"
      value={dados.tipo}
      onChange={(evento) => {
        const tipo = evento.currentTarget.value as Rascunho["tipo"];
        mudar(tipo === "reserva" ? { tipo, diaInteiro: false } : { tipo });
      }}
    >
      <option value="evento">Evento</option>
      <option value="reserva">Reserva de tempo</option>
    </CampoEscolha>
  );
  return (
    <>
      {checagem && modo === "nova" && seletorDeTipo}
      {reserva && modo === "nova" && (
        <TarefaDaReserva
          id={`${id}-tarefa`}
          valor={dados.tarefa}
          aoMudar={(tarefa) => mudar({ tarefa })}
        />
      )}
      {checagem ?? (
        <>
          {(reserva || mover) && dados.title && <p className="agenda-titulo-fixo">{dados.title}</p>}
          {!reserva && !mover && (
            <Campo
              id={`${id}-titulo`}
              rotulo="Título"
              required
              maxLength={200}
              value={dados.title}
              onChange={(evento) => mudar({ title: evento.currentTarget.value })}
            />
          )}
          {compacto ? (
            <>
              {campoHorario}
              {campoData}
            </>
          ) : (
            <div className="agenda-campos-lado">
              {campoData}
              {campoHorario}
            </div>
          )}
          {compacto && !(local && (extrasPreenchidos || temErro)) && (
            <Botao
              variante="texto"
              className="agenda-mais-opcoes"
              aria-expanded={opcoesAbertas}
              aria-controls={`${id}-opcoes`}
              aria-disabled={extrasPreenchidos || temErro}
              onClick={() => setMaisOpcoes((abertas) => !abertas)}
            >
              {local && opcoesAbertas ? "Menos opções" : "Mais opções"}
            </Botao>
          )}
          <div id={`${id}-opcoes`} className="agenda-opcoes" hidden={!opcoesAbertas}>
            {modo === "nova" && seletorDeTipo}
            {!reserva && (
              <Selecao
                rotulo="Dia inteiro"
                superficie="janela"
                checked={dados.diaInteiro}
                onChange={(evento) => mudar({ diaInteiro: evento.currentTarget.checked })}
              />
            )}
            {!dados.diaInteiro && (
              <div className="agenda-campos-lado">
                <CampoEscolha
                  id={`${id}-duracao`}
                  rotulo="Duração"
                  value={dados.duracao}
                  onChange={(evento) => mudar({ duracao: evento.currentTarget.value })}
                >
                  {duracoes.map((minutos) => (
                    <option key={minutos} value={minutos}>
                      {minutos} minutos
                    </option>
                  ))}
                  <option value="custom">Outra duração</option>
                </CampoEscolha>
                {dados.duracao === "custom" && (
                  <Campo
                    id={`${id}-minutos`}
                    rotulo="Duração em minutos"
                    type="number"
                    min={1}
                    max={DURACAO_MAXIMA_MINUTOS}
                    required
                    value={dados.minutos}
                    onChange={(evento) => mudar({ minutos: evento.currentTarget.value })}
                  />
                )}
              </div>
            )}
            {!local && reserva && <p>A reserva fica na sua agenda pessoal, sem convites.</p>}
            {!reserva && !mover && (
              <>
                <div className="agenda-campos-lado">
                  <CampoEscolha
                    id={`${id}-categoria`}
                    rotulo="Categoria"
                    value={dados.category}
                    onChange={(evento) =>
                      mudar({ category: evento.currentTarget.value as Rascunho["category"] })
                    }
                  >
                    {Object.entries(nomesDasCategorias).map(([chave, nome]) => (
                      <option key={chave} value={chave}>
                        {nome}
                      </option>
                    ))}
                  </CampoEscolha>
                  <CampoEscolha
                    id={`${id}-repeticao`}
                    rotulo="Repetição"
                    value={dados.repeticao}
                    onChange={(evento) =>
                      mudar({ repeticao: evento.currentTarget.value as Rascunho["repeticao"] })
                    }
                  >
                    <option value="">Não repetir</option>
                    <option value="daily">Todo dia</option>
                    <option value="weekly">Toda semana</option>
                    <option value="monthly">Todo mês</option>
                  </CampoEscolha>
                </div>
                {dados.repeticao === "weekly" && (
                  <Grupo className="agenda-dias-de-repeticao">
                    <legend>Dias da semana</legend>
                    {[1, 2, 3, 4, 5, 6, 0].map((dia) => (
                      <Selecao
                        key={dia}
                        rotulo={diasDaSemana[dia] ?? ""}
                        superficie="janela"
                        checked={diasMarcados.includes(dia)}
                        onChange={(evento) =>
                          mudar({
                            dias: evento.currentTarget.checked
                              ? [...diasMarcados, dia]
                              : diasMarcados.filter((atual) => atual !== dia),
                          })
                        }
                      />
                    ))}
                  </Grupo>
                )}
                {dados.repeticao && (
                  <Campo
                    id={`${id}-fim`}
                    rotulo="Repetir até (opcional)"
                    type="date"
                    value={terminoDoRascunho(dados)}
                    onChange={(evento) => mudar({ ate: evento.currentTarget.value })}
                  />
                )}
                <Campo
                  id={`${id}-local`}
                  rotulo="Local (opcional)"
                  maxLength={200}
                  value={dados.location}
                  onChange={(evento) => mudar({ location: evento.currentTarget.value })}
                />
                <label className="agenda-descricao" htmlFor={`${id}-descricao`}>
                  Descrição (opcional)
                  <textarea
                    id={`${id}-descricao`}
                    rows={3}
                    maxLength={10_000}
                    value={dados.description}
                    onChange={(evento) => mudar({ description: evento.currentTarget.value })}
                  />
                </label>
              </>
            )}
          </div>
        </>
      )}
    </>
  );
}

function FormularioDoCompromisso({
  id,
  janela,
  fuso,
  detalhe,
  fechar,
  pedirFechar,
  bloqueio,
  abrirTarefa,
  aoSalvar,
  aoReler,
  aoConflitoDeMovimento,
  semana,
  pedidoDeMovimento,
  edicaoIncerta,
  mostrarHorarioAtual,
  avisoDaSemana,
  noEvento: NoEvento,
}: {
  id: string;
  janela: JanelaAberta;
  fuso: Fuso;
  detalhe: Detalhe;
  fechar: () => void;
  pedirFechar: () => void;
  abrirTarefa: (() => void) | undefined;
  bloqueio: { atual: () => boolean; pedirDescarte: () => void };
  aoSalvar: Salvar;
  aoReler: () => void;
  aoConflitoDeMovimento: (pedido: Rascunho) => void;
  semana: Semana | undefined;
  pedidoDeMovimento: Rascunho | null;
  edicaoIncerta: RefObject<boolean>;
  mostrarHorarioAtual: boolean;
  avisoDaSemana: string | null;
  noEvento: NoEvento | undefined;
}) {
  const cliente = useCliente();
  const local = useAgendaLocal();
  const avisoIncerto = local
    ? "A gravação não foi confirmada. Tente de novo."
    : avisoDoEventoIncerto;
  const { evento, reserva } = detalhe;
  const zona =
    janela.modo === "mover" && !mostrarHorarioAtual
      ? janela.ocorrencia.schedule.time_zone
      : (reserva?.schedule.time_zone ?? evento?.definition.schedule.time_zone ?? fuso);
  const [eventoExibido, setEventoExibido] = useState(() =>
    janela.modo === "nova" ? eventoPendente(cliente.dados) : undefined,
  );
  // Reaberta sobre um envio sem recibo, a janela só oferece o rascunho dele.
  const [reaberta] = useState(eventoExibido !== undefined);
  const [dados, setDados] = useState(() => {
    if (eventoExibido) return eventoExibido.rascunho;
    const abertura =
      mostrarHorarioAtual && janela.modo === "mover"
        ? { ...janela, modo: "editar" as const }
        : janela;
    const inicial = rascunhoDaJanela(abertura, evento, reserva);
    return janela.modo === "mover" && !mostrarHorarioAtual
      ? {
          ...inicial,
          ...destinoNoFuso(janela.posicao, fuso, zona, inicial.diaInteiro),
        }
      : inicial;
  });
  const original = useRef(dados);
  const rascunho = useRef(dados);
  const [conflito, setConflito] = useState<{
    anterior: Semana | undefined;
    pedido: Rascunho;
  } | null>(null);
  const [ocupada, setOcupada] = useState(false);
  const emEnvio = useRef(false);
  const reservaConcluida = useRef(false);
  // Sorteado uma vez por janela e guardado com o rascunho: enviar de novo, até depois de
  // recarregar, fala do mesmo evento.
  const idDoEvento = useRef<string | null>(null);
  const identificadorDoEvento = () => {
    idDoEvento.current ??= cliente.ids.novo();
    return idDoEvento.current;
  };
  /** O que se sabe do evento que o rascunho retomado pode já ter criado. */
  const [naAgenda, setNaAgenda] = useState<
    "conferindo" | "existe" | "ausente" | "sem_resposta" | null
  >(null);
  const estaGuardado = useRef(false);
  const pendente = useRef<Operacao | null>(null);
  const [reservaExibida, setReservaExibida] = useState<ReturnType<typeof reservaPendente>>();
  const [falha, setFalha] = useState<string | null>(eventoExibido ? avisoIncerto : null);
  const [semRecibo, setSemRecibo] = useState(Boolean(eventoExibido));
  const [acaoPendente, setAcaoPendente] = useState<Acao | null>(null);
  const confirmarExclusao = useRef<HTMLButtonElement>(null);
  const grupoDaSerie = useRef<HTMLFieldSetElement>(null);
  const [escopo, setEscopo] = useState<Escopo>("one");
  useLayoutEffect(() => {
    if (!acaoPendente) return;
    const grupo = grupoDaSerie.current;
    if (local && grupo) {
      const opcao = grupo.querySelector<HTMLInputElement>("input:checked");
      if (opcao) {
        opcao.focus({ preventScroll: true });
        // A escolha de toda a série acrescenta o aviso sobre as exceções.
        grupo.scrollIntoView({ block: escopo === "all" ? "end" : "nearest" });
        return;
      }
      grupo.scrollIntoView({ block: "nearest" });
    }
    if (acaoPendente === "excluir") confirmarExclusao.current?.focus();
  }, [acaoPendente, local, escopo]);
  const [descartar, mostrarDescarte] = useState(false);
  const continuar = useRef<HTMLButtonElement>(null);
  const editando = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!local) return;
    if (descartar) continuar.current?.focus();
    else if (editando.current) {
      editando.current.focus();
      editando.current = null;
    }
  }, [local, descartar]);
  const [tarefaConfirmada, confirmarTarefa] = useState<string>();
  const reservaNova = janela.modo === "nova" && dados.tipo === "reserva";
  const pedidoPendenteDaReserva = reservaNova
    ? (reservaExibida ?? reservaPendente(cliente.dados, dados.tarefa))
    : undefined;
  const tarefaParaConferir =
    reservaNova && !pedidoPendenteDaReserva && dados.tarefa ? dados.tarefa : undefined;
  const leituraDaReserva = useReservasDaTarefa(tarefaParaConferir);
  const conferirAntes = Boolean(
    tarefaParaConferir &&
      !(
        leituraDaReserva.dados &&
        (!leituraDaReserva.dados.occurrences.length || tarefaConfirmada === tarefaParaConferir)
      ),
  );
  const rascunhoAlterado = () =>
    janela.modo !== "nova" && !comparar(original.current, rascunho.current);
  // Sem proteção, com a oferta aberta ou quando gravar falhou, fechar perderia o evento novo. O
  // pedido sem recibo fica na memória, e reabrir o traz de volta.
  const escritoSemGuarda = () =>
    janela.modo === "nova" &&
    (dados.tipo === "reserva" || !estaGuardado.current) &&
    !semRecibo &&
    !comparar(original.current, rascunho.current);
  bloqueio.atual = () => emEnvio.current || rascunhoAlterado() || escritoSemGuarda();
  useProtegerRascunho(!comparar(original.current, dados));

  const [versaoMudou, setVersaoMudou] = useState(false);
  const [quedaDeRede, setQuedaDeRede] = useState(false);
  // Só a repetição tem um rascunho por dia: o evento simples muda de dia e continua o mesmo.
  // O primeiro dia da série fica com a chave do evento, e o que foi escrito antes de ele passar a
  // repetir continua a ser oferecido.
  const registroDoRascunho =
    janela.modo === "nova"
      ? null
      : evento?.definition.recurrence &&
          janela.ocorrencia.original_date !== evento.definition.schedule.date
        ? `${janela.ocorrencia.event_id}:${janela.ocorrencia.original_date}`
        : janela.ocorrencia.event_id;
  const versaoDoRascunho =
    janela.modo === "nova" ? null : (evento?.version ?? reserva?.version ?? null);
  const dadosPermitidos = formatoDoRascunho.safeParse(dados);
  const protegido = useRascunhoProtegido({
    tela: janela.modo === "nova" ? "novo-compromisso" : "detalhe-compromisso",
    registro: registroDoRascunho,
    ativo: janela.modo !== "mover" && dados.tipo === "evento",
    queda: quedaDeRede,
    atual:
      janela.modo !== "mover" &&
      dados.tipo === "evento" &&
      dadosPermitidos.success &&
      !versaoMudou &&
      !comparar(original.current, dados)
        ? {
            tela: janela.modo === "nova" ? "novo-compromisso" : "detalhe-compromisso",
            registro: registroDoRascunho,
            versao: versaoDoRascunho,
            titulo: dados.title,
            descricao: JSON.stringify(dadosPermitidos.data),
            prazo: null,
            hora: null,
            ...(janela.modo === "nova" && { envio: { evento: identificadorDoEvento() } }),
          }
        : null,
    aoContinuar: (guardado) => {
      try {
        const lido = formatoDoRascunho.safeParse(JSON.parse(guardado.descricao));
        if (!lido.success) {
          setFalha("Não foi possível ler este rascunho.");
          return false;
        }
        const retomado = lido.data as Rascunho;
        rascunho.current = retomado;
        setDados(retomado);
        if (janela.modo !== "nova" && guardado.versao !== versaoDoRascunho) setVersaoMudou(true);
        if (guardado.envio && "evento" in guardado.envio) {
          idDoEvento.current = guardado.envio.evento;
          void conferirNaAgenda();
        }
        return true;
      } catch {
        setFalha("Não foi possível ler este rascunho.");
        return false;
      }
    },
  });

  estaGuardado.current = protegido.guardado;

  bloqueio.pedirDescarte = () => {
    if ((rascunhoAlterado() || escritoSemGuarda()) && !emEnvio.current && !descartar) {
      if (local && document.activeElement instanceof HTMLElement)
        editando.current = document.activeElement;
      mostrarDescarte(true);
    }
  };

  useSaidaDaAgenda(() => {
    // Sem confirmação o pedido só existe em memória até a próxima tentativa.
    if (semRecibo || pedidoPendenteDaReserva) return true;
    if (!bloqueio.atual()) return false;
    bloqueio.pedirDescarte();
    return true;
  });

  async function conferirNaAgenda() {
    setNaAgenda("conferindo");
    let achado: "existe" | "ausente" | "sem_resposta" = "existe";
    try {
      await cliente.dados.consultar("detalheDoEvento", { id: identificadorDoEvento() });
    } catch (erro) {
      // Excluído responde como inexistente.
      achado =
        erro instanceof FalhaDeDados && erro.codigo === "nao_encontrado"
          ? "ausente"
          : "sem_resposta";
    }
    setNaAgenda(achado);
    return achado;
  }

  function mudar(campos: Partial<Rascunho>) {
    const existente = campos.tarefa ? reservaPendente(cliente.dados, campos.tarefa) : undefined;
    if (campos.tarefa !== undefined) setReservaExibida(existente);
    const minutos = existente?.horario.duration_minutes;
    const horario =
      existente && minutos !== undefined
        ? {
            date: existente.horario.date,
            time: existente.horario.time,
            duracao: duracoes.includes(minutos) ? String(minutos) : "custom",
            minutos: String(minutos),
          }
        : {};
    const novo = { ...rascunho.current, ...campos, ...horario };
    rascunho.current = novo;
    setDados(novo);
  }

  async function gravar(acao: Acao, escopo: Escopo) {
    if (emEnvio.current || reservaConcluida.current || versaoMudou) return;
    const compromisso = janela.modo === "nova" ? null : janela.ocorrencia;
    let comando: Comando | undefined;
    let pedidoDoEvento = eventoExibido;
    let pedidoDaReserva = pedidoPendenteDaReserva;
    let desfazer: ((versao: number) => Comando) | undefined;
    const versao = evento?.version ?? reserva?.version;
    if (acao === "excluir" && compromisso && versao !== undefined) {
      const exclusao = excluirComando(compromisso, versao, evento, escopo);
      comando = exclusao.comando;
      desfazer = exclusao.desfazer;
    } else if (dados.tipo === "reserva") {
      const horario = horarioDoRascunho(dados, zona);
      const leu = novaReserva.safeParse({ task_id: dados.tarefa, quando: horario });
      if (!pedidoDaReserva && leu.success) {
        if (compromisso && reserva) {
          comando = {
            command: "moverReserva",
            entity_id: compromisso.event_id,
            observed_version: reserva.version,
            changes: {
              quando: {
                seen: janela.modo === "mover" ? compromisso.schedule : reserva.schedule,
                next: leu.data.quando,
              },
              ...(janela.modo === "mover" && { ocorrencia_vista: horarioVisto(compromisso) }),
            },
          };
        } else {
          pedidoDaReserva = prepararReserva(cliente, leu.data.task_id, leu.data.quando);
        }
      }
    } else if (!pedidoDoEvento) {
      const leu = lerEvento(dados, zona);
      if (leu.success) {
        if (compromisso && evento) {
          try {
            comando = editarComandoDeEvento(
              evento,
              compromisso,
              leu.data,
              escopo,
              janela.modo === "mover" ? "mover" : "editar",
            );
          } catch (erro) {
            if (!(erro instanceof RangeError)) throw erro;
            setFalha(erro.message);
            setAcaoPendente(null);
            return;
          }
        } else {
          pedidoDoEvento = prepararEvento(
            cliente,
            criarComandoDeEvento(identificadorDoEvento(), leu.data),
            dados,
          );
        }
      }
    }
    if (!comando && !pedidoDaReserva && !pedidoDoEvento) {
      setFalha(
        dados.tipo === "reserva" && !dados.tarefa
          ? "Selecione uma tarefa para reservar horário."
          : "Confira o título, a data, o horário, a duração e a repetição.",
      );
      setAcaoPendente(null);
      return;
    }
    if (comando && Object.keys(comando.changes).length === 0) {
      original.current = rascunho.current;
      fechar();
      return;
    }
    if (comando) pendente.current ??= criarOperacao(comando, cliente);
    if (pedidoDoEvento) setEventoExibido(pedidoDoEvento);
    if (pedidoDaReserva) setReservaExibida(pedidoDaReserva);
    emEnvio.current = true;
    setOcupada(true);
    setFalha(null);
    setConflito(null);
    try {
      const enviar =
        pedidoDoEvento?.enviar() ??
        pedidoDaReserva?.enviar() ??
        (pendente.current && cliente.dados.enviar(pendente.current));
      if (!enviar) return;
      let recibo = await enviar;
      // Recusado, e não estava na Agenda: ou foi excluído, e o identificador não volta, ou outra
      // aba o criou depois da conferência. Só o primeiro caso pede outro.
      if (recibo.result !== "applied" && pedidoDoEvento && naAgenda === "ausente") {
        const leu = lerEvento(dados, zona);
        if (leu.success) {
          if ((await conferirNaAgenda()) !== "ausente") {
            // O aviso da conferência diz o que houve, e o rascunho fica.
            setEventoExibido(undefined);
            setSemRecibo(false);
            return;
          }
          setNaAgenda(null);
          idDoEvento.current = cliente.ids.novo();
          pedidoDoEvento = prepararEvento(
            cliente,
            criarComandoDeEvento(idDoEvento.current, leu.data),
            dados,
          );
          setEventoExibido(pedidoDoEvento);
          recibo = await pedidoDoEvento.enviar();
        }
      }
      setEventoExibido(undefined);
      setReservaExibida(undefined);
      pendente.current = null;
      edicaoIncerta.current = false;
      setSemRecibo(false);
      if (recibo.result !== "applied") {
        if (recibo.result === "conflict") {
          aoReler();
          if (janela.modo === "mover") aoConflitoDeMovimento(dados);
          if (janela.modo === "editar" && acao === "salvar")
            setConflito({ anterior: semana, pedido: dados });
        }
        setFalha(
          recibo.result === "conflict"
            ? local
              ? "O compromisso mudou. Copie suas alterações e abra de novo."
              : "Este compromisso mudou em outro aparelho. Copie as alterações que quer guardar e reabra o compromisso."
            : (recibo.message ?? "Não foi possível salvar o compromisso."),
        );
        return;
      }
      if (pedidoDaReserva) reservaConcluida.current = true;
      const gravado = reaberta ? formatoDoRascunho.safeParse(pedidoDoEvento?.rascunho) : undefined;
      void protegido.finalizar(
        gravado?.success
          ? { reconhecer: (salvo) => salvo.descricao === JSON.stringify(gravado.data) }
          : undefined,
      );
      const focarNovoEvento =
        acao === "excluir" ||
        janela.modo === "mover" ||
        Boolean(
          compromisso &&
            (dados.date !== original.current.date ||
              dados.diaInteiro !== original.current.diaInteiro),
        );
      original.current = rascunho.current;
      emEnvio.current = false;
      aoSalvar(
        acao === "excluir"
          ? "Compromisso excluído."
          : dados.tipo === "reserva"
            ? "Horário reservado."
            : "Compromisso salvo.",
        recibo.version && desfazer ? desfazer(recibo.version) : undefined,
        focarNovoEvento,
      );
      fechar();
    } catch (erro) {
      if (erro instanceof FalhaDeDados && ["sem_internet", "sem_resposta"].includes(erro.codigo))
        setQuedaDeRede(true);
      const semResposta = erro instanceof FalhaDeDados && erro.codigo === "sem_resposta";
      const aguardandoReserva = pedidoDaReserva && reservaPendente(cliente.dados, dados.tarefa);
      const aguardandoEvento = pedidoDoEvento && eventoPendente(cliente.dados);
      edicaoIncerta.current ||= Boolean(pendente.current && envioIncerto(erro));
      if (!edicaoIncerta.current) pendente.current = null;
      setEventoExibido(aguardandoEvento);
      setReservaExibida(aguardandoReserva);
      const semConfirmacao = Boolean(aguardandoEvento || edicaoIncerta.current);
      setSemRecibo(semConfirmacao);
      setFalha(
        semConfirmacao
          ? avisoIncerto
          : aguardandoReserva && semResposta
            ? null
            : textoDaFalha(erro, "Não foi possível salvar o compromisso."),
      );
    } finally {
      setOcupada(false);
      emEnvio.current = false;
    }
  }

  function salvar(envio: FormEvent<HTMLFormElement>) {
    envio.preventDefault();
    if (descartar || conferirAntes || mostrarHorarioAtual) return;
    if (dados.tipo === "evento" && naAgenda) {
      if (naAgenda === "sem_resposta") void conferirNaAgenda();
      if (naAgenda !== "ausente") return;
    }
    const acao = acaoPendente ?? "salvar";
    if (!acaoPendente && janela.modo === "editar" && !rascunhoAlterado()) {
      fechar();
      return;
    }
    if (!acaoPendente && evento?.definition.recurrence) {
      setAcaoPendente(acao);
      setEscopo(
        dados.repeticao !== original.current.repeticao ||
          dados.ate !== original.current.ate ||
          !comparar(dados.dias, original.current.dias)
          ? "all"
          : "one",
      );
      return;
    }
    void gravar(acao, escopo);
  }

  const repetida = Boolean(evento?.definition.recurrence);
  const mudouRepeticao =
    dados.repeticao !== original.current.repeticao ||
    dados.ate !== original.current.ate ||
    !comparar(dados.dias, original.current.dias);
  const relida = conflito && semana !== conflito.anterior ? semana : undefined;
  const atual =
    janela.modo === "editar" && !avisoDaSemana
      ? relida?.occurrences.find(
          (item) =>
            !item.busy &&
            !item.external &&
            item.event_id === janela.ocorrencia.event_id &&
            (!evento?.definition.recurrence ||
              item.original_date === janela.ocorrencia.original_date),
        )
      : undefined;
  const perda = evento?.definition.exceptions.length ?? 0;
  const principal =
    janela.modo === "mover"
      ? "Mover compromisso"
      : dados.tipo === "reserva" && janela.modo === "nova"
        ? "Reservar horário"
        : "Salvar compromisso";
  return (
    <form onSubmit={salvar}>
      <DialogoCorpo>
        {janela.modo !== "nova" &&
          janela.modo !== "mover" &&
          dados.tipo === "evento" &&
          protegido.porta && <AvisoDeRascunho estado={protegido} Botao={Botao} />}
        {naAgenda === "existe" && (
          <div role="status">
            <p>Este evento já está na Agenda.</p>
            <p>Para mudar algo, copie daqui e abra o evento.</p>
            <Botao
              type="button"
              onClick={() => {
                void protegido.finalizar();
                rascunho.current = original.current;
                setDados(original.current);
                fechar();
              }}
            >
              Descartar rascunho
            </Botao>
          </div>
        )}
        {naAgenda === "sem_resposta" && (
          <p role="alert">Não foi possível conferir se o evento já está na Agenda.</p>
        )}
        {versaoMudou && (
          <section aria-label="Comparar compromisso">
            <p>O compromisso mudou desde o rascunho. Compare os valores antes de escolher.</p>
            {valoresDaComparacao(original.current).map(([rotulo, atual], indice) => {
              const rascunho = valoresDaComparacao(dados)[indice]?.[1] ?? "";
              return atual === rascunho ? null : (
                <p key={rotulo}>
                  <strong>{rotulo}:</strong> atual: {atual}; rascunho: {rascunho}.
                </p>
              );
            })}
            <p>Os valores do rascunho estão abaixo. Escolha quais manter.</p>
            <Botao type="button" onClick={() => setVersaoMudou(false)}>
              Usar meu rascunho
            </Botao>
            <Botao
              type="button"
              onClick={() => {
                rascunho.current = original.current;
                setDados(original.current);
                setVersaoMudou(false);
                void protegido.descartar();
              }}
            >
              Manter compromisso atual
            </Botao>
          </section>
        )}
        {pedidoDeMovimento && janela.modo === "mover" && (
          <CompararAlteracoes
            antes={janela.ocorrencia}
            atual={dados}
            pedido={pedidoDeMovimento}
            fuso={zona}
            aviso={
              local ? "O horário mudou. Reabra o compromisso para movê-lo." : AVISO_DO_MOVIMENTO
            }
            indisponivel="O horário não está disponível."
          />
        )}
        {conflito && falha && (
          <CompararAlteracoes
            antes={original.current}
            atual={atual}
            pedido={conflito.pedido}
            fuso={zona}
            aviso={falha}
            indisponivel={
              !semana || avisoDaSemana
                ? "Não foi possível conferir a semana."
                : relida
                  ? "O compromisso não aparece mais nesta semana."
                  : "Conferindo a semana…"
            }
          />
        )}
        {avisoDaSemana && <p role="status">{avisoDaSemana}</p>}
        {pedidoPendenteDaReserva && !ocupada && (
          <p role="status">{local ? avisoIncerto : avisoDaReservaIncerta}</p>
        )}
        <Grupo
          className="agenda-campos"
          disabled={
            mostrarHorarioAtual ||
            versaoMudou ||
            ocupada ||
            semRecibo ||
            Boolean(pedidoPendenteDaReserva) ||
            Boolean(acaoPendente) ||
            descartar
          }
        >
          <CamposDoCompromisso
            id={id}
            dados={dados}
            mudar={mudar}
            modo={janela.modo}
            temErro={Boolean(falha)}
            checagem={
              conferirAntes ? (
                <HorariosJaReservados
                  leitura={leituraDaReserva}
                  aoContinuar={() => confirmarTarefa(dados.tarefa)}
                />
              ) : undefined
            }
          />
        </Grupo>
        {janela.modo === "nova" && dados.tipo === "evento" && protegido.porta && (
          <AvisoDeRascunho estado={protegido} Botao={Botao} />
        )}
        {abrirTarefa && !acaoPendente && !descartar && (
          <Botao
            variante="texto"
            disabled={ocupada || semRecibo || rascunhoAlterado()}
            onClick={abrirTarefa}
          >
            Abrir tarefa
          </Botao>
        )}
        {NoEvento && janela.modo === "editar" && evento && (
          <NoEvento evento={{ id: janela.ocorrencia.event_id }} />
        )}
        {acaoPendente && !descartar && (
          <Grupo ref={grupoDaSerie} className="agenda-escopo" disabled={ocupada || semRecibo}>
            <legend>
              {acaoPendente === "excluir"
                ? "Excluir compromisso?"
                : "Quais compromissos quer alterar?"}
            </legend>
            {repetida && (
              <>
                <Radio
                  rotulo={local ? "Só este dia" : "Só este"}
                  superficie="janela"
                  name="escopo"
                  checked={escopo === "one"}
                  disabled={acaoPendente === "salvar" && mudouRepeticao}
                  onChange={() => setEscopo("one")}
                />
                <Radio
                  rotulo="Todos"
                  superficie="janela"
                  name="escopo"
                  checked={escopo === "all"}
                  onChange={() => setEscopo("all")}
                />
                {escopo === "all" && (
                  <p>
                    {local ? (
                      <>
                        {acaoPendente === "excluir"
                          ? "A série inteira irá para Excluídas."
                          : "A alteração vale para toda a série."}
                        {acaoPendente !== "excluir" &&
                          perda > 0 &&
                          (perda === 1
                            ? " A alteração de um dia será perdida."
                            : " As alterações de dias individuais serão perdidas.")}
                      </>
                    ) : acaoPendente === "excluir" ? (
                      `A série inteira será retirada, com ${perda} exceção(ões). Você pode desfazer a exclusão.`
                    ) : (
                      `O ajuste vale para a série inteira. ${perda} exceção(ões) serão descartadas.`
                    )}
                  </p>
                )}
              </>
            )}
          </Grupo>
        )}
        {descartar && (
          <section className="agenda-confirmacao" aria-labelledby={`${id}-descarte`}>
            <h3 id={`${id}-descarte`}>Descartar alterações?</h3>
            <div>
              <Botao ref={continuar} variante="horizonte" onClick={() => mostrarDescarte(false)}>
                Continuar editando
              </Botao>
              <Botao
                variante={local ? "perigo" : "principal"}
                onClick={() => {
                  void protegido.finalizar();
                  rascunho.current = original.current;
                  setDados(original.current);
                  mostrarDescarte(false);
                  fechar();
                }}
              >
                Descartar
              </Botao>
            </div>
          </section>
        )}
        {falha && !conflito && (
          <p className="erro" role="alert">
            {falha}
          </p>
        )}
      </DialogoCorpo>
      {!descartar && !mostrarHorarioAtual && (
        <DialogoRodape>
          {janela.modo === "editar" && !acaoPendente && (
            <Botao
              variante="texto"
              className="agenda-excluir"
              disabled={ocupada || semRecibo}
              onClick={() => {
                setAcaoPendente("excluir");
                setEscopo("one");
              }}
            >
              Excluir
            </Botao>
          )}
          <Botao
            variante="texto"
            disabled={ocupada || semRecibo}
            onClick={acaoPendente ? () => setAcaoPendente(null) : pedirFechar}
          >
            Cancelar
          </Botao>
          {!conferirAntes && (
            <Botao
              ref={confirmarExclusao}
              type="submit"
              variante={acaoPendente === "excluir" ? "perigo" : "principal"}
              carregando={ocupada || naAgenda === "conferindo"}
              disabled={dados.tipo === "evento" && naAgenda === "existe"}
            >
              {pedidoPendenteDaReserva
                ? "Confirmar novamente"
                : semRecibo
                  ? local
                    ? "Tentar de novo"
                    : "Enviar novamente"
                  : acaoPendente === "excluir"
                    ? "Excluir compromisso"
                    : acaoPendente
                      ? "Confirmar alteração"
                      : principal}
            </Botao>
          )}
        </DialogoRodape>
      )}
    </form>
  );
}

export function JanelaDaAgenda({
  janela,
  semana,
  fuso,
  avisoDaSemana,
  focoAlternativo,
  aoFechar,
  aoSalvar,
  aoReler,
  noEvento,
}: {
  noEvento?: NoEvento | undefined;
  semana?: Semana;
  janela: JanelaAberta;
  fuso: Fuso;
  avisoDaSemana: string | null;
  focoAlternativo: RefObject<HTMLButtonElement | null>;
  aoFechar: () => void;
  aoSalvar: Salvar;
  aoReler: () => void;
}) {
  const { dados, segurarJanelas } = useCliente();
  const id = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const bloqueio = useRef({ atual: () => false, pedirDescarte: () => {} });
  const [detalhe, setDetalhe] = useState<Detalhe | null>(janela.modo === "nova" ? {} : null);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [pedidoDeMovimento, setPedidoDeMovimento] = useState<Rascunho | null>(null);
  const mostrarHorarioAtual = pedidoDeMovimento !== null;
  const edicaoIncerta = useRef(false);
  const local = useAgendaLocal();
  const noMac = Boolean(local);
  const irParaTarefa = useRef(false);
  const pedirDescarte = () => bloqueio.current.pedirDescarte();
  const voltarAoNovoEvento = useRef(false);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    segurar: () => bloqueio.current.atual(),
    aoImpedirVolta: pedirDescarte,
    aoFechar() {
      const focoAtual = document.activeElement;
      if (
        voltarAoNovoEvento.current &&
        !document.querySelector("dialog[open]") &&
        !(focoAtual instanceof HTMLElement && focoAtual.matches('[data-movendo="true"]')) &&
        (focoAtual === document.body ||
          focoAtual === janela.acionador ||
          focoAtual === focoAlternativo.current)
      )
        focoAlternativo.current?.focus();
      if (edicaoIncerta.current) aoReler();
      aoFechar();
      if (irParaTarefa.current && janela.modo === "editar" && janela.ocorrencia.task_id)
        local?.abrirTarefa(janela.ocorrencia.task_id, janela.acionador);
    },
  });

  function pedirFechar() {
    const suspensa = typeof segurarJanelas === "function" ? segurarJanelas() : segurarJanelas;
    if (suspensa) return;
    if (bloqueio.current.atual()) pedirDescarte();
    else fechar();
  }

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tentativa pede nova leitura depois de uma falha.
  useEffect(() => {
    if (janela.modo === "nova") return;
    let vigente = true;
    const reserva = Boolean(janela.ocorrencia.task_id);
    const nome = reserva ? "detalheDaReserva" : "detalheDoEvento";
    setErro(null);
    void dados
      .consultar(nome, { id: janela.ocorrencia.event_id })
      .then((resposta) => {
        if (!vigente) return;
        setDetalhe(
          reserva
            ? { reserva: respostaDetalheDaReserva.parse(resposta) }
            : { evento: respostaDetalheDoEvento.parse(resposta) },
        );
      })
      .catch((erro: unknown) => {
        if (vigente) {
          setErro(
            noMac
              ? "Não foi possível abrir o compromisso."
              : faltaRespostaDaAgenda(erro)
                ? avisoSemServico("A Agenda precisa de internet para abrir o compromisso.")
                : textoDaFalha(erro, "Não foi possível abrir o compromisso."),
          );
        }
      });
    return () => {
      vigente = false;
    };
  }, [dados, janela, noMac, tentativa]);

  const reserva = janela.modo !== "nova" && janela.ocorrencia.task_id;
  const titulo =
    janela.modo === "nova"
      ? "Novo evento"
      : janela.modo === "mover"
        ? reserva
          ? "Mover reserva"
          : "Mover evento"
        : reserva
          ? "Editar reserva"
          : "Editar evento";
  return (
    <Dialogo
      id={`${id}-janela`}
      ref={dialogo}
      aria-labelledby={`${id}-titulo-da-janela`}
      acionador={janela.acionador}
      focoAlternativoRef={focoAlternativo}
      className="agenda-janela"
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechar();
      }}
    >
      <DialogoCabecalho>
        <h2 id={`${id}-titulo-da-janela`}>{titulo}</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={pedirFechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      {mostrarHorarioAtual &&
      detalhe?.evento &&
      janela.modo !== "nova" &&
      !ocorrenciaAindaExiste(detalhe.evento.definition, janela.ocorrencia) ? (
        <DialogoCorpo>
          <p role="alert">Esta ocorrência não está mais disponível. Confira a semana atual.</p>
        </DialogoCorpo>
      ) : detalhe ? (
        <FormularioDoCompromisso
          id={id}
          janela={janela}
          fuso={fuso}
          detalhe={detalhe}
          fechar={fechar}
          pedirFechar={pedirFechar}
          bloqueio={bloqueio.current}
          abrirTarefa={
            local && reserva && janela.modo === "editar"
              ? () => {
                  irParaTarefa.current = true;
                  fechar();
                }
              : undefined
          }
          aoSalvar={(texto, desfazer, focarNovoEvento) => {
            voltarAoNovoEvento.current = focarNovoEvento;
            aoSalvar(texto, desfazer, focarNovoEvento);
          }}
          aoReler={aoReler}
          semana={semana}
          pedidoDeMovimento={pedidoDeMovimento}
          aoConflitoDeMovimento={(pedido) => {
            bloqueio.current.atual = () => false;
            bloqueio.current.pedirDescarte = () => {};
            setPedidoDeMovimento(pedido);
            setDetalhe(null);
            setTentativa((vez) => vez + 1);
          }}
          edicaoIncerta={edicaoIncerta}
          mostrarHorarioAtual={mostrarHorarioAtual}
          avisoDaSemana={avisoDaSemana}
          noEvento={noEvento}
        />
      ) : (
        <DialogoCorpo>
          {pedidoDeMovimento && janela.modo === "mover" && (
            <CompararAlteracoes
              antes={janela.ocorrencia}
              atual={undefined}
              pedido={pedidoDeMovimento}
              fuso={janela.ocorrencia.schedule.time_zone}
              aviso={
                local ? "O horário mudou. Reabra o compromisso para movê-lo." : AVISO_DO_MOVIMENTO
              }
              indisponivel={erro ? "Não foi possível conferir o horário." : "Conferindo o horário…"}
            />
          )}
          {erro ? (
            <>
              <p role="alert">{erro}</p>
              <Botao variante="texto" onClick={() => setTentativa((n) => n + 1)}>
                Tentar novamente
              </Botao>
            </>
          ) : (
            <Esqueleto rotulo="Carregando compromisso…" />
          )}
        </DialogoCorpo>
      )}
    </Dialogo>
  );
}
