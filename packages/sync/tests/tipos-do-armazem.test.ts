import { estadoVazio, transacaoSobre } from "@app/sync/armazem";
import { expect, it } from "vitest";

it("separa registros de tipos diferentes com o mesmo identificador", () => {
  const tx = transacaoSobre(estadoVazio());
  const entity_id = "01990000-0000-7000-8000-000000000001";
  tx.gravar({ type: "primeiro", entity_id, version: 1, fields: { nome: "A" } });
  tx.gravar({ type: "segundo", entity_id, version: 1, fields: { nome: "B" } });
  expect(tx.registros()).toHaveLength(2);
  expect(tx.registro(entity_id, "primeiro")?.fields.nome).toBe("A");
  expect(tx.registro(entity_id, "segundo")?.fields.nome).toBe("B");
  tx.apagar(entity_id, "primeiro");
  expect(tx.registros()).toMatchObject([{ type: "segundo", fields: { nome: "B" } }]);
});
