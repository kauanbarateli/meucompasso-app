"use client";

/** O plano de estudos de uma matéria: criar, conferir a prévia, ver, fixar, replanejar e remover. */
import { type DiaCivil, diaCivil, type Fuso } from "@app/base/tempo";
import {
  type Comando,
  criarOperacao,
  FalhaDeDados,
  type Operacao,
  type Recibo,
} from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useDiaDeHoje,
  useHistoricoDoDialogo,
  useJanelaAberta,
  useProtegerRascunho,
} from "@app/cliente/interface";
import {
  avisoSemServico,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Selecao,
} from "@app/ui";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { inicioDaSemana, resumoDaSemana } from "../dominio.ts";
import { useDescarteDeSessao } from "./descarte-de-sessao.tsx";
import type { TipoDeSessao } from "./distribuicao.ts";
import { useEstudosNoMac } from "./no-mac.tsx";
import { type AulaDoPlano, fraseDoQueFalta, mudancasDaPrevia, tituloDaSessao } from "./plano.ts";
import { type PlanoGuardado, planoGuardado } from "./plano-contrato.ts";
import { estadoDaSessao } from "./sessao-contrato.ts";
import { JanelaDaSessao, SessaoDoPlano } from "./sessao-tela.tsx";
import "./plano.css";

export interface MateriaComPlano {
  id: string;
  name: string;
  subject: string;
  exam_on: string | null;
  lessons: readonly AulaDoPlano[];
}

interface Horario {
  date: string;
  start: number;
  minutes: number;
}
interface SessaoNaTela extends Horario {
  kind: TipoDeSessao;
  lesson_id: string | null;
  part: number;
  parts: number;
}
type Previa =
  | { status: "prova_passada" | "prova_distante" }
  | {
      status: "calculada";
      sessions: (SessaoNaTela & { title: string })[];
      missing: number;
      leftovers: { title: string; minutes: number }[];
      minutes_that_fit: number | null;
      changes: {
        session_id: string;
        title: string;
        before: Horario;
        after: Horario | null;
        moved: boolean;
      }[];
      added: number;
    };
type Calculada = Extract<Previa, { status: "calculada" }>;
type Detalhe = { version: number; sessions: (SessaoNaTela & { id: string; fixed: boolean })[] };
type Linha = { id: string; version: number; state: string };
interface Janela {
  prova: string;
  minutos: string;
  dias: number[];
  de: string;
  ate: string;
  tiradas: string[];
}

