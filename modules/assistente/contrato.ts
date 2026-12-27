import { z } from "zod";
import { type Fonte, MODULOS_FONTE } from "./dominio.ts";

const fonte = z.union([
  z.strictObject({ module: z.enum(MODULOS_FONTE) }),
  z.strictObject({ connection_id: z.uuid().transform((id) => id.toLowerCase()) }),
]);
export type FonteNoContrato = z.infer<typeof fonte>;

export function formatoDaFonte(fonte: Fonte): FonteNoContrato {
  return "modulo" in fonte ? { module: fonte.modulo } : { connection_id: fonte.conexao };
}

export function fonteDoFormato(fonte: FonteNoContrato): Fonte {
  return "module" in fonte ? { modulo: fonte.module } : { conexao: fonte.connection_id };
}

const politica = z.string().min(1).max(120);
export const semEntrada = z.strictObject({});
export const respostaDoDia = z.discriminatedUnion("situacao", [
  z.strictObject({ situacao: z.literal("indisponivel") }),
  z.strictObject({ situacao: z.literal("sem_permissao"), fonte: z.string() }),
  z.strictObject({
    situacao: z.literal("encontrada"),
    fonte: z.string(),
    total: z.int().nonnegative(),
    registros: z.array(
      z.strictObject({
        id: z.uuid(),
        titulo: z.string(),
        destino: z.string(),
        hora: z.string().nullable(),
      }),
    ),
  }),
]);
export type RespostaDoDia = z.infer<typeof respostaDoDia>;
export const autorizarFonte = z.strictObject({ source: fonte, policy: politica });
export const alterarFonte = z.discriminatedUnion("enabled", [
  z.strictObject({ enabled: z.literal(false) }),
  z.strictObject({ enabled: z.literal(true), policy: politica }),
]);

export const respostaAjustesDaIa = z.strictObject({
  status: z.enum(["indisponivel", "sem_teto", "teto_atingido", "disponivel"]),
  policy: politica.nullable(),
  provider: z.string().nullable(),
  retention: z.string().nullable(),
  renews_at: z.iso.datetime().nullable(),
  timezone: z.string(),
  sources: z.array(
    z.strictObject({
      source: fonte,
      label: z.string(),
      data: z.string(),
      authorized: z.boolean(),
      available: z.boolean(),
      permission: z
        .strictObject({
          id: z.uuid(),
          version: z.int().positive(),
          enabled: z.boolean(),
          policy: politica,
        })
        .nullable(),
    }),
  ),
});

export type AjustesDaIa = z.infer<typeof respostaAjustesDaIa>;

/** Quem propôs. O agente é a autorização que a revogação encerra, o aparelho dele. */
export const origemDaProposta = z.discriminatedUnion("tipo", [
  z.strictObject({ tipo: z.literal("assistente"), conversa: z.uuid().optional() }),
  z.strictObject({
    tipo: z.literal("agente"),
    acesso: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    cliente: z.enum(["agente-claude-code", "agente-codex"]),
  }),
]);
export type OrigemDaProposta = z.infer<typeof origemDaProposta>;
export const ESTADOS_DA_PROPOSTA = [
  "pendente",
  "enviando",
  "confirmada",
  "nao_feita",
  "a_conferir",
  "recusada",
  "cancelada",
  "desfeita",
] as const;
export type EstadoDaProposta = (typeof ESTADOS_DA_PROPOSTA)[number];

export const pedidoDeProposta = z.strictObject({
  /** De quem propõe: o mesmo pedido repetido não vira duas propostas. */
  id: z.uuid(),
  origem: origemDaProposta,
  acao: z.string().max(100),
  entrada: z.record(z.string(), z.unknown()),
});
export type PedidoDeProposta = z.infer<typeof pedidoDeProposta>;

export const filtroDePropostas = z.strictObject({
  conversa: z.uuid().optional(),
  /** A proposta cujo valor oculto a pessoa pediu para ver. */
  revelar: z.uuid().optional(),
});
/** O que a pessoa confirma é o que ela viu: o selo prende a confirmação ao resumo. */
export const confirmacaoDaProposta = z.strictObject({
  status: z.literal("confirmada"),
  seal: z.string().min(1).max(100),
});
/** A externa não leva selo: quem confirma é a janela da origem, com o selo da operação. */
export const preparoDaProposta = z.strictObject({ operation_id: z.uuid() });
export const recusaDaProposta = z.strictObject({ status: z.literal("recusada") });
export const desfazimentoDaProposta = z.strictObject({ status: z.literal("desfeita") });

