/**
 * Quem grava também pode anotar no diário, como a desconexão que leva os eventos junto: o número
 * do comando vem depois dos que já saíram, e a numeração segue sem buraco.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, abrirAmbiente } from "../../testes/ambiente.ts";
import { anotarNoDiario } from "../modulo.ts";
import { anotacoes, contaDeTeste, novaAnotacao } from "./apoio.ts";

const { editarAnotacao } = anotacoes.comandos;
const comEco = {
  ...anotacoes,
  comandos: {
    ...anotacoes.comandos,
    editarAnotacao: {
      ...editarAnotacao,
      entidade: {
        ...editarAnotacao.entidade,
        async atualizar(
          ...[contexto, id, alteracao]: Parameters<typeof editarAnotacao.entidade.atualizar>
        ) {
          await editarAnotacao.entidade.atualizar(contexto, id, alteracao);
          await anotarNoDiario(contexto, [
            { tipo: "eco", id, versao: 1 },
            { tipo: "eco", id, versao: 2 },
          ]);
        },
      },
    },
  },
};

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [comEco], conta: contaDeTeste });
  await ambiente.comoAdmin(`CREATE TABLE test_notes (
    owner_id uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL,
    label text NOT NULL, secret text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL,
    changed_channel text NOT NULL, PRIMARY KEY (owner_id, id));
    ALTER TABLE test_notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY titular ON test_notes TO app_person USING (owner_id = (SELECT current_owner_id()))
      WITH CHECK (owner_id = (SELECT current_owner_id()));
    GRANT SELECT, INSERT, UPDATE, DELETE ON test_notes TO app_person;`);
});
afterAll(() => ambiente?.fechar());

it("aplica o comando que anota no diário enquanto grava", async () => {
  const pessoa = await ambiente.pessoa();
  const id = ambiente.novoId();
  await pessoa.comando("criarAnotacao", { entity_id: id, ...novaAnotacao("primeira") });

  const editada = await pessoa.comando("editarAnotacao", {
    entity_id: id,
    observed_version: 1,
    changes: { label: { seen: "primeira", next: "segunda" } },
  });
  expect(editada.corpo.receipt).toMatchObject({ result: "applied", change_number: 4 });

  const depois = await pessoa.comando("criarAnotacao", novaAnotacao("outra"));
  expect(depois.corpo.receipt).toMatchObject({ result: "applied", change_number: 5 });

  const diario = await ambiente.comoAdmin<{ change_number: string; entity_type: string }>(
    "SELECT change_number, entity_type FROM change_log WHERE owner_id = $1 ORDER BY change_number",
    [pessoa.titular],
  );
  expect(diario.map((linha) => [Number(linha.change_number), linha.entity_type])).toEqual([
    [1, "anotacao"],
    [2, "eco"],
    [3, "eco"],
    [4, "anotacao"],
    [5, "anotacao"],
  ]);
});
