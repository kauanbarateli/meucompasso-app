import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { categoriasGoogle, filtroGoogle } from "../contrato.ts";

type Gravada = {
  version: number;
  own_visible: boolean;
  hidden_connections: string[];
  categories: unknown;
  changed_at: Date;
  changed_channel: "web" | "mac" | "agente" | "timbro" | "assistente" | "trabalho";
};

async function gravada({ banco, titular }: Contexto) {
  return (
    (
      await sql<Gravada>`SELECT version, own_visible, hidden_connections, categories, changed_at, changed_channel
    FROM agenda_google_preferences WHERE owner_id=${titular}::uuid`.execute(banco)
    ).rows[0] ?? null
  );
}

export async function preferenciasGoogle(contexto: Contexto) {
  const linha = await gravada(contexto);
  return {
    version: linha?.version ?? 1,
    filter: filtroGoogle.parse({
      own_visible: linha?.own_visible ?? true,
      hidden_connections: linha?.hidden_connections ?? [],
    }),
    categories: categoriasGoogle.parse(linha?.categories ?? {}),
  };
}

export const preferenciaGoogle: Entidade = {
  tipo: "preferencia_agenda_google",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await gravada(contexto);
    const atual = await preferenciasGoogle(contexto);
    return {
      versao: atual.version,
      campos: { filter: atual.filter, category_change: null },
      alteradoEm: linha ? instante(linha.changed_at.toISOString()) : contexto.agora,
      canal: linha?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("A preferência já existe para toda conta.");
  },
  async atualizar(contexto, _id, { versao, campos, agora, canal }) {
    const atual = await preferenciasGoogle(contexto);
    const filtro = filtroGoogle.parse(campos.filter ?? atual.filter);
    const mudanca = campos.category_change as { key: string; category: string } | undefined;
    const categorias = categoriasGoogle.parse(
      mudanca ? { ...atual.categories, [mudanca.key]: mudanca.category } : atual.categories,
    );
    await sql`INSERT INTO agenda_google_preferences (owner_id,version,own_visible,hidden_connections,categories,changed_at,changed_channel)
      VALUES (${contexto.titular}::uuid,${versao},${filtro.own_visible},${filtro.hidden_connections}::uuid[],${JSON.stringify(categorias)}::jsonb,${agora}::timestamptz,${canal})
      ON CONFLICT (owner_id) DO UPDATE SET version=excluded.version, own_visible=excluded.own_visible,
      hidden_connections=excluded.hidden_connections, categories=excluded.categories, changed_at=excluded.changed_at, changed_channel=excluded.changed_channel`.execute(
      contexto.banco,
    );
  },
  async remover() {
    throw new Error("A preferência não se exclui separadamente.");
  },
};

export async function excluirPreferenciasGoogle({ banco, titular }: Contexto) {
  await sql`DELETE FROM agenda_google_preferences WHERE owner_id=${titular}::uuid`.execute(banco);
}
