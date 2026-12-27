import { DIAS_SEM_CONTATO } from "@app/servidor/identidade";
import type { ComandoComImpedimento, Consulta, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";

const cliente = "timbro";
const pedido = z.strictObject({ device_id: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

const desligamento: Entidade = {
  tipo: "encerramentoDeTranscricao",
  ler: async () => null,
  async inserir({ banco }, _id, { campos }) {
    const entrada = pedido.parse(campos);
    const { rows } = await sql<{ ended: boolean }>`
      SELECT public.end_current_device(${cliente}, ${entrada.device_id}) AS ended
    `.execute(banco);
    if (!rows[0]?.ended) throw new Error("O aparelho já foi encerrado.");
  },
  atualizar: async () => {
    throw new Error("Operação indisponível.");
  },
  remover: async () => {
    throw new Error("Operação indisponível.");
  },
};

export const encerrarConexaoDeTranscricao: ComandoComImpedimento = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  operacao: "criar",
  entidade: desligamento,
  campos: pedido,
  async impedimento({ banco }, _id, campos) {
    const { device_id } = pedido.parse(campos);
    const { rows } = await sql<{ id: string }>`
      SELECT id FROM current_devices()
      WHERE client_id = ${cliente} AND id = ${device_id} AND ended_at IS NULL
    `.execute(banco);
    return rows.length ? null : { code: "nao_encontrado", message: "Conexão não encontrada." };
  },
};

export const conexoesDeTranscricao: Consulta<object, unknown> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.ler",
  entrada: z.strictObject({}),
  async carregar({ banco, titular, agora }) {
    const { rows } = await sql`
      SELECT d.id, d.name, d.app_version, d.last_contact_at,
        d.last_contact_at <= ${agora}::timestamptz - make_interval(days => ${DIAS_SEM_CONTATO}) AS access_expired,
        (SELECT max(received_at) FROM meeting_delivery_keys
         WHERE owner_id = ${titular} AND client_id = ${cliente}) AS last_received_at
      FROM current_devices() d WHERE d.client_id = ${cliente} AND d.ended_at IS NULL
      ORDER BY d.created_at, d.id
    `.execute(banco);
    return rows;
  },
  montar: (devices) => ({ devices }),
};
