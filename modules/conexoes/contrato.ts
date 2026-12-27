/** Formato validado das consultas e dos comandos, com os limites do módulo. */
import { z } from "zod";

export const LIMITES = {
  /** Uma autorização aberta e não concluída. */
  autorizacaoMinutos: 10,
  /** Quantas autorizações uma sessão começa dentro da janela. */
  iniciosPorSessao: 10,
  iniciosJanelaMinutos: 10,
  contasGoogle: 3,
  /** A cópia de uma conta que precisa reconectar: escondida na hora, apagada depois disto. */
  copiaDias: 30,
} as const;

/** Como o retorno do provedor terminou. É o que vai no endereço de volta, e nada mais. */
export const RESULTADOS = [
  "conectado",
  "conectado_em_parte",
  "ja_conectado",
  "recusado",
  "sem_permissoes",
  "outra_identidade",
  "pedido_invalido",
  "descartado",
  "revogacao_em_curso",
  "indisponivel",
] as const;
export type Resultado = (typeof RESULTADOS)[number];

export const semEntrada = z.object({});

export const pedidoDeAutorizacao = z.strictObject({
  reconectar: z.uuid().toLowerCase().optional(),
});

/** Só vai num sentido: conectar é outro caminho. */
export const desconexao = z.object({ connected: z.literal(false) });
export const desligarAgenda = z.object({ agenda_enabled: z.literal(false) });

export const iconeDeServico = z.enum(["plug", "calendar-days", "mail"]);
const servico = z.object({
  servico: z.string(),
  nome: z.string(),
  descricao: z.string(),
  icone: iconeDeServico.optional(),
});

export const respostaContas = z.object({
  /** Os provedores que dá para conectar. Vazio: não há serviço. */
  servicos: z.array(servico),
  conexoes: z.array(
    servico.extend({
      id: z.uuid(),
      version: z.number().int().positive(),
      /** Como a pessoa reconhece a conta. */
      rotulo: z.string(),
      situacao: z.enum([
        "conectando",
        "conectado",
        "conectado_em_parte",
        "atualizacao_atrasada",
        "precisa_reconectar",
        "desconectando",
      ]),
      motivo: z.enum(["expirada", "recusada", "revogada"]).nullable(),
      /** Do que foi concedido. Nulo: nada. */
      acesso: z.enum(["consultar", "editar", "confirmar"]).nullable(),
      permissoes: z.array(
        z.object({
          id: z.string(),
          nome: z.string(),
          concedida: z.boolean(),
          desligada: z.boolean().optional(),
        }),
      ),
      conectadaEm: z.iso.datetime(),
      atualizadaEm: z.iso.datetime().nullable(),
      /** Só quando há algum: cada um com a última leitura completa, ou a escolha. */
      calendariosAtrasados: z
        .array(z.object({ nome: z.string(), desde: z.iso.datetime() }))
        .optional(),
    }),
  ),
  /** Autorizações abertas de contas que ainda não existem. */
  conectando: z.array(servico),
});
export type Contas = z.infer<typeof respostaContas>;

export const pedidoDeCalendariosDoGoogle = z.object({ conexao: z.uuid().toLowerCase() });
export const escolhaDeCalendarioDoGoogle = z.object({ visible: z.boolean() });
export const respostaCalendariosDoGoogle = z.array(
  z.object({
    id: z.uuid(),
    nome: z.string(),
    visible: z.boolean(),
    version: z.number().int().positive(),
    carregando: z.boolean().optional(),
    atrasadaDesde: z.iso.datetime().nullable().optional(),
  }),
);

/** A cópia disponível é entregue enquanto a atualização acontece em segundo plano. */
export const pedidoDeEventosDoGoogle = z.object({
  conexao: z.uuid().toLowerCase(),
  atualizar: z.enum(["true", "false"]).optional(),
});
export const respostaEventosDoGoogle = z.array(
  z.object({
    id: z.uuid(),
    calendar_id: z.uuid(),
    external_id: z.string(),
    title: z.string().nullable(),
    ical_uid: z.string().nullable(),
    attendees: z.array(
      z.object({
        name: z.string().nullable(),
        email: z.string().nullable(),
        response: z.enum(["accepted", "tentative", "declined", "needsAction"]).nullable(),
      }),
    ),
    attendees_incomplete: z.boolean(),
    self_response: z.enum(["accepted", "tentative", "declined", "needsAction"]).nullable(),
    location: z.string().nullable(),
    meeting_url: z.string().nullable(),
    cancelled: z.boolean(),
    start_day: z.iso.date().nullable(),
    start_at: z.iso.datetime().nullable(),
    start_zone: z.string().nullable(),
    end_day: z.iso.date().nullable(),
    end_at: z.iso.datetime().nullable(),
    end_zone: z.string().nullable(),
    series_id: z.string().nullable(),
    original_start: z.unknown().nullable(),
    recurrence: z.array(z.string()),
  }),
);
