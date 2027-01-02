/** O acesso à tabela das operações, comum aos comandos e à execução. */
import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import { sql } from "kysely";
import type { Canal, Contexto } from "../modulo.ts";
import { LIMITES } from "./limites.ts";
import { propostaVenceu } from "./operacoes-regras.ts";

export const TABELA = "external_operations";
export const TIPO = "operacao_externa";
export const MODULO = "operacoes";

export const ESTADOS = [
  "proposed",
  "confirmed",
  "executing",
  "done",
  "canceled",
  "refused",
  "uncertain",
  "manual_review",
] as const;
export type Estado = (typeof ESTADOS)[number];

export interface Conteudo {
  /** O nome do serviço, como a pessoa o conhece. */
  service: string;
  /** O artigo do nome, para "a Agenda". Sem ele, "o". */
  service_article?: "o" | "a" | undefined;
  /** O nome do que vai mudar. */
  title: string;
  /** O verbo do botão que confirma. */
  action: string;
  /** Como a pessoa reconhece a conta. */
  account: string;
  /** O identificador na origem. */
  target: string;
  destination: string;
  changes: {
    field: string;
    before: string | null;
    after: string | null;
    /** O que a pessoa via antes, quando a origem mudou. */
    previous?: string | null | undefined;
  }[];
  consequence: string;
  undoable: boolean;
  /** A versão que a origem tinha quando o "antes" foi lido. */
  observed_version: string | null;
}

export interface Linha {
  id: Id;
  owner_id: Id;
  version: number;
  revision: number;
  kind: string;
  provider: string;
  connection_id: Id;
  status: Estado;
  reason: string | null;
  content: Conteudo | null;
  channel: Canal | null;
  changed_channel: Canal;
  changed_at: Date;
  proposed_at: Date;
  confirmed_at: Date | null;
  /** Quando "em andamento" foi gravado: daqui contam o prazo de início e o da prova. */
  called_at: Date | null;
  /** Até quando a chamada pode ter efeito. O banco devolve número quando é `infinity`. */
  effect_until: Date | number | null;
  claim_until: Date | null;
  uncertain_at: Date | null;
  next_check_at: Date | null;
  checks: number;
  finished_at: Date | null;
  /** A fila ainda tem trabalho para ela. Não é coluna: vem na mesma leitura. */
  cuidada: boolean;
}

export const momento = (data: Date | null) => (data ? instante(data.toISOString()) : null);

export const venceu = (linha: Linha, agora: Instante) =>
  propostaVenceu(momento(linha.proposed_at) as Instante, agora);

/**
 * Trabalho à espera, em curso, ou com a posse vencida e tentativa sobrando. Falho, cancelado ou já
 * apagado, ninguém mais vai olhar.
 */
const cuidada = (agora: Instante) =>
  sql<boolean>`EXISTS (
    SELECT 1 FROM jobs j
    WHERE j.owner_id = external_operations.owner_id AND j.kind = ${MODULO}
      AND j.entity_id = external_operations.id
      AND (j.status = 'pending' OR (j.status = 'running'
        AND (j.attempts < ${LIMITES.tentativas} OR j.lease_until > ${agora})))
  )`.as("cuidada");

/** As operações da conta, cada uma lida junto com a situação do trabalho dela. */
export const operacoesDe = ({ banco, titular, agora }: Contexto) =>
  banco.selectFrom(TABELA).selectAll().select(cuidada(agora)).where("owner_id", "=", titular);

/** O fim do efeito da chamada, em milissegundos: infinito sem limite, nulo sem chamada. */
export const efeitoAte = ({ effect_until }: Linha) =>
  effect_until === null ? null : Number(effect_until);

export async function lerOperacao(contexto: Contexto, id: Id, travando = false) {
  let consulta = operacoesDe(contexto).where("id", "=", id);
  if (travando) consulta = consulta.forUpdate();
  return (await consulta.executeTakeFirst()) as Linha | undefined;
}

/** Os estados em que só a fila faz a operação andar. */
const DA_FILA: ReadonlySet<Estado> = new Set(["confirmed", "executing", "uncertain"]);

/**
 * O estado que vale. Parada sem ninguém para cuidar: a confirmada nunca foi levada, porque "em
 * andamento" é gravado antes da chamada, e volta a proposta; o resto pode ter saído, e é a pessoa
 * quem confere.
 */
export const situacaoDe = (linha: Linha): Estado => {
  if (linha.cuidada || !DA_FILA.has(linha.status)) return linha.status;
  return linha.status === "confirmed" ? "proposed" : "manual_review";
};

/** A releitura só vale enquanto há quem a leve: sem trabalho vivo, é uma proposta comum. */
export const relendo = (linha: Linha) =>
  linha.status === "proposed" && linha.reason === "rechecking" && linha.cuidada;

/** Troca atômica a partir do estado esperado. Falso: outro chegou antes. */
export async function saltar(
  { banco, titular }: Contexto,
  id: Id,
  de: Estado,
  dados: Record<string, unknown>,
) {
  const { numUpdatedRows } = await banco
    .updateTable(TABELA)
    .set({ version: sql`version + 1`, ...dados })
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .where("status", "=", de)
    .executeTakeFirst();
  return numUpdatedRows === 1n;
}

/**
 * Confirmada não tem seta para proposta: passa por em andamento. Para quem chama é um salto só:
 * se o primeiro não vale, o segundo não acontece, e depois do primeiro a linha está travada.
 */
export async function devolverConfirmada(
  contexto: Contexto,
  id: Id,
  marca: Record<string, unknown>,
  proposta: Record<string, unknown>,
) {
  if (!(await saltar(contexto, id, "confirmed", { ...marca, status: "executing" }))) return false;
  return saltar(contexto, id, "executing", { ...marca, ...proposta, status: "proposed" });
}

/** Diz a quem propôs em que pé a operação ficou, na transação que a fez andar. */
export async function avisarSituacao(
  contexto: Contexto,
  id: Id,
  avisar:
    | ((contexto: Contexto, operacao: { id: Id; situacao: Estado }) => Promise<void>)
    | undefined,
) {
  if (!avisar) return;
  const linha = await lerOperacao(contexto, id);
  if (linha) await avisar(contexto, { id, situacao: situacaoDe(linha) });
}

/**
 * Grava o que `situacaoDe` mostra, pelos saltos que o diagrama tem. Relê com a linha travada,
 * porque quem leu antes pode estar velho: só vale se o estado e a revisão ainda forem os mesmos e
 * continuar sem ninguém para cuidar.
 */
export async function gravarAbandono(
  contexto: Contexto,
  lida: Pick<Linha, "id" | "status" | "revision">,
  marca: Record<string, unknown>,
  agora: Instante,
) {
  const linha = await lerOperacao(contexto, lida.id, true);
  if (linha?.status !== lida.status || linha.revision !== lida.revision) return false;
  if (situacaoDe(linha) === linha.status) return false;
  if (linha.status === "confirmed") {
    // O mesmo caminho da confirmação vencida. A validade segue contando da proposta.
    return devolverConfirmada(contexto, linha.id, marca, { reason: "not_applied" });
  }
  if (linha.status === "executing") {
    const incerta = { ...marca, status: "uncertain", uncertain_at: agora };
    if (!(await saltar(contexto, linha.id, "executing", incerta))) return false;
  }
  return saltar(contexto, linha.id, "uncertain", {
    ...marca,
    status: "manual_review",
    next_check_at: null,
    claim_until: null,
  });
}
