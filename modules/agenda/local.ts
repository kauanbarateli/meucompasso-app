/**
 * A Agenda sem o serviço: a leitura sobre a cópia do titular, com a mesma montagem do servidor, e
 * a tradução dos comandos da tela para a fila e da fila para o serviço.
 *
 * A fila só leva valor simples. O que é objeto ou lista mora na cópia como texto em JSON e volta a
 * ser objeto no envio.
 */
import { identificador } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, type Fuso, type Instante, somarDias } from "@app/base/tempo";
import { eventosGoogleDaCopia, inicioDaJanelaDeEventosGoogle } from "@app/conexoes/local";
import type { Visao } from "@app/sync/motor";
import type { Alteracoes, Catalogo, Comando, Recibo } from "@app/sync/protocolo";
import { leituraDasTarefasDoMotor } from "@app/tarefas/local";
import {
  categoriasGoogle,
  filtroGoogle,
  mesPedido,
  respostaDetalheDaReserva,
  respostaDetalheDoEvento,
  semanaPedida,
} from "./contrato.ts";
import {
  type DefinicaoDeEvento,
  type Evento,
  horarioNoRelogio,
  inicioDaSemana,
} from "./dominio.ts";
import {
  gradeDoMes,
  montarAgendaDoPainel,
  montarAgendaDoSeuDia,
  montarMes,
  montarSemana,
  type SemanaLida,
  temFusoIncompativel,
} from "./lib/montagem.ts";

/** A Agenda gravada no aparelho, sem serviço e sem o prazo da cópia. */
export {
  compromissoProprioNoAparelho,
  compromissosParaAvisosNoAparelho,
  compromissosParaBusca,
  compromissoVinculavelNoApp,
  criarSessoesDeEstudoNoAparelho,
  haSessaoGravadaNoAparelho,
  horariosOcupadosNoAparelho,
  montarAreaDeAgenda,
  retirarSessoesDeEstudoNoAparelho,
  sessoesNaAgendaNoAparelho,
  tarefaTemReservaNoAparelho,
} from "./lib/area-no-aparelho.ts";
export type { SessaoNaAgenda } from "./lib/gravado.ts";

/** A cópia guarda de 30 dias atrás a 90 à frente. */
export const JANELA_DA_COPIA = { antes: 30, depois: 90 } as const;

export class AgendaForaDaCopia extends Error {
  constructor() {
    super("Esta semana precisa de internet.");
    this.name = "AgendaForaDaCopia";
  }
}

/** O que dá para escrever sem rede. Restaurar e mudar o filtro pedem o serviço. */
export const catalogoLocalDaAgenda: Catalogo = {
  criarEvento: {
    type: "evento",
    acao: "criar",
    campos: ["title", "category", "location", "description", "quando"],
  },
  editarEvento: { type: "evento", acao: "editar" },
  editarOcorrencia: { type: "evento", acao: "editar" },
  // A exclusão viaja como edição: o serviço confere a versão vista e guarda o que sai.
  excluirEvento: { type: "evento", acao: "editar" },
  criarReserva: { type: "reserva", acao: "criar", campos: ["task_id", "quando"] },
  moverReserva: { type: "reserva", acao: "editar" },
  excluirReserva: { type: "reserva", acao: "editar" },
};

const EXCECAO = /^exception_(\d{4})_(\d{2})_(\d{2})$/;

type Registro = Visao["registros"][number];

function lido(valor: unknown): unknown {
  if (typeof valor !== "string") return undefined;
  try {
    return JSON.parse(valor);
  } catch {
    return undefined;
  }
}

/** A versão das exceções viaja como `vista:prevista`; a que vem do serviço é um número. */
function versaoDasExcecoes(valor: unknown) {
  if (typeof valor !== "string") return Number(valor ?? 0);
  return Number(valor.split(":")[1] ?? 0);
}

