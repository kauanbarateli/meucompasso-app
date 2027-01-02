/** Formato validado dos comandos e das consultas de avisos. */
import { fuso } from "@app/base/tempo";
import { z } from "zod";
import { ADIAMENTOS, ANTECEDENCIAS, ANTECEDENCIAS_DE_COMPROMISSO } from "./dominio.ts";

const tipo = z.string().regex(/^[a-z]{1,40}$/);
// Cada tipo aceita a sua parte; o servidor recusa a que não é dele.
const antecedencia = z
  .enum([...new Set([...ANTECEDENCIAS, ...ANTECEDENCIAS_DE_COMPROMISSO, "padrao" as const])])
  .nullable();
const antesDoCompromisso = z.enum(ANTECEDENCIAS_DE_COMPROMISSO);
const hora = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .nullable();

/** A escolha de um item. O identificador dela é o do item. */
export const escolhaNova = z.object({ item_type: tipo, lead: antecedencia, hour: hora });
export const escolhaEditada = z.object({ lead: antecedencia, hour: hora }).partial();

export const adiamento = z.object({ snooze: z.enum(ADIAMENTOS) });
export const vista = z.object({ seen: z.literal(true) });

export const preferenciaNova = z.object({
  item_type: tipo,
  enabled: z.boolean(),
  email_enabled: z.boolean().optional(),
  lead: antesDoCompromisso.optional(),
});
export const preferenciaEditada = z
  .object({ enabled: z.boolean(), email_enabled: z.boolean(), lead: antesDoCompromisso })
  .partial();

export const semEntrada = z.object({});
export const itemPedido = z.object({ tipo, id: z.uuid().toLowerCase() });
export const fusoPedido = z.object({
  fuso: z.string().refine((nome) => {
    try {
      fuso(nome);
      return true;
    } catch {
      return false;
    }
  }),
});

const instanteLido = z.string();
const linha = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  tipo,
  item: z.uuid(),
  /** Nulo: o item saiu, ou o pedido não pode ler o módulo dele. */
  titulo: z.string().nullable(),
  horario: instanteLido,
  devido: instanteLido,
  adiado: z.boolean(),
  atrasado: z.boolean(),
  visto: z.boolean(),
  /** Só no compromisso: o dia dele, para abrir a Agenda. */
  dia: z.string().optional(),
  /** Só na conta a pagar, e só com os valores à mostra: o nome com número pode aparecer. */
  valoresAVista: z.boolean().optional(),
});
export type LinhaDaCentral = z.infer<typeof linha>;

export const respostaCentral = z.object({
  agora: instanteLido,
  fuso: z.string(),
  proximos: z.array(linha),
  historico: z.array(linha),
  naoVistos: z.number().int().nonnegative(),
  tipos: z.array(z.object({ tipo, rotulo: z.string(), ligado: z.boolean() })),
});
export type CentralLida = z.infer<typeof respostaCentral>;

export const respostaDoItem = z.object({
  escolha: z.object({ version: z.number().int().positive(), antecedencia, hora }).nullable(),
  /** Nulo: o item não existe mais. */
  item: z.object({ temPrazo: z.boolean(), temHora: z.boolean(), ativo: z.boolean() }).nullable(),
  /** O próximo toque deste item, se houver. */
  proximo: instanteLido.nullable(),
  ligado: z.boolean(),
  fuso: z.string(),
  /** Só no evento próprio: a antecedência que vale quando ele não tem a sua. */
  geral: antesDoCompromisso.optional(),
});
export type AvisoDoItem = z.infer<typeof respostaDoItem>;

export const respostaPreferencias = z.object({
  emailDisponivel: z.boolean(),
  emailConfirmado: z.boolean(),
  fuso: z.string(),
  tipos: z.array(
    z.object({
      tipo,
      rotulo: z.string(),
      ligado: z.boolean(),
      emailLigado: z.boolean(),
      /** Nulos enquanto a pessoa nunca mexeu: a primeira mudança cria o registro. */
      id: z.uuid().nullable(),
      version: z.number().int().positive().nullable(),
      /** Só nos compromissos: a antecedência geral e a última atualização das contas. */
      antecedencia: antesDoCompromisso.optional(),
      atualizadoEm: z.string().nullable().optional(),
    }),
  ),
});

export const respostaPrevia = z.object({
  avisos: z.array(
    z.object({ titulo: z.string().nullable(), antes: instanteLido, depois: instanteLido }),
  ),
});
