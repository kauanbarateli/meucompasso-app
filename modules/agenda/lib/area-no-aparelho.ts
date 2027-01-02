/**
 * A Agenda própria gravada no aparelho, sem serviço: as consultas e os comandos com os nomes e os
 * formatos do serviço. As regras são as dele (`dominio.ts`, `gravado.ts` e `montagem.ts`). Google,
 * convidados e transcrição não existem aqui.
 */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, type Fuso, type Instante, somarDias } from "@app/base/tempo";
import type {
  AreaLocal,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import { areaDeTarefas, SITUACOES_ABERTAS, type Situacao } from "@app/tarefas/local";
import {
  eventoAlterado,
  eventoPedido,
  eventoRestaurado,
  exclusaoDeEvento,
  mesPedido,
  novaReserva,
  novoEvento,
  ocorrenciaAlterada,
  painelPedido,
  reservaMovida,
  semanaPedida,
  TIPO_VINCULAVEL,
} from "../contrato.ts";
import {
  conflitoDoHorario,
  type Evento,
  type HorarioComHora,
  horarioDaOcorrencia,
  horarioNoRelogio,
  IDENTIFICADOR_OCUPADO,
  inicioDaSemana,
  type Ocorrencia,
  projetarIntervalo,
  type Quando,
  type ReservaDeTempo,
  recusaDaSerie,
  TAREFA_AUSENTE,
} from "../dominio.ts";
import {
  camposDaSessaoDeEstudo,
  camposDoEvento,
  type DefinicaoGravada,
  definicaoEditada,
  definicaoNormalizada,
  definicaoNova,
  periodoDoCompromisso,
  recusaDaOcorrencia,
  type SessaoNaAgenda,
} from "./gravado.ts";
import {
  compromissosQueAparecem,
  gradeDoMes,
  janelaDaLeitura,
  montarAgendaDoPainel,
  montarAgendaDoSeuDia,
  montarMes,
  montarReservasDaTarefa,
  montarSemana,
  periodosDosCompromissos,
  reservaComoEvento,
  type SemanaLida,
} from "./montagem.ts";

const EVENTO = "evento";
const RESERVA = "reserva";
const ESVAZIADOS_POR_LOTE = 2000;

interface Guarda {
  deleted_at: Instante | null;
  created_at: Instante;
  changed_at: Instante;
  changed_channel: string;
}

type EventoGuardado = DefinicaoGravada & Guarda;
type ReservaGuardada = ReservaDeTempo & Guarda;

const eventoDe = (registro: RegistroLocal) => registro.fields as unknown as EventoGuardado;
const reservaDe = (registro: RegistroLocal) => registro.fields as unknown as ReservaGuardada;
const guardaDe = (registro: RegistroLocal) => registro.fields as unknown as Guarda;

function definicaoDe(registro: RegistroLocal): DefinicaoGravada {
  const { deleted_at, created_at, changed_at, changed_channel, ...definicao } = eventoDe(registro);
  return definicao;
}

function ativo(leitura: LeituraDaArea, tipo: string, id: string) {
  const registro = leitura.registro(tipo, id);
  return registro && guardaDe(registro).deleted_at === null ? registro : undefined;
}

const ativos = (leitura: LeituraDaArea, tipo: string) =>
  leitura.registros(tipo).filter((registro) => guardaDe(registro).deleted_at === null);

const tarefa = areaDeTarefas.comandos.editarTarefa?.entidade as EntidadeLocal;

/** A tarefa que ainda aparece; a excluída esconde a reserva até voltar. */
const tarefaVisivel = (leitura: LeituraDaArea, id: string, momento: Momento) =>
  tarefa.ler(leitura, id, momento)?.campos as { title: string; status: Situacao } | undefined;

function detalheDoEvento(leitura: LeituraDaArea, id: string) {
  const registro = ativo(leitura, EVENTO, id);
  if (!registro) return null;
  const definicao = definicaoDe(registro);
  return {
    id,
    version: registro.version,
    definition: definicaoNormalizada(definicao),
    exceptions_version: definicao.exceptions_version ?? 0,
  };
}

function detalheDaReserva(leitura: LeituraDaArea, id: string, momento: Momento) {
  const registro = ativo(leitura, RESERVA, id);
  if (!registro) return null;
  const { task_id, schedule } = reservaDe(registro);
  const title = tarefaVisivel(leitura, task_id, momento)?.title;
  if (title === undefined) return null;
  return { id, version: registro.version, task_id, schedule, title };
}

function registrar(
  escrita: Parameters<EntidadeLocal["inserir"]>[0],
  registro: RegistroLocal,
  {
    versao,
    agora,
    canal,
  }: Pick<Parameters<EntidadeLocal["inserir"]>[2], "versao" | "agora" | "canal">,
  mudanca: object,
) {
  escrita.gravar({
    ...registro,
    version: versao,
    fields: { ...registro.fields, ...mudanca, changed_at: agora, changed_channel: canal },
  });
}

function inserir(tipo: string, dados: (campos: Record<string, unknown>) => object) {
  return (...[escrita, id, alteracao]: Parameters<EntidadeLocal["inserir"]>) =>
    registrar(escrita, { type: tipo, entity_id: id, version: 0, fields: {} }, alteracao, {
      ...dados(alteracao.campos),
      deleted_at: null,
      created_at: alteracao.agora,
    });
}

const excluindo = (campos: Record<string, unknown>) =>
  campos.delete_version === null || campos.excluido === true;

function exigido(escrita: LeituraDaArea, tipo: string, id: string) {
  const registro = escrita.registro(tipo, id);
  if (!registro) throw new Error("Compromisso ausente durante a alteração.");
  return registro;
}

function semRemocao(): never {
  throw new Error("A exclusão da Agenda exige a versão vista.");
}

const evento: EntidadeLocal = {
  tipo: EVENTO,
  ler(leitura, id) {
    const registro = ativo(leitura, EVENTO, id);
    if (!registro) return null;
    const { changed_at, changed_channel } = eventoDe(registro);
    return {
      versao: registro.version,
      campos: camposDoEvento(definicaoDe(registro), registro.version),
      alteradoEm: changed_at,
      canal: changed_channel,
    };
  },
  inserir: inserir(EVENTO, (campos) => ({ ...definicaoNova(campos), exceptions_version: 0 })),
  atualizar(escrita, id, alteracao) {
    const registro = exigido(escrita, EVENTO, id);
    const { campos, versao, agora } = alteracao;
    if (excluindo(campos)) {
      registrar(escrita, registro, alteracao, { deleted_at: agora });
      return;
    }
    const definicao = definicaoDe(registro);
    const atual = {
      definition: definicaoNormalizada(definicao),
      exceptions_version: definicao.exceptions_version ?? 0,
    };
    registrar(escrita, registro, alteracao, definicaoEditada(atual, campos, versao));
  },
  remover: semRemocao,
};

const reserva: EntidadeLocal = {
  tipo: RESERVA,
  ler(leitura, id) {
    const registro = ativo(leitura, RESERVA, id);
    if (!registro) return null;
    const { schedule, changed_at, changed_channel } = reservaDe(registro);
    return {
      versao: registro.version,
      campos: { quando: schedule, delete_version: registro.version, excluido: false },
      alteradoEm: changed_at,
      canal: changed_channel,
    };
  },
  inserir: inserir(RESERVA, (campos) => ({
    task_id: campos.task_id as Id,
    schedule: campos.quando as HorarioComHora,
  })),
  atualizar(escrita, id, alteracao) {
    const { campos, agora } = alteracao;
    registrar(
      escrita,
      exigido(escrita, RESERVA, id),
      alteracao,
      excluindo(campos) ? { deleted_at: agora } : { schedule: campos.quando as HorarioComHora },
    );
  },
  remover: semRemocao,
};

/** Sem prazo: o excluído volta enquanto não for esvaziado a pedido. */
function excluido(entidade: EntidadeLocal): EntidadeLocal {
  return {
    ...entidade,
    ler(leitura, id) {
      const registro = leitura.registro(entidade.tipo, id);
      if (!registro || guardaDe(registro).deleted_at === null) return null;
      const { changed_at, changed_channel } = guardaDe(registro);
      return {
        versao: registro.version,
        campos: { deleted_version: registro.version },
        alteradoEm: changed_at,
        canal: changed_channel,
      };
    },
    atualizar(escrita, id, alteracao) {
      registrar(escrita, exigido(escrita, entidade.tipo, id), alteracao, { deleted_at: null });
    },
  };
}

/** Evento e reserva dividem o identificador, como na tabela do serviço. */
const impedirIdentificadorOcupado = (leitura: LeituraDaArea, id: string) =>
  leitura.registro(EVENTO, id) || leitura.registro(RESERVA, id) ? IDENTIFICADOR_OCUPADO : null;

const regraDaSerie = ({ quando }: Record<string, unknown>) =>
  recusaDaSerie(quando as Quando | undefined);

function conflitoDoHorarioVisto(
  leitura: LeituraDaArea,
  id: string,
  campos: Record<string, unknown>,
) {
  const visto = campos.ocorrencia_vista as
    | Pick<Ocorrencia, "original_date" | "schedule">
    | undefined;
  if (!visto) return null;
  const atual = detalheDoEvento(leitura, id);
  return conflitoDoHorario(
    atual && horarioDaOcorrencia(atual.definition, visto.original_date),
    visto.schedule,
  );
}

const excluirEvento: ComandoLocal = {
  operacao: "editar",
  entidade: evento,
  campos: exclusaoDeEvento,
  exigeVersaoVista: (campos) => campos.excluido === true,
};

const restaurarEvento: ComandoLocal = {
  operacao: "editar",
  entidade: excluido(evento),
  campos: eventoRestaurado,
};

/** Os excluídos que a pessoa vê, e por isso os que "Esvaziar" promete apagar. */
function excluidos(leitura: LeituraDaArea, momento: Momento) {
  return [EVENTO, RESERVA].flatMap((tipo) =>
    leitura.registros(tipo).flatMap((registro) => {
      const { deleted_at } = guardaDe(registro);
      if (deleted_at === null) return [];
      const nome =
        tipo === EVENTO
          ? eventoDe(registro).title
          : tarefaVisivel(leitura, reservaDe(registro).task_id, momento)?.title;
      return [{ tipo, registro, deleted_at, nome }];
    }),
  );
}

const esvaziarEventosExcluidos: ComandoLocal = {
  operacao: "esvaziar",
  entidade: evento,
  esvaziar(escrita, momento) {
    // Uma reserva pode ter ficado ativa e invisível ao esvaziar Tarefas. Só a ausência
    // do registro permite recolhê-la. Uma tarefa nas Excluídas ainda pode voltar.
    const orphan = (row: RegistroLocal) => !escrita.registro(tarefa.tipo, reservaDe(row).task_id);
    const apagaveis = [
      ...excluidos(escrita, momento).filter(
        ({ registro, deleted_at, nome }) =>
          deleted_at <= momento.agora && (nome !== undefined || orphan(registro)),
      ),
      ...ativos(escrita, RESERVA)
        .filter(orphan)
        .map((registro) => ({ tipo: RESERVA, registro })),
    ];
    for (const { tipo, registro } of apagaveis.slice(0, ESVAZIADOS_POR_LOTE)) {
      escrita.apagar(tipo, registro.entity_id);
    }
    return apagaveis.length > ESVAZIADOS_POR_LOTE;
  },
};

interface Janela {
  desde: DiaCivil;
  ate: DiaCivil;
}

/** O que cai em alguma das janelas: projetar dez mil compromissos a cada leitura custaria caro. */
function compromissosNasJanelas(
  leitura: LeituraDaArea,
  janelas: readonly Janela[],
  momento: Momento,
) {
  const alcanca = (definicao: Parameters<typeof periodoDoCompromisso>[0]) => {
    const { first_on, last_on } = periodoDoCompromisso(definicao);
    return janelas.some(
      ({ desde, ate }) => first_on <= ate && (last_on === null || last_on >= desde),
    );
  };
  const eventos = ativos(leitura, EVENTO).flatMap((registro): Evento[] => {
    const definicao = definicaoDe(registro);
    return alcanca(definicao)
      ? [{ id: registro.entity_id, ...definicaoNormalizada(definicao) }]
      : [];
  });
  const abertas = new Set<Id>();
  const reservas = ativos(leitura, RESERVA).flatMap((registro): Evento[] => {
    const { task_id, schedule } = reservaDe(registro);
    if (!alcanca({ task_id, schedule })) return [];
    const dona = tarefaVisivel(leitura, task_id, momento);
    if (!dona) return [];
    if (SITUACOES_ABERTAS.includes(dona.status)) abertas.add(task_id);
    return [reservaComoEvento(registro.entity_id, { task_id, schedule }, dona.title, true)];
  });
  return { compromissos: [...eventos, ...reservas], abertas };
}

function semanaLida(eventos: readonly Evento[], momento: Momento): SemanaLida<never> {
  return {
    eventos,
    externos: [],
    preferencias: {
      version: 1,
      filter: { own_visible: true, hidden_connections: [] },
      categories: {},
    },
    contasGoogle: [],
    mostrarDetalhesGoogle: false,
    inicioRetencaoGoogle: momento.agora,
    hoje: diaCivilDe(momento.agora, momento.fuso),
    fusoDaConta: momento.fuso,
    agora: momento.agora,
    mostrarTitulos: true,
  };
}

function lerSemana(
  leitura: LeituraDaArea,
  comeco: DiaCivil,
  momento: Momento,
  soDeTarefasAbertas = false,
) {
  const janela = janelaDaLeitura(comeco, somarDias(comeco, 7));
  const { compromissos, abertas } = compromissosNasJanelas(leitura, [janela], momento);
  const eventos = compromissosQueAparecem(compromissos, soDeTarefasAbertas ? abertas : null);
  return {
    lida: semanaLida(eventos, momento),
    semFuso: eventos.length !== compromissos.length,
  };
}

const semanaDaAgenda: ConsultaLocal<
  { date?: DiaCivil | undefined },
  ReturnType<typeof lerSemana> & { data: DiaCivil }
> = {
  entrada: semanaPedida,
  carregar(leitura, { date }, momento) {
    const data = date ?? diaCivilDe(momento.agora, momento.fuso);
    return { ...lerSemana(leitura, inicioDaSemana(data), momento), data };
  },
  montar: ({ lida, data, semFuso }) => ({
    ...montarSemana(lida, data, semFuso),
    google_write_available: false,
  }),
};

const mesDaAgenda: ConsultaLocal<
  { date?: DiaCivil | undefined },
  { lida: SemanaLida<never>; grade: ReturnType<typeof gradeDoMes>; semFuso: boolean }
> = {
  entrada: mesPedido,
  carregar(leitura, { date }, momento) {
    const hoje = diaCivilDe(momento.agora, momento.fuso);
    const grade = gradeDoMes(date ?? hoje);
    const { compromissos } = compromissosNasJanelas(
      leitura,
      [
        janelaDaLeitura(grade.starts_on, grade.ends_before),
        janelaDaLeitura(hoje, somarDias(hoje, 1)),
      ],
      momento,
    );
    const eventos = compromissosQueAparecem(compromissos, null);
    return {
      lida: semanaLida(eventos, momento),
      grade,
      semFuso: eventos.length !== compromissos.length,
    };
  },
  montar: ({ lida, grade, semFuso }) => montarMes(lida, { intervalo: grade }, semFuso),
};

const agendaDoPainel: ConsultaLocal<object, SemanaLida<never>> = {
  entrada: painelPedido,
  carregar: (leitura, _entrada, momento) =>
    lerSemana(leitura, diaCivilDe(momento.agora, momento.fuso), momento).lida,
  montar: montarAgendaDoPainel,
};

const agendaDoSeuDia: ConsultaLocal<object, SemanaLida<never>> = {
  entrada: painelPedido,
  carregar: (leitura, _entrada, momento) =>
    lerSemana(leitura, diaCivilDe(momento.agora, momento.fuso), momento, true).lida,
  montar: montarAgendaDoSeuDia,
};

const reservasDaTarefa: ConsultaLocal<
  { id: string },
  ReturnType<typeof montarReservasDaTarefa> | null
> = {
  entrada: eventoPedido,
  carregar(leitura, { id }, momento) {
    if (!tarefaVisivel(leitura, id, momento)) return null;
    const ordem = (registro: RegistroLocal) =>
      `${reservaDe(registro).created_at} ${registro.entity_id}`;
    const reservas = ativos(leitura, RESERVA)
      .filter((registro) => reservaDe(registro).task_id === id)
      .sort((a, b) => ordem(b).localeCompare(ordem(a)))
      .map((registro) => {
        const { task_id, schedule } = reservaDe(registro);
        return { id: registro.entity_id, definition: { task_id, schedule } };
      });
    return montarReservasDaTarefa(reservas, momento.fuso);
  },
  montar: (reservas) => reservas,
};

const eventosExcluidos: ConsultaLocal<object, ReturnType<typeof excluidos>> = {
  entrada: painelPedido,
  carregar: (leitura, _entrada, momento) => excluidos(leitura, momento),
  montar: (itens) => ({
    eventos: itens
      .filter((item) => item.nome !== undefined)
      .sort(
        (a, b) =>
          b.deleted_at.localeCompare(a.deleted_at) ||
          b.registro.entity_id.localeCompare(a.registro.entity_id),
      )
      .map(({ tipo, registro, nome }) => ({
        id: registro.entity_id,
        nome,
        tipo,
        version: registro.version,
      })),
  }),
};

/*
 * O que os planos de estudo leem e gravam na agenda do aparelho: o par de `para-estudos.ts`. A
 * sessão é um compromisso próprio, e não há Google.
 */

export function horariosOcupadosNoAparelho(
  leitura: LeituraDaArea,
  de: DiaCivil,
  ate: DiaCivil,
  momento: Momento,
  semEventos: ReadonlySet<string> = new Set(),
) {
  const janela = { desde: somarDias(de, -5), ate: somarDias(ate, 4) };
  const { compromissos, abertas } = compromissosNasJanelas(leitura, [janela], momento);
  const vivos = compromissosQueAparecem(compromissos, abertas).filter(
    ({ id }) => !semEventos.has(id),
  );
  return periodosDosCompromissos(vivos, momento.fuso, de, ate);
}

export function criarSessoesDeEstudoNoAparelho(
  escrita: Parameters<EntidadeLocal["inserir"]>[0],
  sessoes: readonly SessaoNaAgenda[],
  alteracao: Momento & { canal: Parameters<EntidadeLocal["inserir"]>[2]["canal"] },
) {
  for (const sessao of sessoes) {
    evento.inserir(escrita, sessao.id, {
      ...alteracao,
      versao: 1,
      campos: camposDaSessaoDeEstudo(sessao, alteracao.fuso),
    });
  }
}

export function retirarSessoesDeEstudoNoAparelho(
  escrita: Parameters<EntidadeLocal["inserir"]>[0],
  ids: readonly Id[],
  { agora, canal }: Pick<Parameters<EntidadeLocal["inserir"]>[2], "agora" | "canal">,
) {
  for (const id of ids) {
    const registro = ativo(escrita, EVENTO, id);
    if (!registro) continue;
    const alteracao = { versao: registro.version + 1, agora, canal };
    registrar(escrita, registro, alteracao, { deleted_at: agora });
  }
}

/** Onde cada sessão está agora; a excluída e a que virou dia inteiro não voltam. */
export function sessoesNaAgendaNoAparelho(
  leitura: LeituraDaArea,
  ids: readonly Id[],
  fusoDaConta: Fuso,
) {
  const lidas = new Map<Id, NonNullable<ReturnType<typeof horarioNoRelogio>>>();
  for (const id of ids) {
    const registro = ativo(leitura, EVENTO, id);
    const lido = registro && horarioNoRelogio(definicaoDe(registro).schedule, fusoDaConta);
    if (lido) lidas.set(id, lido);
  }
  return lidas;
}

/** Se algum destes identificadores já é de um compromisso, excluído ou não. */
export const haSessaoGravadaNoAparelho = (leitura: LeituraDaArea, ids: readonly Id[]) =>
  ids.some((id) => impedirIdentificadorOcupado(leitura, id) !== null);

export function montarAreaDeAgenda(): AreaLocal {
  return {
    consultas: {
      semanaDaAgenda,
      mesDaAgenda,
      agendaDoPainel,
      agendaDoSeuDia,
      reservasDaTarefa,
      eventosExcluidos,
      detalheDoEvento: {
        entrada: eventoPedido,
        carregar: (leitura, { id }: { id: string }) => detalheDoEvento(leitura, id),
        montar: (linha) => linha,
      },
      detalheDaReserva: {
        entrada: eventoPedido,
        carregar: (leitura, { id }: { id: string }, momento) =>
          detalheDaReserva(leitura, id, momento),
        montar: (linha) => linha,
      },
    },
    comandos: {
      criarEvento: {
        operacao: "criar",
        entidade: evento,
        campos: novoEvento,
        regra: regraDaSerie,
        impedimento: impedirIdentificadorOcupado,
      },
      editarEvento: {
        operacao: "editar",
        entidade: evento,
        campos: eventoAlterado,
        regra: regraDaSerie,
        impedimento: conflitoDoHorarioVisto,
      },
      editarOcorrencia: {
        operacao: "editar",
        entidade: evento,
        campos: ocorrenciaAlterada,
        impedimento: (leitura, id, campos) =>
          conflitoDoHorarioVisto(leitura, id, campos) ??
          recusaDaOcorrencia(detalheDoEvento(leitura, id)?.definition, campos),
      },
      excluirEvento,
      restaurarEvento,
      criarReserva: {
        operacao: "criar",
        entidade: reserva,
        campos: novaReserva,
        impedimento: (leitura, id, campos, momento) =>
          impedirIdentificadorOcupado(leitura, id) ??
          (tarefaVisivel(leitura, campos.task_id as string, momento) ? null : TAREFA_AUSENTE),
      },
      moverReserva: {
        operacao: "editar",
        entidade: reserva,
        campos: reservaMovida,
        impedimento(leitura, id, campos, momento) {
          const visto = campos.ocorrencia_vista as Pick<Ocorrencia, "schedule"> | undefined;
          if (visto) {
            const registro = ativo(leitura, RESERVA, id);
            const atual = registro && reservaDe(registro).schedule;
            const conflito = conflitoDoHorario(atual, visto.schedule);
            if (conflito) return conflito;
          }
          return detalheDaReserva(leitura, id, momento) ? null : TAREFA_AUSENTE;
        },
      },
      excluirReserva: { ...excluirEvento, entidade: reserva },
      restaurarReserva: { ...restaurarEvento, entidade: excluido(reserva) },
      esvaziarEventosExcluidos,
    },
  };
}

/** Se ainda há tempo reservado para a tarefa: quem quer desfazer a tarefa pergunta antes. */
export const tarefaTemReservaNoAparelho = (leitura: LeituraDaArea, tarefaId: string) =>
  ativos(leitura, RESERVA).some((registro) => reservaDe(registro).task_id === tarefaId);

/** Como o serviço descreve o compromisso ligado a um projeto (`vinculavel.ts`). */
function vinculoDoCompromisso(registro: RegistroLocal) {
  const { title, schedule, recurrence } = eventoDe(registro);
  return {
    titulo: title,
    situacao: recurrence ? "Repete" : schedule.date.split("-").reverse().join("/"),
    destino: `/agenda?semana=${schedule.date}`,
  };
}

/**
 * O compromisso próprio como registro que se liga a um projeto, no aparelho. Reserva de tempo não
 * entra: ela é da tarefa, e a tarefa tem a própria ligação.
 */
export const compromissoVinculavelNoApp = {
  ...TIPO_VINCULAVEL,
  modulo: "agenda",
  ler(leitura: LeituraDaArea, alvos: readonly string[]) {
    return new Map(
      alvos.flatMap((id) => {
        const registro = ativo(leitura, EVENTO, id);
        return registro ? [[id, vinculoDoCompromisso(registro)] as const] : [];
      }),
    );
  },
  listar(leitura: LeituraDaArea, limite: number) {
    const alterado = (registro: RegistroLocal) => guardaDe(registro).changed_at;
    return ativos(leitura, EVENTO)
      .toSorted(
        (a, b) => alterado(b).localeCompare(alterado(a)) || a.entity_id.localeCompare(b.entity_id),
      )
      .slice(0, limite)
      .map((registro) => {
        const { titulo, situacao } = vinculoDoCompromisso(registro);
        return { id: registro.entity_id, titulo, situacao };
      });
  },
};

/** Os compromissos que a busca do app olha. A reserva de tempo não entra: quem se acha é a tarefa. */
export const compromissosParaBusca = (leitura: LeituraDaArea) =>
  ativos(leitura, EVENTO).map((registro) => {
    const { title, location, description, schedule, changed_at } = eventoDe(registro);
    return {
      id: registro.entity_id,
      titulo: title,
      texto: [location, description].filter(Boolean).join(" "),
      origem: null,
      mudadoEm: changed_at,
      semana: schedule.date,
    };
  });

/**
 * Os eventos próprios e as reservas com hora que começam depois de `desde` e até `ate`, para os
 * avisos de compromisso. A mesma conta de `para-avisos.ts`, sobre a cópia: dia inteiro e reserva de
 * tarefa parada não entram.
 */
export function compromissosParaAvisosNoAparelho(
  leitura: LeituraDaArea,
  desde: Instante,
  ate: Instante,
  momento: Momento,
) {
  const primeiro = somarDias(diaCivilDe(desde, momento.fuso), -1);
  const ultimo = somarDias(diaCivilDe(ate, momento.fuso), 1);
  const { compromissos, abertas } = compromissosNasJanelas(
    leitura,
    [{ desde: somarDias(primeiro, -4), ate: somarDias(ultimo, 4) }],
    momento,
  );
  const vivos = compromissosQueAparecem(compromissos, abertas);
  const achados = new Map<
    string,
    { evento: string; original: DiaCivil; inicio: Instante; titulo: string }
  >();
  for (let dia = primeiro; dia <= ultimo; dia = somarDias(dia, 7)) {
    const { occurrences } = projetarIntervalo(
      vivos,
      dia,
      momento.fuso,
      undefined,
      Number.POSITIVE_INFINITY,
    );
    for (const oc of occurrences) {
      if (oc.schedule.time === null || oc.starts_at <= desde || oc.starts_at > ate) continue;
      achados.set(JSON.stringify([oc.event_id, oc.original_date]), {
        evento: oc.event_id,
        original: oc.original_date,
        inicio: oc.starts_at,
        titulo: oc.title,
      });
    }
  }
  return [...achados.values()];
}

/** Se o identificador é de um evento ou de uma reserva deste aparelho, que ainda não saiu. */
export const compromissoProprioNoAparelho = (leitura: LeituraDaArea, id: string) =>
  !!(ativo(leitura, EVENTO, id) ?? ativo(leitura, RESERVA, id));
