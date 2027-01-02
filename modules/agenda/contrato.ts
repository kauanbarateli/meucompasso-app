/** Formatos validados da série, das exceções e das consultas. */
import type { Id } from "@app/base/identificadores";
import { diaCivil, fuso, instante, instanteDaParede, somarDias } from "@app/base/tempo";
import { z } from "zod";
import {
  categorias,
  DURACAO_MAXIMA_MINUTOS,
  inicioDaSemana,
  ordenarDiasDaSemana,
} from "./dominio.ts";

function reconhecido<T>(ler: (texto: string) => T) {
  return z.string().transform((texto, contexto) => {
    try {
      return ler(texto);
    } catch {
      contexto.addIssue({ code: "custom", message: "Valor inválido." });
      return z.NEVER;
    }
  });
}

const dia = reconhecido(diaCivil);
const zona = reconhecido((nome) => {
  if (/^[+-]/.test(nome)) throw new RangeError("Fuso deve usar nome IANA.");
  return fuso(nome);
});
const hora = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const minutos = z.number().int().min(1).max(DURACAO_MAXIMA_MINUTOS);
const horarioComHora = z
  .strictObject({
    date: dia,
    time_zone: zona,
    time: hora,
    duration_minutes: minutos,
  })
  .refine(({ date, time_zone, time, duration_minutes }) => {
    try {
      somarDias(date, 1);
      const inicio = instanteDaParede(`${date}T${time}`, time_zone);
      return (
        inicio !== null &&
        new Date(Date.parse(inicio) + duration_minutes * 60_000).getUTCFullYear() <= 9999
      );
    } catch {
      return false;
    }
  });

const diaInteiro = z
  .strictObject({
    date: dia,
    time_zone: zona,
    time: z.null(),
    duration_minutes: z.null(),
  })
  .refine(({ date, time_zone }) => {
    try {
      return instanteDaParede(somarDias(date, 1), time_zone) !== null;
    } catch {
      return false;
    }
  });

const horario = z.union([diaInteiro, horarioComHora]);

const ocorrenciaVista = z.strictObject({ original_date: dia, schedule: horario });

const titulo = z.string().refine((texto) => {
  const caracteres = [...texto];
  // O título é de uma linha e o JSON do Postgres exige Unicode bem formado.
  return (
    texto.isWellFormed() &&
    texto.trim().length > 0 &&
    caracteres.length <= 200 &&
    caracteres.every((c) => c.charCodeAt(0) >= 32)
  );
});
const textoOpcional = (limite: number) =>
  z
    .string()
    .refine(
      (texto) => texto.isWellFormed() && !texto.includes("\u0000") && [...texto].length <= limite,
    );
const dadosDoCompromisso = {
  title: titulo,
  location: textoOpcional(200),
  description: textoOpcional(10_000),
  category: z.enum(categorias),
};
const compromisso = z.strictObject({
  ...dadosDoCompromisso,
  location: dadosDoCompromisso.location.optional(),
  description: dadosDoCompromisso.description.optional(),
  schedule: horario,
});
const selecionados = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .refine((dias) => new Set(dias).size === dias.length)
  .transform(ordenarDiasDaSemana);
const repeticao = z.discriminatedUnion("frequency", [
  z.strictObject({ frequency: z.literal("daily"), until: dia.nullable() }),
  z.strictObject({ frequency: z.literal("weekly"), weekdays: selecionados, until: dia.nullable() }),
  z.strictObject({ frequency: z.literal("monthly"), until: dia.nullable() }),
]);

export const quandoDoComando = z.strictObject({
  schedule: horario,
  recurrence: repeticao.nullable(),
});

/** O nome cabe no caminho comum e identifica o dia original, inclusive depois de mover. */
export function diaDaChaveDaExcecao(chave: string) {
  if (!/^exception_\d{4}_\d{2}_\d{2}$/.test(chave)) return null;
  try {
    return diaCivil(chave.slice("exception_".length).replaceAll("_", "-"));
  } catch {
    return null;
  }
}

