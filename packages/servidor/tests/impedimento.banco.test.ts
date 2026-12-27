import type { Id } from "@app/base/identificadores";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { type Ambiente, abrirAmbiente, type Pessoa } from "../../testes/ambiente.ts";
import type { Campos, Contexto } from "../modulo.ts";
import { anotacoes, contaDeTeste, novaAnotacao } from "./apoio.ts";

const impedimento = async ({ banco, titular }: Contexto, _id: Id, campos: Campos) => {
  const existente = await banco
    .selectFrom("test_notes")
    .select("id")
    .where("owner_id", "=", titular)
    .executeTakeFirst();
  return campos.label === "negar" || existente
    ? { code: "impedido", message: "Não pode agora." }
    : null;
};
const modulo = {
  ...anotacoes,
  comandos: {
    ...anotacoes.comandos,
    criarAnotacao: { ...anotacoes.comandos.criarAnotacao, impedimento },
    excluirAnotacao: {
      ...anotacoes.comandos.excluirAnotacao,
      impedimento: async (_contexto: Contexto, _id: Id, campos: Campos) =>
        Object.keys(campos).length === 0 ? { code: "impedido", message: "Não pode agora." } : null,
    },
  },
};
let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [modulo], conta: contaDeTeste });
  await ambiente.comoAdmin(`CREATE TABLE test_notes (
    owner_id uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL,
    label text NOT NULL, secret text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL,
    changed_channel text NOT NULL, PRIMARY KEY (owner_id, id));
    ALTER TABLE test_notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY titular ON test_notes TO app_person USING (owner_id = (SELECT current_owner_id()))
      WITH CHECK (owner_id = (SELECT current_owner_id()));
    GRANT SELECT, INSERT, UPDATE, DELETE ON test_notes TO app_person;`);
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

it("recusa criação com recibo repetível e aceita o mesmo identificador em nova operação", async () => {
  const id = ambiente.novoId();
  const pedido = a.envelope("criarAnotacao", { entity_id: id, ...novaAnotacao("negar") });
  const recusado = await a.enviar(pedido);
  expect(recusado.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "impedido",
    change_number: null,
  });
  expect((await a.enviar(pedido)).corpo.receipt).toEqual(recusado.corpo.receipt);
  const aceito = await a.comando("criarAnotacao", { entity_id: id, ...novaAnotacao("aceitar") });
  expect(aceito.corpo.receipt).toMatchObject({ result: "applied", change_number: 1 });
});

it("recusa exclusão após conferir a versão e preserva o registro", async () => {
  const id = ambiente.novoId();
  await a.comando("criarAnotacao", { entity_id: id, ...novaAnotacao("aceitar") });
  const resposta = await a.comando("excluirAnotacao", { entity_id: id, observed_version: 1 });
  expect(resposta.corpo.receipt).toMatchObject({
    result: "rejected",
    code: "impedido",
    change_number: null,
  });
  expect((await a.consulta("listaDeAnotacoes")).corpo.data.anotacoes).toEqual(["aceitar"]);
});

it("serializa duas criações concorrentes e isola a conta B", async () => {
  const b = await ambiente.pessoa();
  const respostas = await Promise.all([
    a.comando("criarAnotacao", novaAnotacao("primeira")),
    a.comando("criarAnotacao", novaAnotacao("segunda")),
  ]);
  expect(respostas.map((r) => r.corpo.receipt.result).sort()).toEqual(["applied", "rejected"]);
  expect((await b.comando("criarAnotacao", novaAnotacao("outra conta"))).corpo.receipt.result).toBe(
    "applied",
  );
});
