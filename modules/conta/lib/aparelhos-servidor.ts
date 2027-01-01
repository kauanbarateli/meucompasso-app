/**
 * Os aparelhos com o app instalado (MS-60): o que Ajustes lista e o corte dos outros. O agente
 * também é um aparelho, mas tem a própria lista. O navegador não é, e não aparece.
 */
import { AGENTES, DIAS_SEM_CONTATO } from "@app/servidor/identidade";
import type { ComandoComImpedimento, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { semEntrada } from "../contrato.ts";

const AGENTES_DE_FORA = Object.keys(AGENTES);

export interface AparelhoConectado {
  id: string;
  client_id: string;
  name: string;
  app_version: string;
  created_at: Date;
  last_contact_at: Date;
  access_expired: boolean;
  current: boolean;
}

export const aparelhosDaConta: Consulta<object, AparelhoConectado[]> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.ler",
  entrada: semEntrada,
  async carregar({ banco, agora, aparelho }) {
    const { rows } = await sql<AparelhoConectado>`
      SELECT d.id, d.client_id, d.name, d.app_version, d.created_at, d.last_contact_at,
        d.last_contact_at <= ${agora}::timestamptz - make_interval(days => ${DIAS_SEM_CONTATO}) AS access_expired,
        COALESCE(d.client_id = ${aparelho?.cliente ?? null} AND d.id = ${aparelho?.id ?? null}, false) AS current
      FROM current_devices() d
      WHERE d.ended_at IS NULL AND NOT d.client_id = ANY(${AGENTES_DE_FORA}::text[])
      ORDER BY current DESC, d.created_at, d.client_id, d.id
    `.execute(banco);
    return rows;
  },
  montar: (devices) => ({ devices }),
};

/** Todos os da lista, menos o que pede. Pelo navegador, que não está nela, saem todos. */
const outros = ({ aparelho }: Contexto) => sql`
  FROM current_devices() d
  WHERE d.ended_at IS NULL AND NOT d.client_id = ANY(${AGENTES_DE_FORA}::text[])
    AND NOT COALESCE(d.client_id = ${aparelho?.cliente ?? null} AND d.id = ${aparelho?.id ?? null}, false)
`;

const NENHUM_OUTRO = "Não há outro aparelho conectado.";

const desconexao: Entidade = {
  tipo: "encerramentoDeAparelhos",
  ler: async () => null,
  async inserir(contexto) {
    const { rows } = await sql<{ ended: boolean }>`
      SELECT public.end_current_device(d.client_id, d.id) AS ended ${outros(contexto)}
    `.execute(contexto.banco);
    if (!rows.some(({ ended }) => ended)) throw new Error(NENHUM_OUTRO);
  },
  atualizar: async () => {
    throw new Error("Operação indisponível.");
  },
  remover: async () => {
    throw new Error("Operação indisponível.");
  },
};

export const desconectarOutrosAparelhos: ComandoComImpedimento = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  operacao: "criar",
  entidade: desconexao,
  campos: z.strictObject({}),
  async impedimento(contexto) {
    const { rows } = await sql`SELECT 1 ${outros(contexto)} LIMIT 1`.execute(contexto.banco);
    return rows.length ? null : { code: "nao_encontrado", message: NENHUM_OUTRO };
  },
};