export const novoEvento = z.strictObject({
  ...dadosDoCompromisso,
  location: dadosDoCompromisso.location.default(""),
  description: dadosDoCompromisso.description.default(""),
  quando: quandoDoComando,
});
export const eventoAlterado = z
  .strictObject(dadosDoCompromisso)
  .partial()
  .extend({
    quando: quandoDoComando.optional(),
    exceptions_version: z.null().optional(),
    ocorrencia_vista: ocorrenciaVista.optional(),
  })
  .refine(({ quando, exceptions_version }) => quando === undefined || exceptions_version === null)
  .refine(
    ({ ocorrencia_vista, ...mudancas }) => !ocorrencia_vista || Object.keys(mudancas).length > 0,
  );

/** Nulo retira a exceção. Um objeto com replacement nulo cancela a ocorrência. */
const substituicao = z.strictObject({ replacement: compromisso.nullable() }).nullable();
export const ocorrenciaAlterada = z
  .object({ quando: quandoDoComando, ocorrencia_vista: ocorrenciaVista.optional() })
  .catchall(substituicao)
  .refine((campos) => {
    const chaves = Object.keys(campos).filter(
      (chave) => chave !== "quando" && chave !== "ocorrencia_vista",
    );
    return chaves.length === 1 && diaDaChaveDaExcecao(chaves[0] ?? "") !== null;
  });

/**
 * A tela manda a versão vista em `delete_version`. O Mac sem rede não a sabe quando há mudança sua
 * na frente: manda `excluido`, e quem confere a versão é o caminho comum.
 */
export const exclusaoDeEvento = z.union([
  z.strictObject({ delete_version: z.null() }),
  z.strictObject({ excluido: z.literal(true) }),
]);
export const eventoRestaurado = z.strictObject({ deleted_version: z.null() });
export const eventoPedido = z.strictObject({ id: z.uuid().toLowerCase() });
export const semanaPedida = z.strictObject({
  date: dia
    .refine((data) => {
      try {
        somarDias(inicioDaSemana(data), 7);
        return true;
      } catch {
        return false;
      }
    })
    .optional(),
});

/** Qualquer dia do mês que a tela mostra. O último ano fica fora para a grade caber no calendário. */
export const mesPedido = z.strictObject({
  date: dia.refine((data) => data < "9999-01-01").optional(),
});

export const novaReserva = z.strictObject({
  task_id: z.uuid().toLowerCase(),
  quando: horarioComHora,
});
export const reservaMovida = z.strictObject({
  quando: horarioComHora,
  ocorrencia_vista: ocorrenciaVista.optional(),
});

export const filtroGoogle = z.object({
  own_visible: z.boolean(),
  hidden_connections: z
    .array(z.uuid())
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length),
});
export const categoriasGoogle = z
  .record(z.string().min(1).max(2048), z.enum(categorias))
  .refine((itens) => Object.keys(itens).length <= 5000);
export const preferenciaGoogleAlterada = z.object({
  filter: filtroGoogle.optional(),
  category_change: z
    .object({
      key: z.string().min(1).max(2048),
      category: z.enum(categorias),
      seen: z.enum(categorias).nullable(),
    })
    .optional(),
});

export const painelPedido = z.strictObject({});

const horarioDeOrigemExterna = z.union([
  diaInteiro,
  z.object({
    date: dia,
    time_zone: zona,
    time: hora,
    duration_minutes: z.number().positive().finite(),
  }),
]);

const ocorrenciaLida = z.object({
  event_id: z.uuid(),
  original_date: dia,
  task_id: z
    .uuid()
    .transform((id) => id as Id)
    .optional(),
  location: z.string().optional(),
  has_description: z.boolean().default(false),
  title: z.string(),
  category: z.enum(categorias),
  external: z
    .object({
      original: z.string().nullable(),
      category_key: z.string(),
      category_override: z.enum(categorias).nullable(),
      response: z.enum(["aceito", "talvez", "sem_resposta", "recusado"]),
      sources: z
        .array(
          z.object({
            connection_id: z.uuid(),
            connection_label: z.string(),
            event_id: z.uuid(),
            calendar_id: z.string().optional(),
            occurrence_key: z.string().nullable().optional(),
            source_etag: z.string().nullable().optional(),
            organizer_self: z.boolean().optional(),
            guests_can_modify: z.boolean().optional(),
            calendar_is_owner: z.boolean().optional(),
            write_granted: z.boolean().optional(),
            recurring: z.boolean().optional(),
            title: z.string().nullable(),
            location: z.string().nullable(),
            meeting_url: z.string().nullable(),
            self_response: z.string().nullable(),
            attendees_incomplete: z.boolean(),
            attendees: z.array(
              z.object({
                name: z.string().nullable(),
                email: z.string().nullable(),
                response: z.string().nullable(),
              }),
            ),
          }),
        )
        .min(1),
    })
    .optional(),
  starts_at: reconhecido(instante),
  ends_at: reconhecido(instante),
  schedule: horarioDeOrigemExterna,
});

