/**
 * Interruptor por módulo e por conector (ADR 0076). O serviço só lê; quem escreve é o papel de
 * operação. A leitura fica guardada por poucos segundos, e é esse o atraso do efeito.
 */
import type { Relogio } from "@app/base/relogio";
import { type Fuso, type Instante, instante } from "@app/base/tempo";
import { sql } from "kysely";
import type pg from "pg";
import { Desativado, Desligado } from "./lib/recusa.ts";
import type { Alvo, Contexto, ModuloNoServidor, Transacao } from "./modulo.ts";

export { Desativado, Desligado };

/** Os conectores que a operação desliga. */
export const CONECTORES: readonly string[] = ["google"];

export type TipoDeAlvo = "module" | "connector";
export type Motivo = "defeito" | "manutencao" | "fornecedor" | "seguranca" | "cota";

export interface Desligamento {
  tipo: TipoDeAlvo;
  alvo: string;
  motivo: Motivo;
  previsao: Instante;
}

/** O efeito de ligar ou desligar chega a cada processo dentro deste prazo. */
export const VALIDADE_DA_LEITURA_MS = 10_000;

export interface Interruptores {
  /** Tudo o que está desligado agora, para a página de situação. */
  desligados(): Promise<readonly Desligamento[]>;
  desligado(tipo: TipoDeAlvo, alvo: string): Promise<Desligamento | null>;
  /** Lança `Desligado`. Módulo que nunca desliga passa sempre. */
  exigirModulo(modulo: Pick<ModuloNoServidor, "id" | "nuncaDesliga">, fuso?: Fuso): Promise<void>;
  exigirConector(servico: string, fuso?: Fuso): Promise<void>;
}

interface Fontes {
  conexoes: Pick<pg.Pool, "query">;
  relogio: Relogio;
  /** Como cada alvo se chama para quem usa. Sem nome, o aviso fala em "esta área". */
  nomes?: Readonly<Record<string, string>>;
  validadeMs?: number;
}

const MAIS_NOVA_DE_CADA_ALVO = `
  SELECT DISTINCT ON (kind, target) id, kind, target, enabled, reason, expected_return_at
    FROM operation_switches.changes
   ORDER BY kind, target, id DESC
`;

interface Linha {
  kind: TipoDeAlvo;
  target: string;
  enabled: boolean;
  reason: Motivo | null;
  expected_return_at: Date | null;
}

export function criarInterruptores({
  conexoes,
  relogio,
  nomes = {},
  validadeMs = VALIDADE_DA_LEITURA_MS,
}: Fontes): Interruptores {
  let guardado: { em: number; desligados: ReadonlyMap<string, Desligamento> } | null = null;
  let lendo: Promise<ReadonlyMap<string, Desligamento>> | null = null;

  async function ler() {
    const em = Date.parse(relogio.agora());
    const { rows } = await conexoes.query<Linha>(MAIS_NOVA_DE_CADA_ALVO);
    const desligados = new Map<string, Desligamento>();
    for (const linha of rows) {
      if (linha.enabled || !linha.reason || !linha.expected_return_at) continue;
      desligados.set(`${linha.kind}:${linha.target}`, {
        tipo: linha.kind,
        alvo: linha.target,
        motivo: linha.reason,
        previsao: instante(linha.expected_return_at.toISOString()),
      });
    }
    guardado = { em, desligados };
    return desligados;
  }

  async function atuais() {
    const idade = guardado && Date.parse(relogio.agora()) - guardado.em;
    if (guardado && idade !== null && idade >= 0 && idade < validadeMs) {
      return guardado.desligados;
    }
    lendo ??= ler().finally(() => {
      lendo = null;
    });
    try {
      return await lendo;
    } catch (erro) {
      // Sem leitura nova vale a última. Sem nenhuma, não se sabe o que está desligado: recusa.
      if (guardado) return guardado.desligados;
      throw erro;
    }
  }

  const desligado = async (tipo: TipoDeAlvo, alvo: string) =>
    (await atuais()).get(`${tipo}:${alvo}`) ?? null;

  /** Sem fuso não há quem leia o aviso: é a fila, que só quer o código. */
  async function exigir(tipo: TipoDeAlvo, alvo: string, fuso: Fuso | undefined) {
    const desligamento = await desligado(tipo, alvo);
    if (!desligamento) return;
    throw new Desligado(fuso && aviso(desligamento, nomes[alvo], fuso, relogio.agora()));
  }

  return {
    desligados: async () => [...(await atuais()).values()],
    desligado,
    async exigirModulo({ id, nuncaDesliga }, fuso) {
      if (!nuncaDesliga) await exigir("module", id, fuso);
    },
    exigirConector: (servico, fuso) => exigir("connector", servico, fuso),
  };
}

