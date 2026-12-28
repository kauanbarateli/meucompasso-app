/**
 * Módulos sintéticos da fila. Sem nada do Vitest: o executor que o teste mata, em outro
 * processo, também os usa.
 */
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { z } from "zod";
import {
  type Comando,
  definirServidor,
  type Entidade,
  type LeitorDeConta,
  type Trabalho,
} from "../modulo.ts";

/** `test_effects` passa pelo comando; `test_marks` é escrita direta, sem chave que a segure. */
export const TABELAS_DA_FILA = `
  CREATE TABLE test_effects (
    owner_id uuid NOT NULL,
    id uuid NOT NULL,
    version integer NOT NULL,
    label text NOT NULL,
    changed_at timestamptz NOT NULL,
    changed_channel text NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  CREATE TABLE test_marks (owner_id uuid NOT NULL, target uuid NOT NULL);
  ALTER TABLE test_effects ENABLE ROW LEVEL SECURITY;
  ALTER TABLE test_marks ENABLE ROW LEVEL SECURITY;
  CREATE POLICY titular ON test_effects TO app_person
    USING (owner_id = (SELECT current_owner_id()))
    WITH CHECK (owner_id = (SELECT current_owner_id()));
  CREATE POLICY titular ON test_marks TO app_person
    USING (owner_id = (SELECT current_owner_id()))
    WITH CHECK (owner_id = (SELECT current_owner_id()));
  GRANT SELECT, INSERT, DELETE ON test_effects TO app_person;
  GRANT SELECT, INSERT ON test_marks TO app_person;
`;

const efeito: Entidade = {
  tipo: "efeito",
  async ler({ banco, titular }, id) {
    const linha = await banco
      .selectFrom("test_effects")
      .selectAll()
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { label: linha.label },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir({ banco, titular }, id, { versao, campos, agora, canal }) {
    await banco
      .insertInto("test_effects")
      .values({
        ...campos,
        owner_id: titular,
        id,
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  atualizar: () => Promise.reject(new Error("sem edição")),
  async remover({ banco, titular }, id) {
    await banco
      .deleteFrom("test_effects")
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
  },
};

const criarEfeito: Comando = {
  operacao: "criar",
  entidade: efeito,
  capacidade: "efeitos.escrever",
  campos: z.object({ label: z.string() }),
};

const excluirEfeito: Comando = {
  operacao: "excluir",
  entidade: efeito,
  capacidade: "efeitos.escrever",
};

export const contaDaFila: LeitorDeConta = {
  async ler(banco) {
    const linha = await banco.selectFrom("accounts").select("timezone").executeTakeFirst();
    return linha ? { fuso: linha.timezone } : null;
  },
};

export function moduloDaFila(id: string, trabalho: Trabalho, acompanha: string[] = []) {
  return definirServidor({
    id,
    comandos: { criarEfeito, excluirEfeito },
    consultas: {},
    acompanha,
    trabalho,
    inventario: [],
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
  });
}

/**
 * O efeito de referência: uma escrita direta e um comando. Os identificadores são novos a cada
 * execução, de propósito: uma segunda execução deixaria uma segunda linha.
 */
export const efeitoDeReferencia: Trabalho = {
  async gravar({ banco, titular }, alvo, acoes) {
    await sql`INSERT INTO test_marks (owner_id, target) VALUES (${titular}, ${alvo.id})`.execute(
      banco,
    );
    await acoes.comandar("criarEfeito", {
      entityId: crypto.randomUUID(),
      changes: { label: { next: alvo.tipo } },
    });
  },
};
