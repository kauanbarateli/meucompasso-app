import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { alteracaoDaCapa, capaDoPainel } from "../contrato.ts";

interface LinhaDaCapa {
  owner_id: Id;
  version: number;
  panel_cover_id: string | null;
  panel_focus_x: number;
  panel_focus_y: number;
  changed_at: Date;
  changed_channel: "web" | "mac" | "timbro" | "assistente" | "agente" | "trabalho";
}
export async function lerCapa({ banco, titular }: Contexto) {
  const { rows } =
    await sql<LinhaDaCapa>`SELECT owner_id, version, panel_cover_id, panel_focus_x, panel_focus_y, changed_at, changed_channel FROM account_profiles WHERE owner_id = ${titular}`.execute(
      banco,
    );
  return rows[0];
}
export function montarCapa(linha: LinhaDaCapa | undefined) {
  return linha
    ? {
        id: linha.owner_id,
        version: linha.version,
        cover: {
          image_id: linha.panel_cover_id,
          focus_x: linha.panel_focus_x,
          focus_y: linha.panel_focus_y,
        },
      }
    : null;
}
const entidade: Entidade = {
  tipo: "capaDoPainel",
  async ler(contexto, id) {
    if (id !== contexto.titular) return null;
    const linha = await lerCapa(contexto);
    const capa = montarCapa(linha);
    if (!linha || !capa) return null;
    return {
      versao: linha.version,
      campos: { cover: capa.cover },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir() {
    throw new Error("A capa pertence à conta existente.");
  },
  async atualizar({ banco, titular }, id, { versao, campos, agora, canal }) {
    if (id !== titular) throw new Error("Conta diferente.");
    const capa = capaDoPainel.parse(campos.cover);
    await sql`UPDATE account_profiles SET panel_cover_id = ${capa.image_id}, panel_focus_x = ${capa.focus_x}, panel_focus_y = ${capa.focus_y}, version = ${versao}, changed_at = ${agora}, changed_channel = ${canal} WHERE owner_id = ${titular}`.execute(
      banco,
    );
  },
  async remover() {
    throw new Error("A capa sai com a conta.");
  },
};
export const alterarCapaDoPainel: ComandoComImpedimento = {
  operacao: "editar",
  entidade,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  campos: alteracaoDaCapa,
  sigilosos: ["cover"],
  async impedimento({ banco, titular }, _id, campos) {
    const capa = capaDoPainel.parse(campos.cover);
    if (!capa.image_id) return null;
    const resultado =
      await sql`SELECT id FROM stored_objects WHERE owner_id = ${titular} AND id = ${capa.image_id} AND purpose = 'capa_painel' AND current_version_id IS NOT NULL`.execute(
        banco,
      );
    return resultado.rows.length
      ? null
      : { code: "capa_indisponivel", message: "Esta imagem ainda não está pronta." };
  },
};
