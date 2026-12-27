/**
 * Os agentes de fora conectados à conta (MC26-01, ADR 0125): o que cada um pode ver, o último
 * uso e a revogação. O agente é um aparelho; a lista e o corte são os dos aparelhos.
 */
import { AGENTES, DIAS_SEM_CONTATO } from "@app/servidor/identidade";
import type { ComandoComImpedimento, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { semEntrada } from "../contrato.ts";

const CLIENTES = Object.keys(AGENTES);

export interface AgenteConectado {
  id: string;
  client_id: string;
  name: string;
  created_at: Date;
  last_contact_at: Date;
  access_expired: boolean;
  capabilities: string[];
}

export const agentesConectados: Consulta<object, AgenteConectado[]> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.ler",
  entrada: semEntrada,
  async carregar({ banco, agora }) {
    const { rows } = await sql<AgenteConectado>`
      SELECT d.id, d.client_id, d.name, d.created_at, d.last_contact_at,
        d.last_contact_at <= ${agora}::timestamptz - make_interval(days => ${DIAS_SEM_CONTATO}) AS access_expired,
        ARRAY(SELECT p.capability FROM current_agent_capabilities() p
               WHERE p.client_id = d.client_id ORDER BY 1) AS capabilities
      FROM current_devices() d
      WHERE d.client_id = ANY(${CLIENTES}::text[]) AND d.ended_at IS NULL
      ORDER BY d.created_at, d.client_id
    `.execute(banco);
    return rows;
  },
  montar: (agents) => ({ agents }),
};

const pedido = z.strictObject({ client_id: z.enum(CLIENTES as [string, ...string[]]) });

/** O que sai junto com o acesso, na mesma transação. `acesso` é o aparelho do agente. */
export type AoEncerrarAgente = (contexto: Contexto, acesso: string) => Promise<unknown>;

/**
 * Vale no pedido seguinte: o acesso já emitido deixa de ser aceito. O que mais sai com ele quem
 * monta diz, para a Conta não conhecer o módulo das propostas.
 */
export function criarEncerrarAgente(aoEncerrar?: AoEncerrarAgente): ComandoComImpedimento {
  const revogacao: Entidade = {
    tipo: "encerramentoDeAgente",
    ler: async () => null,
    async inserir(contexto, _id, { campos }) {
      const { client_id } = pedido.parse(campos);
      const { rows } = await sql<{ id: string; ended: boolean }>`
        SELECT d.id, public.end_current_device(${client_id}, d.id) AS ended
          FROM current_devices() d WHERE d.client_id = ${client_id} AND d.ended_at IS NULL
      `.execute(contexto.banco);
      if (!rows.some(({ ended }) => ended)) throw new Error("O agente já foi desconectado.");
      for (const { id } of rows) await aoEncerrar?.(contexto, id);
    },
    atualizar: async () => {
      throw new Error("Operação indisponível.");
    },
    remover: async () => {
      throw new Error("Operação indisponível.");
    },
  };
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.escrever",
    operacao: "criar",
    entidade: revogacao,
    campos: pedido,
    async impedimento({ banco }, _id, campos) {
      const { client_id } = pedido.parse(campos);
      const { rows } = await sql`
        SELECT 1 FROM current_devices() WHERE client_id = ${client_id} AND ended_at IS NULL
      `.execute(banco);
      return rows.length ? null : { code: "nao_encontrado", message: "Agente não encontrado." };
    },
  };
}