const SEM_INTERNET = "Criar e replanejar o plano pedem internet.";
const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const dia = new Intl.DateTimeFormat("pt-BR", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const nomeDoDia = (data: string) => dia.format(new Date(`${data}T00:00:00Z`));
const relogio = (minuto: number) =>
  `${String(Math.floor(minuto / 60)).padStart(2, "0")}:${String(minuto % 60).padStart(2, "0")}`;
const minutoDe = (hora: string) => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
const quando = ({ date, start }: Horario) => `${nomeDoDia(date)}, ${relogio(start)}`;
const comoRegra = ({ date, start, minutes, kind, lesson_id }: SessaoNaTela) => ({
  data: date as DiaCivil,
  inicio: start,
  minutos: minutes,
  tipo: kind,
  aulaId: lesson_id,
});

function porSemana<T extends { date: string }>(sessoes: readonly T[]) {
  const semanas = new Map<string, T[]>();
  for (const sessao of sessoes) {
    const semana = inicioDaSemana(diaCivil(sessao.date));
    semanas.set(semana, [...(semanas.get(semana) ?? []), sessao]);
  }
  return [...semanas];
}

function Cabecalho({ comRodape, children }: { comRodape: boolean; children: ReactNode }) {
  return comRodape ? <DialogoCabecalho>{children}</DialogoCabecalho> : <header>{children}</header>;
}

function Caixa({
  titulo,
  fechar,
  temRascunho,
  acionador,
  concluirRef,
  fecharAoConcluir,
  pedirAcaoRef,
  comRodape = false,
  botaoDaSessao,
  ocupado = false,
  children,
}: {
  titulo: string;
  fechar: () => void;
  temRascunho?: (() => boolean) | undefined;
  acionador: HTMLElement | null;
  concluirRef?: { current: () => void } | undefined;
  fecharAoConcluir?: (() => void) | undefined;
  pedirAcaoRef?: { current: (acao: () => void) => void } | undefined;
  /** O conteúdo traz o corpo e o rodapé: o cabeçalho e as ações ficam parados, o corpo rola. */
  comRodape?: boolean;
  botaoDaSessao?: HTMLElement | undefined;
  ocupado?: boolean;
  children: ReactNode | ((cancelar: () => void) => ReactNode);
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const descarte = useDescarteDeSessao();
  const autorizado = useRef(false);
  const concluida = useRef(false);
  const { fechar: fecharNoHistorico, finalizar } = useHistoricoDoDialogo({
    dialogoRef: ref,
    segurar: () => !autorizado.current && (ocupado || (temRascunho?.() ?? false)),
    aoImpedirVolta: () =>
      !ocupado &&
      descarte.perguntar(temRascunho?.() ?? false, () => {
        autorizado.current = true;
        fecharNoHistorico();
      }),
    aoFechar: () => {
      if (concluida.current) (fecharAoConcluir ?? fechar)();
      else fechar();
    },
  });
  const pedirFechar = () =>
    !ocupado &&
    descarte.perguntar(temRascunho?.() ?? false, () => {
      autorizado.current = true;
      fecharNoHistorico();
    });
  const acoes = useRef({ concluir: () => {}, pedir: (_acao: () => void) => {} });
  acoes.current = {
    concluir: () => {
      concluida.current = true;
      autorizado.current = true;
      fecharNoHistorico();
    },
    pedir: (acao) => descarte.perguntar(temRascunho?.() ?? false, acao),
  };
  useLayoutEffect(() => {
    if (concluirRef) concluirRef.current = () => acoes.current.concluir();
    if (pedirAcaoRef) pedirAcaoRef.current = (acao) => acoes.current.pedir(acao);
    return () => {
      if (concluirRef) concluirRef.current = () => {};
      if (pedirAcaoRef) pedirAcaoRef.current = (acao) => acao();
    };
  }, [concluirRef, pedirAcaoRef]);
  // Ver sessão é outro passo. O plano sai da camada modal, mas seus formulários
  // permanecem montados. O close dessa pausa não deve consumir o histórico do plano.
  const retorno = useRef<HTMLElement | null>(null);
  const pausa = useRef(false);
  useLayoutEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    if (botaoDaSessao) {
      retorno.current = botaoDaSessao;
      if (dialogo.open) {
        pausa.current = true;
        dialogo.close();
      }
    } else if (!dialogo.open) {
      dialogo.showModal();
      const botao = retorno.current;
      if (botao?.isConnected) botao.focus();
    }
  }, [botaoDaSessao]);
  return (
    <Dialogo
      ref={ref}
      focoInicialRef={retorno}
      aria-label={titulo}
      className={`plano-janela${comRodape ? " plano-criar" : ""}`}
      acionador={acionador}
      onClose={() => {
        if (pausa.current) pausa.current = false;
        else finalizar();
      }}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechar();
      }}
    >
      <Cabecalho comRodape={comRodape}>
        <h2>{titulo}</h2>
        <Botao
          variante="texto"
          onClick={pedirFechar}
          aria-label="Fechar"
          className="dialogo-fechar"
        >
          <Icone nome="fechar" tamanho={18} />
        </Botao>
      </Cabecalho>
      <div className="plano-conteudo-da-janela" inert={descarte.perguntando || ocupado}>
        {typeof children === "function" ? children(pedirFechar) : children}
      </div>
      {descarte.pergunta}
    </Dialogo>
  );
}

/** A mesma operação fica preparada enquanto uma resposta perdida puder ser reenviada. */
function useEnvioDoPlano() {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const anterior = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function enviar(comando: Comando): Promise<Recibo | null> {
    if (ocupado) return null;
    const chave = JSON.stringify(comando);
    const operacao =
      anterior.current?.chave === chave
        ? anterior.current.operacao
        : criarOperacao(comando, cliente);
    anterior.current = { chave, operacao };
    setOcupado(true);
    setErro(null);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      anterior.current = null;
      if (recibo.result !== "applied")
        setErro(
          recibo.message ??
            (local
              ? "O plano mudou. Confira e tente de novo."
              : "Isto mudou em outro aparelho. Confira e tente novamente."),
        );
      return recibo;
    } catch (falha) {
      setErro(
        local
          ? "Não foi possível salvar o plano. Tente de novo."
          : falha instanceof FalhaDeDados && falha.codigo !== "sem_resposta"
            ? falha.message
            : SEM_INTERNET,
      );
      return null;
    } finally {
      setOcupado(false);
    }
  }
  return { enviar, ocupado, erro, setErro };
}