function definicaoDoRegistro({ fields }: Registro) {
  const quando = lido(fields.quando) as { schedule?: unknown; recurrence?: unknown } | undefined;
  const exceptions = Object.entries(fields).flatMap(([chave, valor]) => {
    const [, ano, mes, dia] = EXCECAO.exec(chave) ?? [];
    const excecao = lido(valor) as { replacement?: unknown } | undefined;
    return ano && excecao
      ? [{ original_date: `${ano}-${mes}-${dia}`, replacement: excecao.replacement }]
      : [];
  });
  exceptions.sort((a, b) => a.original_date.localeCompare(b.original_date));
  const definicao = respostaDetalheDoEvento.shape.definition.safeParse({
    title: fields.title,
    category: fields.category,
    location: fields.location ?? "",
    description: fields.description ?? "",
    schedule: quando?.schedule,
    recurrence: quando?.recurrence ?? null,
    exceptions,
  });
  // O validador deixa local e descrição opcionais com `undefined`; aqui eles já vêm preenchidos.
  return definicao.success ? (definicao.data as DefinicaoDeEvento) : null;
}

const doTipo = (visao: Visao, tipo: string) =>
  visao.registros.filter(({ type, fields }) => type === tipo && fields.excluido !== true);

/** A versão de um registro criado aqui e ainda por enviar é zero na cópia. */
const versaoNaTela = ({ version }: Registro) => Math.max(1, version);

function detalheDoRegistroDeReserva(registro: Registro, titulos: ReadonlyMap<string, string>) {
  const titulo = titulos.get(String(registro.fields.task_id));
  if (titulo === undefined) return null;
  const reserva = respostaDetalheDaReserva.safeParse({
    version: versaoNaTela(registro),
    task_id: registro.fields.task_id,
    title: titulo,
    schedule: lido(registro.fields.quando),
  });
  if (!reserva.success) return null;
  return {
    id: identificador(registro.entity_id),
    ...reserva.data,
    task_id: identificador(reserva.data.task_id),
  };
}

async function tarefasDaCopia(visao: Visao) {
  const tarefas = await leituraDasTarefasDoMotor(visao).listar();
  return {
    titulos: new Map<string, string>(tarefas.map(({ id, title }) => [id, title])),
    abertas: new Set<string>(
      tarefas
        .filter(({ status }) => ["open", "in_progress", "paused"].includes(status))
        .map(({ id }) => id),
    ),
  };
}

export interface LeituraLocalDaAgenda {
  visao: Visao;
}

const TIPOS_NA_COPIA = new Set(["evento", "reserva", "preferencia_agenda_google", "evento_google"]);

/**
 * Sem nada da Agenda, a cópia não diz que não há compromisso: logo depois de atualizar o app ela
 * ainda não a trouxe. Melhor a falta de leitura do que "nenhum compromisso" para quem tem.
 */
export const temAgendaNaCopia = ({ registros }: Visao) =>
  registros.some(({ type }) => TIPOS_NA_COPIA.has(type));

export const leituraDaAgendaDoMotor = (visao: Visao): LeituraLocalDaAgenda => ({ visao });

/** Onde estão, na cópia, os compromissos pedidos: é o que o plano de estudos lê sem rede. */
export function horariosNaCopia(visao: Visao, ids: readonly string[], fusoDaConta: Fuso) {
  const pedidos = new Set(ids);
  const lidos = new Map<string, NonNullable<ReturnType<typeof horarioNoRelogio>>>();
  for (const registro of doTipo(visao, "evento")) {
    if (!pedidos.has(registro.entity_id)) continue;
    const definicao = definicaoDoRegistro(registro);
    const horario = definicao && horarioNoRelogio(definicao.schedule, fusoDaConta);
    if (horario) lidos.set(registro.entity_id, horario);
  }
  return lidos;
}

interface ContaDaCopia {
  id: string;
  label: string;
  status: "active";
  reason: null;
  updated_at: string | null;
  delayed_since: null;
}

interface Agora {
  agora: Instante;
  fuso: Fuso;
  /** Quando a cópia foi lida do serviço pela última vez: é o horário dos eventos do Google. */
  copiadoEm: string | null;
}

function preferenciasDaCopia(visao: Visao) {
  const registro = doTipo(visao, "preferencia_agenda_google")[0];
  const filtro = filtroGoogle.safeParse(lido(registro?.fields.filter));
  const categorias = categoriasGoogle.safeParse(lido(registro?.fields.categories));
  return {
    version: registro ? versaoNaTela(registro) : 1,
    filter: filtro.success ? filtro.data : { own_visible: true, hidden_connections: [] },
    categories: categorias.success ? categorias.data : {},
  };
}

