import { inventarioDoServico } from "@app/servidor/inventario";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

it("declara no inventário cada tabela do banco com titular", async () => {
  const tabelas = await ambiente.comoAdmin<{ tabela: string }>(`
    SELECT n.nspname || '.' || c.relname AS tabela
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
    WHERE c.relkind IN ('r', 'p') AND a.attname = 'owner_id' AND NOT a.attisdropped
      AND n.nspname NOT LIKE 'pg\\_%' AND n.nspname NOT IN ('information_schema', 'recovery')
    ORDER BY 1
  `);
  const declaradas = new Set(
    [...inventarioDoServico, ...MODULOS.flatMap((modulo) => modulo.inventario)].map(
      ({ tabela }) => tabela,
    ),
  );
  expect(tabelas.map(({ tabela }) => tabela).filter((tabela) => !declaradas.has(tabela))).toEqual(
    [],
  );
});