const horarioOcupado = z.object({
  busy: z.literal(true),
  starts_at: reconhecido(instante),
  ends_at: reconhecido(instante),
});

const horarioLido = z.union([horarioOcupado, ocorrenciaLida]);

export const estadoGoogleDaAgenda = z.object({
  version: z.number().int().positive(),
  filter: filtroGoogle,
  retention_start: z.iso.datetime(),
  accounts: z.array(
    z.object({
      id: z.uuid(),
      label: z.string(),
      status: z.enum(["active", "needs_reconnect"]),
      reason: z.string().nullable(),
      updated_at: z.iso.datetime().nullable(),
      delayed_since: z.iso.datetime().nullable(),
    }),
  ),
});

const resumoDaSemana = z.object({
  starts_on: dia,
  ends_before: dia,
  today: dia,
  time_zone: zona,
});

export const respostaAgendaDoPainel = resumoDaSemana.extend({
  google: estadoGoogleDaAgenda.optional(),
  occurrences: z.array(horarioLido).max(3),
});
export const respostaAgendaDoSeuDia = resumoDaSemana.extend({
  occurrences: z.array(horarioLido).max(6),
});
export const respostaSemanaDaAgenda = resumoDaSemana.extend({
  google_write_available: z.boolean().optional(),
  google: estadoGoogleDaAgenda.optional(),
  occurrences: z.array(horarioLido),
  limited: z.boolean(),
  unsupported_time_zone: z.boolean().optional(),
  google_series_pending: z.boolean().optional(),
});
const periodoDaAgenda = z.object({
  starts_on: dia,
  ends_before: dia,
  time_zone: zona,
  occurrences: z.array(horarioLido),
  limited: z.boolean(),
});
/** `mes` ausente, ou terminando antes do fim da grade, quer dizer dia sem resposta, nunca dia livre. */
export const respostaMesDaAgenda = z.object({
  today: dia,
  time_zone: zona,
  mes: periodoDaAgenda.optional(),
  hoje: periodoDaAgenda,
  unsupported_time_zone: z.boolean().optional(),
  google_series_pending: z.boolean().optional(),
});
export const respostaDetalheDoEvento = z.object({
  version: z.number().int().positive(),
  exceptions_version: z.number().int().nonnegative(),
  definition: compromisso.extend({
    recurrence: repeticao.nullable(),
    exceptions: z.array(z.object({ original_date: dia, replacement: compromisso.nullable() })),
  }),
});
export const respostaDetalheDaReserva = z.object({
  version: z.number().int().positive(),
  task_id: z.uuid(),
  title: z.string(),
  schedule: horarioComHora,
});

export const LIMITE_DE_RESERVAS_DA_TAREFA = 10;

export const respostaReservasDaTarefa = z.object({
  time_zone: zona,
  occurrences: z
    .array(horarioOcupado.omit({ busy: true }).extend({ event_id: z.uuid() }))
    .max(LIMITE_DE_RESERVAS_DA_TAREFA),
  limited: z.boolean(),
});

/** O que está excluído e pode voltar, do mais recente ao mais antigo. Só o aparelho responde. */
export const respostaDosExcluidos = z.object({
  eventos: z.array(
    z.object({
      id: z.uuid(),
      nome: z.string(),
      tipo: z.enum(["evento", "reserva"]),
      version: z.number().int().positive(),
    }),
  ),
});

/** Como este registro aparece quando ligado a outro (ADR 0099). O Mac sem rede usa o mesmo. */
export const TIPO_VINCULAVEL = {
  tipo: "compromisso",
  titulo: "Compromissos",
  icone: "calendario",
} as const;