async function lerAgenda({ visao }: LeituraLocalDaAgenda, { agora, fuso, copiadoEm }: Agora) {
  const { titulos, abertas } = await tarefasDaCopia(visao);
  const compromissos: Evento[] = [
    ...doTipo(visao, "evento").flatMap((registro) => {
      const definicao = definicaoDoRegistro(registro);
      return definicao ? [{ id: registro.entity_id, ...definicao }] : [];
    }),
    ...doTipo(visao, "reserva").flatMap((registro) => {
      const reserva = detalheDoRegistroDeReserva(registro, titulos);
      return reserva
        ? [
            {
              id: reserva.id,
              task_id: reserva.task_id,
              title: reserva.title,
              schedule: reserva.schedule,
              category: "work" as const,
              recurrence: null,
              exceptions: [],
            },
          ]
        : [];
    }),
  ];
  const eventos = compromissos.filter((evento) => !temFusoIncompativel(evento));
  const preferencias = preferenciasDaCopia(visao);
  const doGoogle = eventosGoogleDaCopia(visao);
  const ocultas = new Set<string>(preferencias.filter.hidden_connections);
  const contas = new Map<string, ContaDaCopia>(
    doGoogle.map(({ connection_id, connection_label }) => [
      connection_id,
      {
        id: connection_id,
        label: connection_label,
        status: "active",
        reason: null,
        updated_at: copiadoEm,
        delayed_since: null,
      },
    ]),
  );
  const lida: SemanaLida<ContaDaCopia> = {
    eventos,
    externos: doGoogle.filter(({ connection_id }) => !ocultas.has(connection_id)),
    preferencias,
    contasGoogle: [...contas.values()].sort((a, b) => a.id.localeCompare(b.id)),
    mostrarDetalhesGoogle: true,
    inicioRetencaoGoogle: inicioDaJanelaDeEventosGoogle(agora),
    hoje: diaCivilDe(agora, fuso),
    fusoDaConta: fuso,
    agora,
    mostrarTitulos: true,
  };
  return { lida, abertas, semFusoCompativel: eventos.length !== compromissos.length };
}

/** Se a cópia guarda a semana que começa neste dia. */
const semanaNaCopia = (inicio: DiaCivil, hoje: DiaCivil) =>
  inicio >= somarDias(hoje, -JANELA_DA_COPIA.antes) &&
  inicio <= somarDias(hoje, JANELA_DA_COPIA.depois);

/** A semana inteira precisa caber no que a cópia guarda: metade dela seria uma resposta errada. */
function exigirNaJanela(data: DiaCivil, hoje: DiaCivil) {
  if (!semanaNaCopia(inicioDaSemana(data), hoje)) throw new AgendaForaDaCopia();
}

/** Das semanas da grade, as que a cópia guarda. Nulo quando não guarda nenhuma. */
function semanasNaCopia(grade: ReturnType<typeof gradeDoMes>, hoje: DiaCivil) {
  let { starts_on, ends_before } = grade;
  while (starts_on < ends_before && !semanaNaCopia(starts_on, hoje))
    starts_on = somarDias(starts_on, 7);
  while (starts_on < ends_before && !semanaNaCopia(somarDias(ends_before, -7), hoje))
    ends_before = somarDias(ends_before, -7);
  return starts_on < ends_before ? { starts_on, ends_before } : undefined;
}

export async function semanaDaAgenda(
  leitura: LeituraLocalDaAgenda,
  pedido: { date?: string | undefined },
  contexto: Agora,
) {
  const { date } = semanaPedida.parse(pedido);
  const data = date ?? diaCivilDe(contexto.agora, contexto.fuso);
  exigirNaJanela(data, diaCivilDe(contexto.agora, contexto.fuso));
  const { lida, semFusoCompativel } = await lerAgenda(leitura, contexto);
  return montarSemana(lida, data, semFusoCompativel);
}

/**
 * O mês sobre a cópia: os dias que ela não guarda ficam sem cobertura. Com `exigirInteiro`, para
 * quem ainda alcança o serviço, a grade que não cabe inteira é recusada em vez de cortada.
 */
