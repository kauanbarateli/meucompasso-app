/**
 * Um módulo que só existe nos testes: uma anotação com um campo sigiloso. O serviço é
 * exercitado sem conhecer módulo nenhum do produto.
 */
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { z } from "zod";
import { type Ambiente, abrirAmbiente, type ContaNoAmbiente } from "../../testes/ambiente.ts";
import { type Comando, type Consulta, definirServidor, type Entidade } from "../modulo.ts";

const entidadeDeTeste = (tipo: string, tabela: string): Entidade => ({
  tipo,
  async ler({ banco, titular }, id) {
    const linha = await banco
      .selectFrom(tabela)
      .selectAll()
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: { label: linha.label, secret: linha.secret },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir({ banco, titular }, id, { versao, campos, agora, canal }) {
    const values = {
      ...campos,
      owner_id: titular,
      id,
      version: versao,
      changed_at: agora,
      changed_channel: canal,
    };
    await banco.insertInto(tabela).values(values).execute();
  },
  async atualizar({ banco, titular }, id, { versao, campos, agora, canal }) {
    await banco
      .updateTable(tabela)
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
  },
  async remover({ banco, titular }, id) {
    await banco.deleteFrom(tabela).where("owner_id", "=", titular).where("id", "=", id).execute();
  },
});

const anotacao = entidadeDeTeste("anotacao", "test_notes");

const comum = { entidade: anotacao, capacidade: "anotacoes.escrever", sigilosos: ["secret"] };
const criarAnotacao: Comando = {
  ...comum,
  operacao: "criar",
  campos: z.object({ label: z.string(), secret: z.string().max(100).default("") }),
};
const editarAnotacao: Comando = {
  ...comum,
  operacao: "editar",
  campos: z.object({ label: z.string(), secret: z.string().max(100) }).partial(),
};
const excluirAnotacao: Comando = {
  operacao: "excluir",
  entidade: anotacao,
  capacidade: "anotacoes.escrever",
};
const listaDeAnotacoes: Consulta<object, { label: string }[]> = {
  capacidade: "anotacoes.ler",
  entrada: z.object({}),
  carregar: ({ banco, titular }) =>
    banco
      .selectFrom("test_notes")
      .select("label")
      .where("owner_id", "=", titular)
      .orderBy("id")
      .execute(),
  montar: (linhas) => ({ anotacoes: linhas.map((linha) => linha.label) }),
};

export const anotacoes = definirServidor({
  id: "anotacoes",
  comandos: { criarAnotacao, editarAnotacao, excluirAnotacao },
  consultas: { listaDeAnotacoes },
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});

/** Um segundo tipo de registro, com o mesmo formato. */
const rascunho = entidadeDeTeste("rascunho", "test_drafts");

export const rascunhos = definirServidor({
  id: "rascunhos",
  comandos: {
    criarRascunho: { ...criarAnotacao, entidade: rascunho },
    editarRascunho: { ...editarAnotacao, entidade: rascunho },
  },
  consultas: {},
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});

/** Um módulo interessado, para provar que o trabalho nasce junto com a mudança. */
export const interessado = definirServidor({
  id: "interessado",
  comandos: {},
  consultas: {},
  acompanha: ["anotacao"],
  inventario: [],
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
});

export const contaDeTeste: ContaNoAmbiente = {
  async ler(banco) {
    const linha = await banco.selectFrom("accounts").select("timezone").executeTakeFirst();
    return linha ? { fuso: linha.timezone } : null;
  },
  async criar(banco, { titular, fuso }, agora) {
    await sql`INSERT INTO accounts (owner_id, timezone, created_at) VALUES (${titular}, ${fuso}, ${agora})`.execute(
      banco,
    );
  },
};

const tabela = (nome: string) => `
  CREATE TABLE ${nome} (
    owner_id uuid NOT NULL,
    id uuid NOT NULL,
    version integer NOT NULL,
    label text NOT NULL,
    secret text NOT NULL DEFAULT '',
    changed_at timestamptz NOT NULL,
    changed_channel text NOT NULL,
    PRIMARY KEY (owner_id, id)
  );
  ALTER TABLE ${nome} ENABLE ROW LEVEL SECURITY;
  CREATE POLICY titular ON ${nome} TO app_person
    USING (owner_id = (SELECT current_owner_id()))
    WITH CHECK (owner_id = (SELECT current_owner_id()));
  GRANT SELECT, INSERT, UPDATE, DELETE ON ${nome} TO app_person;
`;

export async function abrirAnotacoes(): Promise<Ambiente> {
  const ambiente = await abrirAmbiente({
    modulos: [anotacoes, interessado, rascunhos],
    conta: contaDeTeste,
    capacidadesDosAplicativos: [{ nome: "anotacoes.ler", texto: "Ver anotações" }],
  });
  await ambiente.comoAdmin(tabela("test_notes") + tabela("test_drafts"));
  return ambiente;
}

export const novaAnotacao = (label: string, secret = "") => ({
  changes: { label: { next: label }, secret: { next: secret } },
});
