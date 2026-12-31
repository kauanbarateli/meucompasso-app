import type { ParteDosDadosDaConta } from "@app/servidor/modulo";
import { sql } from "kysely";

interface AparelhoDaCopia {
  client_id: string;
  name: string;
  app_version: string;
  created_at: Date;
  last_contact_at: Date;
  ended_at: Date | null;
}

export const aparelhosNaCopia: ParteDosDadosDaConta<AparelhoDaCopia> = {
  tipo: "aparelhos",
  leitura: {
    titulo: "Aparelhos",
    arquivo: "aparelhos",
    campos: {
      name: { rotulo: "Nome do aparelho" },
      client_id: {
        rotulo: "Aplicativo",
        codigos: ["app-mac", "timbro", "agente-claude-code", "agente-codex"],
        valores: {
          "app-mac": "Aplicativo para Mac",
          timbro: "Timbro",
          "agente-claude-code": "Claude Code",
          "agente-codex": "Codex",
        },
      },
      app_version: { rotulo: "Versão do aplicativo" },
      created_at: { rotulo: "Primeira entrada", formato: "instante" },
      last_contact_at: { rotulo: "Último contato", formato: "instante" },
      ended_at: { rotulo: "Acesso encerrado em", formato: "instante" },
    },
  },
  async contar({ banco }) {
    const { rows } = await sql<{ total: string }>`
      SELECT count(*) AS total FROM current_devices()`.execute(banco);
    return Number(rows[0]?.total);
  },
  async ler({ banco }, depois, limite) {
    const [cliente, aparelho] = depois ? (JSON.parse(depois) as [string, string]) : ["", ""];
    const { rows } = await sql<AparelhoDaCopia & { id: string }>`
      SELECT client_id, id, name, app_version, created_at, last_contact_at, ended_at
      FROM current_devices()
      WHERE (client_id, id) > (${cliente}, ${aparelho})
      ORDER BY client_id, id LIMIT ${limite + 1}
    `.execute(banco);
    const haMais = rows.length > limite;
    if (haMais) rows.pop();
    const ultima = rows.at(-1);
    return {
      linhas: rows.map(({ id: _id, ...linha }) => linha),
      depois: haMais && ultima ? JSON.stringify([ultima.client_id, ultima.id]) : null,
    };
  },
};