export async function mesDaAgenda(
  leitura: LeituraLocalDaAgenda,
  pedido: { date?: string | undefined },
  contexto: Agora,
  exigirInteiro = false,
) {
  const { date } = mesPedido.parse(pedido);
  const hoje = diaCivilDe(contexto.agora, contexto.fuso);
  const grade = gradeDoMes(date ?? hoje);
  const intervalo = semanasNaCopia(grade, hoje);
  const inteiro =
    intervalo?.starts_on === grade.starts_on && intervalo.ends_before === grade.ends_before;
  if (exigirInteiro && !inteiro) throw new AgendaForaDaCopia();
  const { lida, semFusoCompativel } = await lerAgenda(leitura, contexto);
  return montarMes(lida, { intervalo }, semFusoCompativel);
}

export async function agendaDoPainel(leitura: LeituraLocalDaAgenda, contexto: Agora) {
  return montarAgendaDoPainel((await lerAgenda(leitura, contexto)).lida);
}

export async function agendaDoSeuDia(leitura: LeituraLocalDaAgenda, contexto: Agora) {
  const { lida, abertas } = await lerAgenda(leitura, contexto);
  return montarAgendaDoSeuDia({
    ...lida,
    eventos: [...lida.eventos].filter(({ task_id }) => !task_id || abertas.has(task_id)),
  });
}

export async function detalheDoEvento({ visao }: LeituraLocalDaAgenda, { id }: { id: string }) {
  const registro = doTipo(visao, "evento").find(({ entity_id }) => entity_id === id);
  const definition = registro && definicaoDoRegistro(registro);
  if (!registro || !definition) return null;
  return {
    id: registro.entity_id,
    version: versaoNaTela(registro),
    definition,
    exceptions_version: versaoDasExcecoes(registro.fields.exceptions_version),
  };
}

export async function detalheDaReserva({ visao }: LeituraLocalDaAgenda, { id }: { id: string }) {
  const registro = doTipo(visao, "reserva").find(({ entity_id }) => entity_id === id);
  if (!registro) return null;
  const { titulos } = await tarefasDaCopia(visao);
  return detalheDoRegistroDeReserva(registro, titulos);
}

const NOMES: Readonly<Record<string, string>> = {
  criarEvento: "Novo evento",
  editarEvento: "Alteração do evento",
  editarOcorrencia: "Alteração de um dia do evento",
  excluirEvento: "Exclusão do evento",
  criarReserva: "Nova reserva",
  moverReserva: "Mudança de horário da reserva",
  excluirReserva: "Exclusão da reserva",
};

/** O serviço já respondeu, ou a operação espera há tempo demais: só a pessoa a tira do lugar. */
const PRESAS = new Set(["conflito", "corrigir", "atencao", "defeito"]);

/** As mudanças da Agenda que pararam na fila e esperam a pessoa. */
export function mudancasDaAgendaPresas(visao: Visao) {
  return visao.pendencias.flatMap((pendencia) => {
    const entrada = catalogoLocalDaAgenda[pendencia.command];
    if (!entrada || !PRESAS.has(pendencia.estado)) return [];
    const registro = visao.registros.find(({ entity_id }) => entity_id === pendencia.entityId);
    const titulo =
      typeof pendencia.changes.title?.next === "string"
        ? pendencia.changes.title.next
        : typeof registro?.fields.title === "string"
          ? registro.fields.title
          : null;
    const nome = NOMES[pendencia.command] ?? "Mudança na Agenda";
    return [
      {
        operacao: pendencia.operationId,
        id: pendencia.entityId,
        tipo: entrada.type,
        descricao: titulo ? `${nome}: ${titulo}` : nome,
        motivo:
          pendencia.estado === "conflito"
            ? (pendencia.recibo?.message ?? "Este compromisso mudou em outro lugar.")
            : (pendencia.recibo?.message ??
              pendencia.recusa?.message ??
              "O serviço não aceitou esta mudança."),
        // Reenviar um conflito só repetiria a recusa.
        podeTentar: pendencia.estado === "atencao",
      },
    ];
  });
}

export interface ComandoDaTela {
  command: string;
  entity_id: string;
  changes: Record<string, { seen?: unknown; next: unknown }>;
}

const emTexto = (valor: unknown) =>
  valor === null || typeof valor !== "object" ? valor : JSON.stringify(valor);

/**
 * O comando da tela como a fila o guarda, sobre o registro que a pessoa via. Nulo quando ele pede
 * o serviço.
 */
