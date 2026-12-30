/** Formato validado das consultas e dos comandos, com os limites do módulo. */
import { z } from "zod";

export const LIMITES = {
  /** Uma autorização aberta e não concluída. */
  autorizacaoMinutos: 10,
  /** Quantas autorizações uma sessão começa dentro da janela. */
  iniciosPorSessao: 10,
  iniciosJanelaMinutos: 10,
  contasGoogle: 3,
  contasPorChave: 3,
  /** Quantas chaves uma conta experimenta dentro da janela de inícios. */
  chavesPorConta: 10,
  /** A cópia de uma conta que precisa reconectar: escondida na hora, apagada depois disto. */
  copiaDias: 30,
} as const;

/** Como o retorno do provedor terminou. É o que vai no endereço de volta, e nada mais. */
export const RESULTADOS = [
  "conectado",
  "conectado_em_parte",
  "ja_conectado",
  "recusado",
  "conta_barrada",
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
  finalidade: z
    .enum(["drive", "drive_amplo", "fotos", "gmail", "agenda_editar", "gmail_envio"])
    .optional(),
});

/** A chave só vai do aplicativo ao serviço, e nunca volta. */
export const pedidoDeChave = z.strictObject({
  chave: z.string().max(400),
  permissoes: z.array(z.string().max(100)).min(1).max(10),
  reconectar: z.uuid().toLowerCase().optional(),
  /** A pessoa pediu, no mesmo clique, que o conteúdo da conta venha sem outra escolha. */
  trazer: z.literal(true).optional(),
});
export type RecusaDaChave =
  | "chave_invalida"
  | "chave_recusada"
  | "chave_sem_acesso"
  | "outra_conta"
  | "limite_de_contas"
  | "muitas_tentativas"
  | "servico_indisponivel";

/** Só vai num sentido: conectar é outro caminho. */
export const desconexao = z.object({ connected: z.literal(false) });
export const desligarFotos = z.object({ photos_enabled: z.literal(false) });
export const desligarAgenda = z.object({ agenda_enabled: z.literal(false) });
export const desligarGmail = z.object({ gmail_enabled: z.literal(false) });
export const desligarEnvioDoGmail = z.object({ gmail_send_enabled: z.literal(false) });
export const desligarDrive = z.object({ drive_enabled: z.literal(false) });

export const iconeDeServico = z.enum(["plug", "calendar-days", "mail"]);
const servico = z.object({
  servico: z.string(),
  nome: z.string(),
  descricao: z.string(),
  icone: iconeDeServico.optional(),
  entrada: z.enum(["autorizacao", "chave"]).optional(),
  permissoes: z.array(z.object({ id: z.string(), nome: z.string() })).optional(),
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
      /** O que sair por esta conexão é simulado. */
      envio_simulado: z.boolean().optional(),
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

/** Só identificadores e posição: o endereço da pessoa não vai no pedido. */
export const pedidoDeFotoDoParticipante = z.strictObject({
  conexao: z.uuid(),
  evento: z.uuid(),
  indice: z.coerce.number().int().min(0).max(999),
});
export const respostaFotoDoParticipante = z.object({
  foto: z
    .object({ tipo: z.enum(["image/png", "image/jpeg"]), dados: z.base64().max(350_000) })
    .nullable(),
});

export const pedidoDeArquivosGoogle = z.object({
  conexao: z.uuid().toLowerCase(),
});
export const respostaDeArquivosGoogle = z.object({
  conta: z.string(),
  itens: z.array(
    z.object({
      id: z.uuid(),
      nome: z.string().nullable(),
      destino: z.string().nullable(),
      disponivel: z.boolean(),
    }),
  ),
  mais: z.boolean(),
});
export type ArquivosGoogleLidos = z.infer<typeof respostaDeArquivosGoogle>;

/** Busca ampla usa corpo do pedido: nomes não entram em endereços ou registros. */
export const pedidoDeNavegacaoGoogle = z.strictObject({
  conexao: z.uuid().toLowerCase(),
  pasta: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/)
    .optional(),
  unidade: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/)
    .optional(),
  nome: z.string().max(200).optional(),
  pagina: z.string().max(2000).optional(),
  listarUnidades: z.enum(["true", "false"]).optional(),
});
export const respostaDeNavegacaoGoogle = z.object({
  arquivos: z.array(
    z.object({
      id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
      nome: z.string().min(1).max(1024),
      tipo: z.string().min(1).max(255),
      pasta: z.boolean(),
      local: z.uuid().nullable(),
      link: z
        .string()
        .url()
        .refine((valor) => {
          const url = new URL(valor);
          return (
            url.protocol === "https:" &&
            url.hostname === "drive.google.com" &&
            !url.username &&
            !url.password
          );
        }),
    }),
  ),
  unidades: z.array(z.object({ id: z.string(), nome: z.string() })),
  proxima: z.string().nullable(),
});