// Regras pessoais (ADR 0126). O escopo vai como texto: quem o entende é o módulo dono.
const modeloDaRegra = z.string().min(1).max(80);
const escopoEmTexto = z.string().min(2).max(2000);
export const criacaoDeRegra = z.strictObject({ model: modeloDaRegra, scope: escopoEmTexto });
export const mudancaDeRegra = z.strictObject({ status: z.enum(["ativa", "desligada"]) });
export const desfazimentoDeRegra = z.strictObject({ status: z.literal("desfeita") });
export const pedidoDePreviaDaRegra = z.strictObject({
  model: modeloDaRegra,
  scope: escopoEmTexto,
});

export const respostaPreviaDaRegra = z.strictObject({
  items: z.array(z.strictObject({ title: z.string(), at: z.string(), done: z.boolean() })),
  without_search: z.int().nonnegative(),
  daily_limit: z.int().positive(),
});
export type PreviaDaRegra = z.infer<typeof respostaPreviaDaRegra>;

export const respostaRegrasPessoais = z.strictObject({
  daily_limit: z.int().positive(),
  models: z.array(
    z.strictObject({
      name: z.string(),
      title: z.string(),
      description: z.string(),
      source_authorized: z.boolean(),
      calendars: z.array(z.strictObject({ id: z.string(), name: z.string() })),
      examples: z.array(z.strictObject({ title: z.string(), scope: z.string() })),
    }),
  ),
  rules: z.array(
    z.strictObject({
      id: z.uuid(),
      version: z.int().positive(),
      model: z.string(),
      title: z.string(),
      summary: z.string(),
      status: z.enum(["ativa", "desligada", "suspensa", "pausada"]),
      notice: z.enum(["suspensa", "pausada", "limite", "sem_busca"]).nullable(),
      notice_at: z.string().nullable(),
      runs: z.array(
        z.strictObject({
          id: z.uuid(),
          version: z.int().positive(),
          at: z.string(),
          reason: z.string().nullable(),
          undone: z.boolean(),
          items: z.array(
            z.strictObject({
              id: z.uuid(),
              version: z.int().positive(),
              title: z.string(),
              record_id: z.uuid().nullable(),
              status: z.enum(["criada", "desfeita", "mantida", "limite"]),
            }),
          ),
        }),
      ),
    }),
  ),
});
export type RegrasPessoaisNaTela = z.infer<typeof respostaRegrasPessoais>;

const campoDaProposta = z.union([
  z.strictObject({ rotulo: z.string(), texto: z.string() }),
  z.strictObject({ rotulo: z.string(), dia: z.string() }),
  z.strictObject({ rotulo: z.string(), centavos: z.int() }),
  z.strictObject({ rotulo: z.string(), oculto: z.literal(true) }),
]);

export const respostaDasPropostas = z.strictObject({
  proposals: z.array(
    z.strictObject({
      id: z.uuid(),
      version: z.int().positive(),
      origin: z.enum(["assistente", "agente"]),
      agent_client: z.string().nullable(),
      conversation_id: z.uuid().nullable(),
      action: z.string(),
      /** Os registros que o pedido cita, para quem abre a janela da origem. */
      records: z.array(z.uuid()),
      risk: z.enum(["reversivel", "externa", "financeira"]),
      state: z.enum(ESTADOS_DA_PROPOSTA),
      title: z.string(),
      destination: z.string(),
      operation_id: z.uuid().nullable(),
      created_at: z.string(),
      decided_at: z.string().nullable(),
      summary: z
        .strictObject({
          titulo: z.string(),
          destino: z.string(),
          consequencia: z.string(),
          campos: z.array(campoDaProposta),
          fonte: z.strictObject({ titulo: z.string(), destino: z.string() }).optional(),
        })
        .nullable(),
      seal: z.string().nullable(),
      refusal: z.string().nullable(),
    }),
  ),
});
export type PropostaNaTela = z.infer<typeof respostaDasPropostas>["proposals"][number];
