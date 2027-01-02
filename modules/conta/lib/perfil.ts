import { instante } from "@app/base/tempo";
import type { ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { alteracaoDoPerfil } from "../contrato.ts";
import type { EscolhaDoTopo } from "../dominio.ts";
import { apagarImagens } from "./imagens.ts";

interface LinhaDoPerfil {
  owner_id: string;
  version: number;
  name: string;
  preferred_name: string | null;
  email: string | null;
  fuso: string;
  photo_id: string | null;
  panel_cover_choice: EscolhaDoTopo | null;
  panel_cover_id: string | null;
  panel_focus_x: number;
  panel_focus_y: number;
  links: unknown;
  changed_at: Date;
  changed_channel: "web" | "mac" | "timbro" | "assistente" | "agente" | "trabalho";
}

export async function lerPerfil({
  banco,
  titular,
}: Pick<Contexto, "banco" | "titular">): Promise<LinhaDoPerfil | undefined> {
  const { rows } = await sql<LinhaDoPerfil>`
    SELECT p.owner_id, p.version, COALESCE(p.display_name, i.name) AS name, p.preferred_name,
      i.email, a.timezone AS fuso, p.photo_id,
      CASE WHEN p.panel_cover_choice = 'gravura_1' THEN COALESCE(p.panel_cover_scene, p.panel_cover_choice)
        ELSE p.panel_cover_choice END AS panel_cover_choice, p.panel_cover_id, p.panel_focus_x, p.panel_focus_y, p.links, p.changed_at, p.changed_channel
    FROM account_profiles p JOIN accounts a ON a.owner_id = p.owner_id
    CROSS JOIN current_owner_profile() i
    WHERE p.owner_id = ${titular}
  `.execute(banco);
  return rows[0];
}

const perfil: Entidade = {
  tipo: "perfilDaConta",
  async ler(contexto, id) {
    if (id !== contexto.titular) return null;
    const linha = await lerPerfil(contexto);
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: {
        name: linha.name,
        preferred_name: linha.preferred_name,
        photo_id: linha.photo_id,
        links: linha.links,
      },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir() {
    throw new Error("O perfil nasce com a conta.");
  },
  async atualizar({ banco, titular }, id, { versao, campos, agora, canal }) {
    if (id !== titular) throw new Error("Perfil indisponível.");
    if (Object.hasOwn(campos, "name")) {
      await sql`UPDATE account_profiles SET display_name = ${campos.name} WHERE owner_id = ${titular}`.execute(
        banco,
      );
    }
    if (Object.hasOwn(campos, "preferred_name")) {
      await sql`UPDATE account_profiles SET preferred_name = ${campos.preferred_name} WHERE owner_id = ${titular}`.execute(
        banco,
      );
    }
    if (Object.hasOwn(campos, "photo_id")) {
      const foto = campos.photo_id as string | null;
      const anterior = (await lerPerfil({ banco, titular }))?.photo_id ?? null;
      await sql`UPDATE account_profiles SET photo_id = ${foto} WHERE owner_id = ${titular}`.execute(
        banco,
      );
      if (foto !== anterior) await apagarImagens({ banco, titular }, "foto_perfil", foto);
    }
    if (Object.hasOwn(campos, "links")) {
      await sql`UPDATE account_profiles SET links = ${JSON.stringify(campos.links)}::jsonb WHERE owner_id = ${titular}`.execute(
        banco,
      );
    }
    await sql`UPDATE account_profiles SET version = ${versao}, changed_at = ${agora}, changed_channel = ${canal}
      WHERE owner_id = ${titular}`.execute(banco);
  },
  async remover() {
    throw new Error("O perfil sai com a conta.");
  },
};

export const editarPerfil: ComandoComImpedimento = {
  operacao: "editar",
  entidade: perfil,
  soNoAplicativo: true,
  campos: alteracaoDoPerfil,
  sigilosos: ["name", "preferred_name", "photo_id", "links"],
  async impedimento({ banco, titular }, _id, campos) {
    if (typeof campos.photo_id !== "string") return null;
    const resultado = await sql`
      SELECT id FROM stored_objects WHERE owner_id = ${titular} AND id = ${campos.photo_id}
        AND purpose = 'foto_perfil' AND current_version_id IS NOT NULL
    `.execute(banco);
    return resultado.rows.length
      ? null
      : { code: "foto_indisponivel", message: "Esta foto ainda não está pronta." };
  },
};