function CamposDaJanela({
  janela,
  mudar,
  materia,
  ajustesAbertos,
  abrirAjustes,
}: {
  janela: Janela;
  mudar: (janela: Janela) => void;
  materia: MateriaComPlano;
  ajustesAbertos: boolean;
  abrirAjustes: (abertos: boolean) => void;
}) {
  const id = useId();
  const alternar = <T,>(lista: T[], item: T) =>
    lista.includes(item) ? lista.filter((outro) => outro !== item) : [...lista, item];
  const abertas = materia.lessons.filter((aula) => !aula.completed);
  const escolhidas = abertas.filter((aula) => !janela.tiradas.includes(aula.id)).length;
  const resumo = [
    janela.dias.length === DIAS.length
      ? "Todos os dias"
      : DIAS.filter((_, numero) => janela.dias.includes(numero)).join(", ") || "Nenhum dia",
    `${janela.de} às ${janela.ate}`,
    abertas.length > 0 &&
      `${escolhidas} de ${abertas.length} ${abertas.length === 1 ? "aula" : "aulas"}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <div className="campo">
        <span className="plano-rotulo">Matéria</span>
        <div className="plano-materia">{materia.name}</div>
      </div>
      <div className="plano-faixa plano-prova">
        <Campo
          id={`${id}-prova`}
          rotulo="Data da prova"
          type="date"
          required
          value={janela.prova}
          onChange={(e) => mudar({ ...janela, prova: e.currentTarget.value })}
        />
        <Campo
          id={`${id}-minutos`}
          rotulo="Minutos por dia"
          type="number"
          required
          min={10}
          max={1440}
          value={janela.minutos}
          onChange={(e) => mudar({ ...janela, minutos: e.currentTarget.value })}
        />
      </div>
      <details
        className="plano-ajustes"
        // Em estado, e não em referência: o redesenho do erro não pode fechar o que o erro abriu.
        open={ajustesAbertos}
        onToggle={(e) => abrirAjustes(e.currentTarget.open)}
        // Campo recusado dentro de um bloco fechado não mostraria o aviso do navegador.
        onInvalidCapture={(e) => {
          e.currentTarget.open = true;
        }}
      >
        <summary>
          <Icone nome="detalhe" tamanho={18} />
          <span>Ajustar dias e aulas</span>
          <span className="plano-ajustes-resumo">{resumo}</span>
        </summary>
        <div className="plano-ajustes-campos">
          <fieldset>
            <legend>Dias da semana</legend>
            {DIAS.map((nome, numero) => (
              <Selecao
                key={nome}
                rotulo={nome}
                checked={janela.dias.includes(numero)}
                onChange={() => mudar({ ...janela, dias: alternar(janela.dias, numero) })}
              />
            ))}
          </fieldset>
          <div className="plano-faixa">
            <Campo
              id={`${id}-de`}
              rotulo="Das"
              type="time"
              required
              value={janela.de}
              onChange={(e) => mudar({ ...janela, de: e.currentTarget.value })}
            />
            <Campo
              id={`${id}-ate`}
              rotulo="Às"
              type="time"
              required
              value={janela.ate}
              onChange={(e) => mudar({ ...janela, ate: e.currentTarget.value })}
            />
          </div>
          {abertas.length > 0 && (
            <fieldset className="plano-conteudo">
              <legend>Aulas no plano</legend>
              {abertas.map((aula) => (
                <Selecao
                  key={aula.id}
                  rotulo={`${aula.name} (${aula.minutes} min)`}
                  checked={!janela.tiradas.includes(aula.id)}
                  onChange={() => mudar({ ...janela, tiradas: alternar(janela.tiradas, aula.id) })}
                />
              ))}
            </fieldset>
          )}
        </div>
      </details>
    </>
  );
}

function Semanas<T extends SessaoNaTela>({
  sessoes,
  titulo,
  acao,
  resumo,
}: {
  sessoes: readonly T[];
  titulo: (sessao: T) => string;
  acao?: (sessao: T) => ReactNode;
  resumo?: (semana: string, sessoes: readonly T[]) => ReactNode;
}) {
  return porSemana(sessoes).map(([semana, daSemana]) => (
    <section key={semana}>
      <h3>Semana de {nomeDoDia(semana)}</h3>
      {resumo?.(semana, daSemana)}
      <ul>
        {daSemana.map((sessao) => (
          <li key={`${sessao.date} ${sessao.start}`} data-dia={sessao.date}>
            <span>{quando(sessao)}</span>
            <span>{sessao.minutes} min</span>
            <span>{titulo(sessao)}</span>
            {acao?.(sessao)}
          </li>
        ))}
      </ul>
    </section>
  ));
}

interface NaExclusao {
  plans: number;
  leaving: number;
  staying: Horario[];
}
const NAO_VOLTA = "Desfazer não recupera o plano de estudos.";

/** Na confirmação de excluir o curso: o que sai da agenda e o que fica. */
export function AvisoDoPlanoNaExclusao({ cursoId }: { cursoId: string }) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const [lido, setLido] = useState<NaExclusao | { causa: unknown } | null>(null);
  useEffect(() => {
    let vale = true;
    setLido(null);
    cliente.dados
      .consultar("planoNaExclusaoDoCurso", { id: cursoId }, { somenteServico: true })
      .then((resposta) => vale && setLido(resposta as NaExclusao))
      .catch((causa) => vale && setLido({ causa }));
    return () => {
      vale = false;
    };
  }, [cliente, cursoId]);
  if (!lido) return <p role="status">Conferindo o plano de estudos…</p>;
  if ("causa" in lido)
    return (
      <p>
        {local
          ? "Não foi possível conferir as sessões."
          : avisoSemServico("Sem internet para contar as sessões.", lido.causa)}{" "}
        Sessões futuras não fixadas saem da agenda.{" "}
        {local ? "Restaurar o curso não recupera o plano de estudos." : NAO_VOLTA}
      </p>
    );
  const { plans, leaving, staying } = lido;
  if (!plans) return null;
  return (
    <>
      {leaving > 0 && (
        <p>
          {leaving === 1 ? "1 sessão futura sai" : `${leaving} sessões futuras saem`} da agenda.
        </p>
      )}
      {staying.length > 0 && (
        <p>
          {staying.length === 1
            ? "1 sessão fixada fica na agenda"
            : `${staying.length} sessões fixadas ficam na agenda`}
          : {staying.map(quando).join("; ")}.
        </p>
      )}
      <p>{local ? "Restaurar o curso não recupera o plano de estudos." : NAO_VOLTA}</p>
    </>
  );
}

export function PlanoDaMateria({
  cursoId,
  cursoNome,
  materia,
  fuso,
}: {
  cursoId: string;
  cursoNome: string;
  materia: MateriaComPlano;
  fuso: Fuso | null;
}) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const hoje = useDiaDeHoje(fuso);
  const planos = useConsulta<{ items: Linha[] }>("planos", { mudaComDia: false });
  const registros = useConsulta<{ items: Linha[] }>("sessoesDeEstudo", { mudaComDia: false });
  useEffect(() => {
    const reler = () => void registros.revalidar();
    window.addEventListener("sessao-de-estudo-atualizada", reler);
    return () => window.removeEventListener("sessao-de-estudo-atualizada", reler);
  }, [registros.revalidar]);
  const atual = (planos.dados?.items ?? [])
    .map((linha) => {
      const lido = planoGuardado.safeParse(JSON.parse(linha.state));
      return lido.success ? { ...linha, plano: lido.data } : null;
    })
    .find((item) => item?.plano.subject_id === materia.id);
  const caixa = useJanelaAberta<"janela" | "previa" | "ver" | "remover">();
  const rascunhosDasSessoes = useRef(new Set<string>());
  const concluirCaixa = useRef<() => void>(() => {});
  const pedirAcao = useRef<(acao: () => void) => void>((acao) => acao());
  const acionadorDaCaixa = useRef<HTMLElement | null>(null);
  const acionadorExterno = useRef<HTMLElement | null>(null);
  const botaoPrevia = useRef<HTMLButtonElement>(null);
  const [ajustesAbertos, abrirAjustes] = useState(false);
  const botaoRemover = useRef<HTMLButtonElement>(null);
  const focoPendente = useRef<"previa" | "remover" | null>(null);
  const caixaAtual = useRef(caixa.aberta);
  caixaAtual.current = caixa.aberta;
  const fecharSeAtual = (tipo: typeof caixa.aberta) => {
    if (caixaAtual.current === tipo) fechar();
  };
  const voltarPara = (origem: "previa" | "remover") => {
    if (caixaAtual.current !== origem) return;
    focoPendente.current = origem;
    acionadorDaCaixa.current = acionadorExterno.current;
    caixa.abrir(origem === "previa" ? "janela" : "ver");
  };
  useEffect(() => {
    const alvo =
      focoPendente.current === "previa" && caixa.aberta === "janela"
        ? botaoPrevia
        : focoPendente.current === "remover" && caixa.aberta === "ver"
          ? botaoRemover
          : null;
    if (!alvo) return;
    focoPendente.current = null;
    queueMicrotask(() => alvo.current?.focus());
  }, [caixa.aberta]);
  const janelaDaSessao = useJanelaAberta<{
    acionador: HTMLElement;
    sessao: Detalhe["sessions"][number];
    plano: string;
  }>();
  const [janela, setJanela] = useState<Janela>(() => janelaInicial(materia, null));
  const inicial = useRef(janela);
  const alterouJanela = () => JSON.stringify(inicial.current) !== JSON.stringify(janela);
  useProtegerRascunho((caixa.aberta === "janela" || caixa.aberta === "previa") && alterouJanela());
  const [replanejando, setReplanejando] = useState(false);
  const [previa, setPrevia] = useState<{ lida: Calculada; plano: string; ids: string[] } | null>(
    null,
  );
  const [mudou, setMudou] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [calculando, setCalculando] = useState(false);
  const { enviar, ocupado, erro, setErro } = useEnvioDoPlano();
  const nomes = new Map(materia.lessons.map((aula) => [aula.id, aula.name]));

  function fechar() {
    rascunhosDasSessoes.current.clear();
    caixa.fechar();
    setPrevia(null);
    setMudou(null);
    setAviso(null);
    setErro(null);
  }
  function abrirJanela(replanejar: boolean) {
    fechar();
    abrirAjustes(false);
    setReplanejando(replanejar);
    inicial.current = janelaInicial(materia, replanejar ? (atual?.plano ?? null) : null);
    setJanela(inicial.current);
    caixa.abrir("janela");
  }
  const dados = (usada: Janela) => ({
    course_id: cursoId,
    subject_id: materia.id,
    exam_on: usada.prova,
    minutes_per_day: Number(usada.minutos),
    weekdays: usada.dias,
    from: minutoDe(usada.de),
    to: minutoDe(usada.ate),
    removed: usada.tiradas,
  });

  async function verPrevia(usada: Janela) {
    setAviso(null);
    setErro(null);
    setMudou(null);
    if (hoje && usada.prova <= hoje) {
      setAviso("A prova é hoje ou já passou. Escolha uma data à frente para montar o plano.");
      return null;
    }
    if (!usada.dias.length) {
      abrirAjustes(true);
      setAviso("Escolha ao menos um dia da semana.");
      return null;
    }
    if (minutoDe(usada.ate) - minutoDe(usada.de) < 10) {
      abrirAjustes(true);
      setAviso("O horário do dia precisa caber uma sessão de 10 minutos.");
      return null;
    }
    setCalculando(true);
    try {
      const lida = (await cliente.dados.consultar(
        "previaDoPlano",
        {
          pedido: JSON.stringify({
            ...dados(usada),
            plan_id: replanejando ? (atual?.id ?? null) : null,
          }),
        },
        { somenteServico: true },
      )) as Previa | null;
      if (!lida) setAviso("Esta matéria não está disponível.");
      else if (lida.status !== "calculada")
        setAviso(
          lida.status === "prova_passada"
            ? "A prova é hoje ou já passou. Escolha uma data à frente para montar o plano."
            : "Escolha uma prova em até um ano.",
        );
      else {
        // Os identificadores nascem com a prévia: aceitar de novo repete o mesmo conjunto.
        setPrevia({
          lida,
          plano: replanejando && atual ? atual.id : cliente.ids.novo(),
          ids: lida.sessions.map(() => cliente.ids.novo()),
        });
        // Refazer a prévia já aberta não a troca por outra janela.
        if (caixa.aberta !== "previa") caixa.abrir("previa");
        return lida;
      }
    } catch {
      setAviso(local ? "Não foi possível calcular os horários. Tente de novo." : SEM_INTERNET);
    } finally {
      setCalculando(false);
    }
    return null;
  }

  async function aceitar() {
    if (!previa) return;
    const concluir = concluirCaixa.current;
    const sessions = previa.lida.sessions.map(({ title: _, ...sessao }, indice) => ({
      id: previa.ids[indice],
      ...sessao,
    }));
    const state = JSON.stringify({ ...dados(janela), sessions });
    const recibo = await enviar(
      replanejando && atual
        ? {
            command: "replanejarPlano",
            entity_id: atual.id,
            observed_version: atual.version,
            changes: { state: { seen: atual.state, next: state } },
          }
        : {
            command: "aceitarPlano",
            entity_id: previa.plano,
            observed_version: null,
            changes: { state: { next: state } },
          },
    );
    if (recibo?.result === "applied") {
      await planos.revalidar();
      concluir();
      return;
    }
    if (recibo?.code !== "agenda_mudou") return;
    const nova = await verPrevia(janela);
    if (!nova) return;
    const { sairam, entraram } = mudancasDaPrevia(
      previa.lida.sessions.map(comoRegra),
      nova.sessions.map(comoRegra),
    );
    const lista = (sessoes: typeof sairam) =>
      sessoes.map(({ data, inicio }) => quando({ date: data, start: inicio, minutes: 0 }));
    setMudou(
      `A agenda mudou desde a prévia. Saiu: ${lista(sairam).join("; ") || "nada"}. Entrou: ${lista(entraram).join("; ") || "nada"}.`,
    );
  }

  async function ver() {
    if (!atual) return;
    fechar();
    setDetalhe(null);
    caixa.abrir("ver");
    try {
      setDetalhe((await cliente.dados.consultar("planoDeEstudos", { id: atual.id })) as Detalhe);
    } catch (causa) {
      setAviso(
        local
          ? "Não foi possível abrir o plano. Tente de novo."
          : avisoSemServico(
              "Não foi possível abrir o plano. Confira a internet e tente de novo.",
              causa,
            ),
      );
    }
  }

  async function fixar(sessao: Detalhe["sessions"][number]) {
    if (!atual || !detalhe) return;
    const recibo = await enviar({
      command: "fixarSessao",
      entity_id: atual.id,
      observed_version: detalhe.version,
      changes: {
        session_id: { seen: sessao.id, next: sessao.id },
        fixed: { seen: sessao.fixed, next: !sessao.fixed },
      },
    });
    if (recibo?.result !== "applied") return;
    setDetalhe({
      version: recibo.version ?? detalhe.version + 1,
      sessions: detalhe.sessions.map((outra) =>
        outra.id === sessao.id ? { ...outra, fixed: !sessao.fixed } : outra,
      ),
    });
    await planos.revalidar();
  }

  async function remover() {
    if (!atual) return;
    const concluir = concluirCaixa.current;
    const recibo = await enviar({
      command: "excluirPlano",
      entity_id: atual.id,
      observed_version: atual.version,
      changes: { deleted: { seen: false, next: true } },
    });
    if (recibo?.result !== "applied") return;
    await planos.revalidar();
    concluir();
  }

  const titulo = (sessao: SessaoNaTela) =>
    tituloDaSessao(
      { ...comoRegra(sessao), parte: sessao.part, partes: sessao.parts },
      materia.name,
      nomes,
    );
  const falhas = (aviso ?? erro) && <p role="alert">{aviso ?? erro}</p>;

  return (
    <div className="plano">
      {atual ? (
        <>
          <Botao
            variante="contorno"
            onClick={(evento) => {
              acionadorDaCaixa.current = acionadorExterno.current = evento.currentTarget;
              void ver();
            }}
          >
            Ver plano
          </Botao>
          <Botao
            variante="contorno"
            onClick={(evento) => {
              acionadorDaCaixa.current = acionadorExterno.current = evento.currentTarget;
              abrirJanela(true);
            }}
          >
            Replanejar
          </Botao>
        </>
      ) : (
        <Botao
          variante="contorno"
          onClick={(evento) => {
            acionadorDaCaixa.current = acionadorExterno.current = evento.currentTarget;
            abrirJanela(false);
          }}
          disabled={!planos.dados}
        >
          Criar plano
        </Botao>
      )}

      {caixa.montar((aberta) => (
        <>
          {aberta === "janela" && (
            <Caixa
              titulo={replanejando ? "Replanejar" : "Criar plano de estudos"}
              acionador={acionadorDaCaixa.current}
              fechar={() => fecharSeAtual("janela")}
              temRascunho={alterouJanela}
              ocupado={calculando}
              comRodape
            >
              {(cancelar) => (
                <form
                  onSubmit={(e: FormEvent) => {
                    e.preventDefault();
                    acionadorDaCaixa.current = botaoPrevia.current;
                    void verPrevia(janela);
                  }}
                >
                  <DialogoCorpo>
                    <CamposDaJanela
                      janela={janela}
                      mudar={setJanela}
                      materia={materia}
                      ajustesAbertos={ajustesAbertos}
                      abrirAjustes={abrirAjustes}
                    />
                    {falhas}
                  </DialogoCorpo>
                  <DialogoRodape>
                    <Botao
                      type="button"
                      variante="texto"
                      className="dialogo-cancelar"
                      onClick={cancelar}
                    >
                      Cancelar
                    </Botao>
                    <Botao
                      ref={botaoPrevia}
                      type="submit"
                      className="dialogo-salvar"
                      carregando={calculando}
                    >
                      Ver prévia
                    </Botao>
                  </DialogoRodape>
                </form>
              )}
            </Caixa>
          )}

          {aberta === "previa" && previa && (
            <Caixa
              titulo="Prévia do plano"
              ocupado={ocupado || calculando}
              concluirRef={concluirCaixa}
              fecharAoConcluir={() => fecharSeAtual("previa")}
              acionador={acionadorDaCaixa.current}
              fechar={() => voltarPara("previa")}
            >
              {mudou && <p role="alert">{mudou}</p>}
              {previa.lida.missing > 0 && (
                <div className="plano-falta">
                  <p role="status">{fraseDoQueFalta(previa.lida.missing)}</p>
                  <ul>
                    <li>
                      Aumentar o tempo por dia.{" "}
                      {previa.lida.minutes_that_fit ? (
                        <Botao
                          variante="texto"
                          onClick={() => {
                            const maior = {
                              ...janela,
                              minutos: String(previa.lida.minutes_that_fit),
                            };
                            setJanela(maior);
                            void verPrevia(maior);
                          }}
                        >
                          Usar {previa.lida.minutes_that_fit} minutos por dia
                        </Botao>
                      ) : (
                        "Com este horário e estes dias, nenhum tempo por dia resolve."
                      )}
                    </li>
                    <li>
                      Tirar conteúdo.{" "}
                      <Botao
                        variante="texto"
                        onClick={() => {
                          abrirAjustes(true);
                          voltarPara("previa");
                        }}
                      >
                        Escolher aulas
                      </Botao>
                    </li>
                    <li>Aceitar incompleto. Fica de fora:</li>
                  </ul>
                  <ul>
                    {previa.lida.leftovers.map((sobra, indice) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a lista não muda de ordem.
                      <li key={indice}>
                        {sobra.title}: {sobra.minutes} min
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {replanejando && (
                <section>
                  <h3>O que muda</h3>
                  {previa.lida.changes.length === 0 && previa.lida.added === 0 && <p>Nada muda.</p>}
                  <ul>
                    {previa.lida.changes.map((troca) => (
                      <li key={troca.session_id}>
                        {troca.title}: de {quando(troca.before)}{" "}
                        {troca.after ? `para ${quando(troca.after)}` : "sai da agenda"}
                        {troca.moved && " (você tinha movido esta sessão)"}
                      </li>
                    ))}
                  </ul>
                  {previa.lida.added > 0 && <p>Sessões a mais: {previa.lida.added}.</p>}
                </section>
              )}
              <Semanas
                sessoes={previa.lida.sessions}
                titulo={(sessao: Calculada["sessions"][number]) => sessao.title}
              />
              {falhas}
              <div className="plano-acoes">
                <Botao variante="contorno" onClick={() => voltarPara("previa")}>
                  Voltar
                </Botao>
                <Botao
                  onClick={() => void aceitar()}
                  carregando={ocupado || calculando}
                  disabled={!previa.lida.sessions.length && !replanejando}
                >
                  {previa.lida.missing > 0 ? "Aceitar incompleto" : "Adicionar à Agenda"}
                </Botao>
              </div>
            </Caixa>
          )}

          {aberta === "ver" && (
            <Caixa
              titulo={`Plano de ${materia.name}`}
              botaoDaSessao={janelaDaSessao.aberta?.acionador}
              pedirAcaoRef={pedirAcao}
              acionador={acionadorDaCaixa.current}
              fechar={() => fecharSeAtual("ver")}
              temRascunho={() => rascunhosDasSessoes.current.size > 0}
            >
              {!detalhe && !aviso && <p role="status">Abrindo o plano…</p>}
              {detalhe && detalhe.sessions.length === 0 && <p>Nenhuma sessão na agenda.</p>}
              {detalhe && (
                <Semanas
                  sessoes={detalhe.sessions}
                  titulo={titulo}
                  resumo={(semana, sessoes) => {
                    const feitas = (registros.dados?.items ?? []).flatMap((linha) => {
                      try {
                        const lido = estadoDaSessao.parse(JSON.parse(linha.state));
                        return (lido.plan_id === atual?.id ||
                          (lido.plan_id === null &&
                            lido.course_id === cursoId &&
                            lido.subject_id === materia.id)) &&
                          lido.minutes !== null
                          ? [
                              {
                                id: linha.id,
                                dia: diaCivil(lido.day),
                                minutos: lido.minutes,
                                desfeita: lido.status !== "concluida",
                              },
                            ]
                          : [];
                      } catch {
                        return [];
                      }
                    });
                    const resumo = resumoDaSemana(feitas, diaCivil(semana));
                    const alvo = new Set(sessoes.map((sessao) => sessao.date)).size;
                    return (
                      <p>
                        {resumo.dias} de {alvo} {alvo === 1 ? "dia" : "dias"} · {resumo.minutos} min
                        estudados
                      </p>
                    );
                  }}
                  acao={(sessao: Detalhe["sessions"][number]) => (
                    <>
                      <SessaoDoPlano
                        curso={cursoId}
                        materia={materia.id}
                        plano={atual?.id ?? ""}
                        planejada={sessao}
                        fuso={fuso}
                        aoAlterarRascunho={(tem) => {
                          if (tem) rascunhosDasSessoes.current.add(sessao.id);
                          else rascunhosDasSessoes.current.delete(sessao.id);
                        }}
                        abrirResumo={(acionador) =>
                          janelaDaSessao.abrir({ acionador, sessao, plano: atual?.id ?? "" })
                        }
                      />
                      <Botao
                        variante="texto"
                        aria-pressed={sessao.fixed}
                        aria-label={`Fixar ${titulo(sessao)}, ${quando(sessao)}`}
                        disabled={ocupado}
                        onClick={() => void fixar(sessao)}
                      >
                        {sessao.fixed ? "Fixada" : "Fixar"}
                      </Botao>
                    </>
                  )}
                />
              )}
              {falhas}
              <div className="plano-acoes">
                <Botao
                  ref={botaoRemover}
                  variante="contorno"
                  onClick={(evento) => {
                    const acionador = evento.currentTarget;
                    pedirAcao.current(() => {
                      rascunhosDasSessoes.current.clear();
                      acionadorDaCaixa.current = acionador;
                      caixa.abrir("remover");
                    });
                  }}
                >
                  Remover plano
                </Botao>
              </div>
            </Caixa>
          )}

          {aberta === "remover" && (
            <Caixa
              titulo="Remover plano"
              concluirRef={concluirCaixa}
              fecharAoConcluir={() => fecharSeAtual("remover")}
              acionador={acionadorDaCaixa.current}
              fechar={() => voltarPara("remover")}
            >
              <p>
                As sessões que ainda não aconteceram saem da agenda. As que já passaram e as de
                aulas concluídas ficam.
              </p>
              {falhas}
              <div className="plano-acoes">
                <Botao variante="texto" onClick={() => voltarPara("remover")}>
                  Cancelar
                </Botao>
                <Botao variante="perigo" carregando={ocupado} onClick={() => void remover()}>
                  Remover plano
                </Botao>
              </div>
            </Caixa>
          )}
        </>
      ))}
      {janelaDaSessao.montar(({ acionador, sessao, plano }, fecharSessao) => (
        <JanelaDaSessao
          titulo={titulo(sessao)}
          curso={cursoNome}
          descricao={materia.subject}
          revisao={sessao.kind !== "aula"}
          minutos={sessao.minutes}
          acionador={acionador}
          fechar={fecharSessao}
        >
          {(aoAlterar, pedirFechamento, aoOcupar, concluir, registrado) => (
            <SessaoDoPlano
              curso={cursoId}
              materia={materia.id}
              plano={plano}
              planejada={sessao}
              fuso={fuso}
              modoJanela
              aoFechar={concluir}
              aoAlterarRascunho={aoAlterar}
              aoAlterarOcupacao={aoOcupar}
              aoPedirFechamento={pedirFechamento}
              aoRegistrado={registrado}
            />
          )}
        </JanelaDaSessao>
      ))}
    </div>
  );
}

function janelaInicial(materia: MateriaComPlano, plano: PlanoGuardado | null): Janela {
  if (plano)
    return {
      prova: plano.exam_on,
      minutos: String(plano.minutes_per_day),
      dias: plano.weekdays,
      de: relogio(plano.from),
      ate: relogio(plano.to % 1440),
      tiradas: plano.removed,
    };
  return {
    prova: materia.exam_on ?? "",
    minutos: "60",
    dias: [1, 2, 3, 4, 5],
    de: "08:00",
    ate: "22:00",
    tiradas: [],
  };
}
