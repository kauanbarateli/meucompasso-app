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
/** O envio leva o texto no corpo e usa sempre o mesmo id ao repetir. */
export const pedidoDaPerguntaLivre = z.strictObject({
  id: z.uuid().transform((id) => id.toLowerCase()),
  pergunta: z.string().trim().min(1).max(2000),
});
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
        /** De onde a tarefa vem, quando não é de Tarefas. */
        origem: z.string().optional(),
        atrasada: z.boolean().optional(),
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

/** O fornecedor responde apenas texto, referências e, quando pedida, a contagem conferida. */
export const respostaDaPerguntaLivre = z.strictObject({
  texto: z.string().min(1).max(8000),
  referencias: z
    .array(z.strictObject({ fonte: z.string().min(1).max(100), id: z.uuid() }))
    .max(100),
  contagem: z.int().nonnegative().nullable(),
  /** As entradas continuam dados não confiáveis até o registro validar a ação. */
  propostas: z
    .array(
      z.strictObject({
        acao: z.string().min(1).max(80),
        entrada: z.record(z.string(), z.unknown()),
      }),
    )
    .max(5)
    .optional(),
});
export type RespostaDaPerguntaLivre = z.infer<typeof respostaDaPerguntaLivre>;

/** A volta do envio: a resposta em si se lê no histórico. */
export const voltaDaPerguntaLivre = z.object({
  situacao: z.string(),
  naoConsultadas: z.array(z.string()).optional(),
  consultadasEmParte: z.array(z.string()).optional(),
});

export const respostaDasConversas = z.object({
  conversas: z.array(
    z.object({
      id: z.uuid(),
      pergunta: z.string(),
      estado: z.enum(["preparando", "respondida", "indisponivel"]),
      version: z.int().positive(),
      criadaEm: z.iso.datetime(),
      resposta: z
        .object({
          texto: z.string(),
          referencias: z.array(
            z.object({
              fonte: z.string(),
              id: z.uuid(),
              titulo: z.string().optional(),
              destino: z.string().optional(),
            }),
          ),
          contagem: z.int().nonnegative().nullable(),
        })
        .nullable(),
    }),
  ),
});
export type ConversaNaTela = z.infer<typeof respostaDasConversas>["conversas"][number];

const NUMEROS_POR_EXTENSO: Readonly<Record<string, number>> = {
  zero: 0,
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  três: 3,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezassete: 17,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
  cento: 100,
  mil: 1000,
  milhão: 1000000,
  milhao: 1000000,
};

/** Referências não lidas e contagem divergente invalidam a resposta inteira. */
export function validarRespostaDaPergunta(
  texto: string,
  consultados: ReadonlySet<string>,
  contagem: number | null,
): RespostaDaPerguntaLivre | null {
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch {
    return null;
  }
  const resposta = respostaDaPerguntaLivre.safeParse(valor);
  if (!resposta.success) return null;
  if (
    resposta.data.referencias.some(
      ({ fonte, id }) => !consultados.has(`${fonte}:${id.toLowerCase()}`),
    )
  )
    return null;
  if (resposta.data.contagem !== contagem) return null;
  if (contagem !== null) {
    // Na dúvida descarta: o texto livre não pode contradizer o número da fonte.
    const numeros =
      resposta.data.texto
        .toLowerCase()
        .match(
          /\p{N}+|\b(?:zero|um|uma|dois|duas|três|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezassete|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|mil|milhão|milhao)\b/gu,
        ) ?? [];
    if (numeros.some((numero) => (NUMEROS_POR_EXTENSO[numero] ?? Number(numero)) !== contagem))
      return null;
  }
  return resposta.data;
}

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
