import {
  consultarArquivosParaExportacao,
  consultarChavesParaExclusao,
  consultarChavesParaLimpeza,
} from "@app/servidor/arquivos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

async function semear(pessoa: Pessoa) {
  const objeto = ambiente.novoId();
  const versao = ambiente.novoId();
  return ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
    await sql`INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at)
      VALUES (${pessoa.titular},${objeto},'exemplo','sintetico.pdf',now())`.execute(banco);
    const chaves = await sql<{
      storage_key: string;
      kind: string;
    }>`INSERT INTO stored_keys (owner_id,object_id,version_id,kind)
      VALUES (${pessoa.titular},${objeto},${versao},'arrival'),(${pessoa.titular},${objeto},${versao},'final') RETURNING storage_key, kind`.execute(
      banco,
    );
    const chegada = chaves.rows.find((k) => k.kind === "arrival")?.storage_key;
    const final = chaves.rows.find((k) => k.kind === "final")?.storage_key;
    if (!chegada || !final) throw new Error("Chaves ausentes.");
    await sql`INSERT INTO stored_versions (owner_id,id,object_id,sequence,operation_id,original_name,arrival_key,declared_size,declared_sha256,created_at,expires_at)
      VALUES (${pessoa.titular},${versao},${objeto},1,${ambiente.novoId()},'sintetico.pdf',${chegada},1,${Buffer.alloc(32)},now(),now()+interval '15 minutes')`.execute(
      banco,
    );
    await sql`UPDATE stored_versions SET status='ready', final_key=${final}, stored_size=1,stored_sha256=${Buffer.alloc(32)},media_type='application/pdf',finished_at=now()
      WHERE owner_id=${pessoa.titular} AND id=${versao}`.execute(banco);
    await sql`UPDATE stored_objects SET current_version_id=${versao},current_key=${final},current_sequence=1
      WHERE owner_id=${pessoa.titular} AND id=${objeto}`.execute(banco);
    return { objeto, versao, chegada, final };
  });
}

it("as consultas de exportação e exclusão só alcançam chaves do titular", async () => {
  const deA = await semear(a);
  const deB = await semear(b);
  const exportados = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    consultarArquivosParaExportacao(banco, a.titular),
  );
  const exclusao = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    consultarChavesParaExclusao(banco, a.titular),
  );
  expect(exportados).toEqual([
    expect.objectContaining({ id: deA.objeto, version_id: deA.versao, storage_key: deA.final }),
  ]);
  expect(new Set(exclusao.map((x) => x.storage_key))).toEqual(new Set([deA.chegada, deA.final]));
  expect(JSON.stringify([exportados, exclusao])).not.toContain(deB.final);
  expect(
    await ambiente.banco.comoPessoa(b.titular, (banco) =>
      consultarChavesParaExclusao(banco, a.titular),
    ),
  ).toEqual([]);
});

it("a consulta de limpeza respeita também o prazo mínimo", async () => {
  const arquivo = await semear(a);
  await ambiente.comoAdmin(
    `UPDATE storage_private.removal_queue SET remove_after=now()-interval '1 hour', not_before=now()+interval '1 hour' WHERE storage_key=$1`,
    [arquivo.chegada],
  );
  const corte = new Date("2100-01-01T00:00:00Z");
  expect(
    (await consultarChavesParaLimpeza(ambiente.banco, corte)).map((x) => x.storage_key),
  ).not.toContain(arquivo.chegada);
  await ambiente.comoAdmin(
    `UPDATE storage_private.removal_queue SET not_before=now()-interval '1 second' WHERE storage_key=$1`,
    [arquivo.chegada],
  );
  const vencidas = await consultarChavesParaLimpeza(ambiente.banco, corte);
  expect(vencidas).toContainEqual(expect.objectContaining({ storage_key: arquivo.chegada }));
});

it("a consulta de exportação inclui as versões anteriores ainda guardadas", async () => {
  const primeira = await semear(a);
  const segunda = ambiente.novoId();
  await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    const chaves = await sql<{
      storage_key: string;
      kind: string;
    }>`INSERT INTO stored_keys (owner_id,object_id,version_id,kind)
      VALUES (${a.titular},${primeira.objeto},${segunda},'arrival'),(${a.titular},${primeira.objeto},${segunda},'final') RETURNING storage_key, kind`.execute(
      banco,
    );
    const chegada = chaves.rows.find((k) => k.kind === "arrival")?.storage_key;
    const final = chaves.rows.find((k) => k.kind === "final")?.storage_key;
    if (!chegada || !final) throw new Error("Chaves ausentes.");
    await sql`INSERT INTO stored_versions (owner_id,id,object_id,sequence,operation_id,original_name,arrival_key,declared_size,declared_sha256,created_at,expires_at)
      VALUES (${a.titular},${segunda},${primeira.objeto},2,${ambiente.novoId()},'nova.pdf',${chegada},1,${Buffer.alloc(32)},now(),now()+interval '15 minutes')`.execute(
      banco,
    );
    await sql`UPDATE stored_versions SET status='ready',final_key=${final},stored_size=1,stored_sha256=${Buffer.alloc(32)},media_type='application/pdf',finished_at=now()
      WHERE owner_id=${a.titular} AND id=${segunda}`.execute(banco);
    await sql`UPDATE stored_objects SET current_version_id=${segunda},current_key=${final},current_sequence=2
      WHERE owner_id=${a.titular} AND id=${primeira.objeto}`.execute(banco);
  });
  const registros = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    consultarArquivosParaExportacao(banco, a.titular),
  );
  expect(registros.filter((r) => r.id === primeira.objeto).map((r) => r.version_id)).toEqual([
    primeira.versao,
    segunda,
  ]);
  expect(registros.filter((r) => r.id === primeira.objeto)).toMatchObject([
    { version_id: primeira.versao, is_current: false, availability: "unverified" },
    { version_id: segunda, is_current: true, availability: "current" },
  ]);
});

it("a fila de remoção tem índice pela data de vencimento", async () => {
  const indices = await ambiente.comoAdmin<{ indexdef: string }>(
    "SELECT indexdef FROM pg_indexes WHERE schemaname = 'storage_private' AND tablename = 'removal_queue'",
  );
  expect(indices.some((indice) => /\(remove_after(?:,|\))/.test(indice.indexdef))).toBe(true);
});