/** Não diz o motivo: a anotação de quem opera fica com quem opera. */
function aviso(
  { previsao }: Desligamento,
  nome: string | undefined,
  fuso: Fuso,
  agora: Instante,
): string {
  const quando = new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(previsao));
  const volta =
    Date.parse(previsao) > Date.parse(agora)
      ? `Previsão de volta: ${quando}.`
      : "A previsão passou e a volta ainda não tem hora.";
  return `${nome ?? "Esta área"} está fora do ar por um tempo. ${volta} O que estava salvo continua salvo.`;
}

/** Os módulos desligados agora, para quem já tem uma transação aberta: a fila. */
export async function modulosDesligados(banco: Transacao): Promise<string[]> {
  const { rows } = await sql<{ target: string }>`
    SELECT target FROM (${sql.raw(MAIS_NOVA_DE_CADA_ALVO)}) AS atual
     WHERE kind = 'module' AND NOT enabled
  `.execute(banco);
  return rows.map((linha) => linha.target);
}

/**
 * As previsões vencidas que ainda não foram avisadas, marcando-as como avisadas. Roda no papel da
 * fila. O alvo continua desligado: só uma pessoa liga de volta.
 */
export async function anotarPrevisoesVencidas(banco: Transacao, agora: Instante) {
  const { rows } = await sql<{ tipo: TipoDeAlvo; alvo: string }>`
    WITH vencidas AS (
      SELECT id, kind, target FROM (${sql.raw(MAIS_NOVA_DE_CADA_ALVO)}) AS atual
       WHERE NOT enabled AND expected_return_at <= ${agora}
    ), novas AS (
      INSERT INTO operation_switches.overdue_alerts (change_id, alerted_at)
      SELECT id, ${agora}::timestamptz FROM vencidas
      ON CONFLICT (change_id) DO NOTHING
      RETURNING change_id
    )
    SELECT v.kind AS tipo, v.target AS alvo FROM vencidas v JOIN novas n ON n.change_id = v.id
  `.execute(banco);
  return rows;
}

/** A escolha da pessoa, lida na transação dela. Ocultar não entra: é só do menu. */
export async function desativadoPelaPessoa(
  { banco, titular }: Pick<Contexto, "banco" | "titular">,
  modulo: string,
): Promise<boolean> {
  const { rows } = await sql`
    SELECT 1 FROM module_settings
     WHERE owner_id = ${titular} AND module = ${modulo} AND disabled
  `.execute(banco);
  return rows.length > 0;
}

/**
 * "Este módulo está ligado para esta pessoa?" (ADR 0095). O interruptor da operação vem primeiro e
 * vale mais; depois, a escolha dela. Com `alvo`, pergunta-se por um trabalho da fila: o que o
 * módulo declara que segue passa mesmo desativado.
 */
export async function exigirModuloLigado(
  interruptores: Pick<Interruptores, "exigirModulo"> | undefined,
  modulo: Pick<ModuloNoServidor, "id" | "nuncaDesliga" | "desativacao">,
  contexto: Pick<Contexto, "banco" | "titular"> & { fuso?: Fuso },
  alvo?: Alvo,
): Promise<void> {
  if (modulo.nuncaDesliga) return;
  await interruptores?.exigirModulo(modulo, contexto.fuso);
  if (!(await desativadoPelaPessoa(contexto, modulo.id))) return;
  const { desativacao } = modulo;
  if (alvo && desativacao?.desativavel && (await desativacao.segue?.(contexto, alvo))) return;
  throw new Desativado();
}