export function comandoParaAFila(comando: ComandoDaTela, visao: Visao) {
  const entrada = catalogoLocalDaAgenda[comando.command];
  if (!entrada) return null;
  const visto = visao.registros.find(
    ({ type, entity_id }) => type === entrada.type && entity_id === comando.entity_id,
  );
  if (entrada.acao !== "criar" && !visto) return null;
  const mudancas = comando.changes;
  const changes: Record<string, string | number | boolean | null> = {};
  if (comando.command === "excluirEvento" || comando.command === "excluirReserva") {
    changes.excluido = true;
  } else {
    for (const [campo, { next }] of Object.entries(mudancas)) {
      changes[campo] = emTexto(next) as string | number | boolean | null;
    }
  }

  const excecoes = Object.keys(visto?.fields ?? {}).filter(
    (campo) => EXCECAO.test(campo) && visto?.fields[campo] !== null,
  );
  const porEnviar = visao.pendencias.filter(
    ({ entityId }) => entityId === comando.entity_id,
  ).length;
  const vista = versaoDasExcecoes(visto?.fields.exceptions_version);
  /** Cada comando aplicado sobe a versão em um, e a das exceções passa a ser a do registro. */
  const prevista = (visto?.version ?? 0) + porEnviar + 1;

  if (comando.command === "editarOcorrencia") {
    const chave = Object.keys(mudancas).find((campo) => EXCECAO.test(campo));
    const proxima = chave ? (mudancas[chave]?.next as { replacement?: unknown } | null) : null;
    // Desfazer uma ocorrência tira a exceção, e isso pede o serviço.
    if (!chave || !proxima) return null;
    // O horário da série é condição do comando e não muda: anda junto, dentro da exceção.
    changes[chave] = JSON.stringify({
      replacement: proxima.replacement,
      quando: mudancas.quando?.next,
    });
    delete changes.quando;
    changes.exceptions_version = `${vista}:${prevista}`;
  }
  if (comando.command === "editarEvento" && "exceptions_version" in mudancas) {
    changes.exceptions_version = `${vista}:${excecoes.length ? prevista : vista}`;
    // A série refeita perde as exceções, na tela também.
    for (const campo of excecoes) changes[campo] = null;
  }
  return {
    command: comando.command,
    entityId: comando.entity_id,
    changes,
    ...(visto && { visto }),
  };
}

/** O comando da fila como o serviço o recebe. O que não é da Agenda passa sem mudança. */
export function comandoParaOServico<C extends Comando>(comando: C) {
  if (!Object.hasOwn(catalogoLocalDaAgenda, comando.command)) return comando;
  const changes: Record<string, { seen?: unknown; next: unknown }> = {};
  for (const [campo, { seen, next }] of Object.entries(comando.changes)) {
    if (campo === "exceptions_version") {
      if (comando.command === "editarEvento") {
        changes[campo] = { seen: Number(String(next).split(":")[0]), next: null };
      }
    } else if (EXCECAO.test(campo)) {
      // Na edição da série, a exceção só some da tela: quem a apaga é a versão das exceções.
      if (comando.command !== "editarOcorrencia") continue;
      const nova = lido(next) as { replacement: unknown; quando: unknown };
      const anterior = lido(seen) as { replacement: unknown } | undefined;
      changes[campo] = {
        seen: anterior ? { replacement: anterior.replacement } : null,
        next: { replacement: nova.replacement },
      };
      changes.quando = { seen: nova.quando, next: nova.quando };
    } else if (campo === "ocorrencia_vista") {
      changes[campo] = { seen: null, next: lido(next) };
    } else if (campo === "quando") {
      changes[campo] = {
        ...(seen !== undefined && { seen: lido(seen) }),
        next: lido(next),
      };
    } else {
      changes[campo] = { ...(seen !== undefined && { seen }), next };
    }
  }
  return { ...comando, changes: changes as Alteracoes };
}

/** O valor atual que o serviço devolve num conflito volta a ser texto, como a fila o guarda. */
export function reciboParaAFila(comando: Comando, recibo: Recibo): Recibo {
  if (!Object.hasOwn(catalogoLocalDaAgenda, comando.command)) return recibo;
  return {
    ...recibo,
    conflicts: recibo.conflicts.map((conflito) =>
      conflito.current !== null && typeof conflito.current === "object"
        ? { ...conflito, current: JSON.stringify(conflito.current) }
        : conflito,
    ),
  };
}
