/**
 * Atualizar o ambiente de quem já usa: o banco no esquema da primeira versão que foi posta de pé,
 * com conta, tarefas e um arquivo no Drive, recebe as migrações de agora pela mesma função do
 * `uso:atualizar`. Base separada, no banco das provas.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { conectar, criarBase } from "../local.ts";
import { migrar } from "../migrar.ts";

/** O que aquela versão tinha aplicado. A lista é histórica: não ganha nomes novos. */
const DA_PRIMEIRA_VERSAO = [
  "202612251900_papeis.sql",
  "202612251901_identidade.sql",
  "202612251902_conta.sql",
  "202612251903_comandos.sql",
  "202612251904_tarefas.sql",
  "202612252030_diario_por_registro.sql",
  "202612252101_recibo_partiu_do_visto.sql",
  "202612252110_autorizacao.sql",
  "202612252110_trabalhos.sql",
  "202612252120_capacidades_autorizadas.sql",
  "202612252130_capacidades_aceitas.sql",
  "202612252136_prazo_no_banco.sql",
  "202612252141_situacao_da_tarefa.sql",
  "202612260003_limpeza_da_identidade.sql",
  "202612260124_minha_conta.sql",
  "202612260242_arquivos_privados.sql",
  "202612260400_aceite_dos_textos.sql",
  "202612260405_posse_arquivos.sql",
  "202612260406_validar_posse.sql",
  "202612260407_indice_fila_remocao.sql",
  "202612260415_operacoes_externas.sql",
  "202612261000_detalhes_de_tarefas.sql",
  "202612261010_habitos.sql",
  "202612261020_aparelhos.sql",
  "202612261030_exportacao_da_conta.sql",
  "202612261040_conexoes.sql",
  "202612261050_biblioteca.sql",
  "202612261060_drive.sql",
  "202612261070_recebimento.sql",
  "202612261090_posicoes_do_quadro.sql",
  "202612261110_agenda.sql",
  "202612261120_calendarios_google.sql",
  "202612261160_configura_cofre.sql",
  "202612261170_recuperacao_de_senha.sql",
  "202612261171_sessoes_vencidas.sql",
  "202612261200_publicacoes_de_reuniao.sql",
  "202612261210_autorizacao_da_ia.sql",
  "202612261421_retomada_das_conexoes.sql",
  "202612261430_retira_reserva_dos_segredos.sql",
  "202612261631_prazos_da_remocao_do_drive.sql",
  "202612261755_retomada_da_exportacao.sql",
  "202612261756_valida_retrato_da_exportacao.sql",
  "202612262010_arquivos_excluidos_na_exportacao.sql",
  "202612262200_despacho_da_ia.sql",
  "202612270000_proteger_concessoes_google.sql",
];

const sufixo = randomBytes(6).toString("hex");
const velha = `teste_velha_${sufixo}`;
const nova = `teste_nova_${sufixo}`;
const admin = () => ({ ...inject("banco"), banco: "postgres" });
type Conexao = Awaited<ReturnType<typeof conectar>>;

const titular = randomUUID();
const [aberta, feita, objeto, versao, chegada, final] = Array.from({ length: 6 }, () =>
  randomUUID(),
);

/** O que a pessoa reconhece como dela. Só colunas que já existiam. */
const DADOS = [
  'SELECT id, name, email FROM identity."user"',
  'SELECT "userId", "providerId", password FROM identity."account"',
  "SELECT owner_id, timezone, created_at FROM accounts",
  "SELECT id, title, status, due_on, completed_at FROM tasks ORDER BY title",
  "SELECT id, original_name, current_key, current_version_id FROM stored_objects",
  "SELECT id, final_key, stored_size, stored_sha256, status FROM stored_versions",
  "SELECT storage_key, kind FROM stored_keys ORDER BY kind",
  "SELECT id, name, object_id, trash_id FROM drive_entries",
];

async function retrato(conexao: Conexao, consultas: readonly string[]) {
  const linhas = [];
  for (const consulta of consultas) linhas.push((await conexao.query(consulta)).rows);
  return linhas;
}

const DE_FORA = "('pg_catalog', 'information_schema', 'pg_toast')";
/** O esquema inteiro, sem a ordem das colunas, que depende de quando cada uma entrou. */
const ESQUEMA = [
  `SELECT table_schema, table_name, column_name, data_type, is_nullable, column_default
     FROM information_schema.columns WHERE table_schema NOT IN ${DE_FORA} ORDER BY 1, 2, 3`,
  `SELECT conrelid::regclass::text AS tabela, conname, pg_get_constraintdef(oid) AS regra
     FROM pg_constraint WHERE connamespace::regnamespace::text NOT IN ${DE_FORA} ORDER BY 1, 2, 3`,
  `SELECT schemaname, tablename, indexname, indexdef
     FROM pg_indexes WHERE schemaname NOT IN ${DE_FORA} ORDER BY 1, 2, 3`,
  `SELECT schemaname, tablename, policyname, roles::text, cmd, qual, with_check
     FROM pg_policies ORDER BY 1, 2, 3`,
  `SELECT tgrelid::regclass::text AS tabela, pg_get_triggerdef(oid) AS gatilho
     FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`,
  `SELECT p.pronamespace::regnamespace::text AS esquema, p.proname,
          pg_get_functiondef(p.oid) AS corpo,
          (SELECT array_agg(a::text ORDER BY a::text) FROM unnest(p.proacl) a) AS permissoes
     FROM pg_proc p WHERE p.pronamespace::regnamespace::text NOT IN ${DE_FORA}
      AND p.prokind IN ('f', 'p') ORDER BY 1, 2, 3`,
  `SELECT table_schema, table_name, grantee, privilege_type FROM information_schema.role_table_grants
    WHERE table_schema NOT IN ${DE_FORA} ORDER BY 1, 2, 3, 4`,
  `SELECT table_schema, table_name, column_name, grantee, privilege_type
     FROM information_schema.column_privileges WHERE table_schema NOT IN ${DE_FORA}
    ORDER BY 1, 2, 3, 4, 5`,
  `SELECT relnamespace::regnamespace::text AS esquema, relname, relrowsecurity, relforcerowsecurity
     FROM pg_class WHERE relkind IN ('r', 'p')
      AND relnamespace::regnamespace::text NOT IN ${DE_FORA} ORDER BY 1, 2`,
];

let dona: Conexao;
let instalada: Conexao;
let antes: unknown[];

beforeAll(async () => {
  await criarBase(admin(), nova);
  const fundacao = await conectar(admin());
  await fundacao.query(`CREATE DATABASE ${velha} OWNER app_migrator`);
  await fundacao.end();

  const pasta = mkdtempSync(join(tmpdir(), "primeira-versao-"));
  for (const nome of DA_PRIMEIRA_VERSAO) {
    const origem = fileURLToPath(new URL(`../migracoes/${nome}`, import.meta.url));
    copyFileSync(origem, join(pasta, nome));
  }
  const migrador = await conectar(admin(), "app_migrator", velha);
  await migrar(migrador, { pasta: pathToFileURL(pasta + sep) });

  dona = await conectar({ ...admin(), banco: velha });
  // Os gatilhos e as chaves entre tabelas ficam de fora só para semear; as demais regras valem.
  await dona.query("SET session_replication_role = replica");
  const agora = "2026-12-26T12:00:00Z";
  const resumo = Buffer.alloc(32, 1);
  await dona.query(
    `INSERT INTO identity."user" (id, name, email, "emailVerified")
     VALUES ($1, 'Pessoa Sintética', 'pessoa@exemplo.invalid', false)`,
    [titular],
  );
  await dona.query(
    `INSERT INTO identity."account" ("accountId", "providerId", "userId", password, "updatedAt")
     VALUES ($1, 'credential', $2, 'resumo-sintetico', now())`,
    [titular, titular],
  );
  await dona.query("INSERT INTO accounts (owner_id, timezone, created_at) VALUES ($1, $2, $3)", [
    titular,
    "America/Sao_Paulo",
    agora,
  ]);
  await dona.query(
    `INSERT INTO tasks (owner_id, id, title, due_on, status, completed_at, created_at, changed_at,
                        changed_channel)
     VALUES ($1, $2, 'Aberta', '2026-12-30', 'open', NULL, $4, $4, 'web'),
            ($1, $3, 'Feita', NULL, 'done', $4, $4, $4, 'web')`,
    [titular, aberta, feita, agora],
  );
  await dona.query(
    `INSERT INTO stored_keys (owner_id, object_id, version_id, storage_key, kind)
     VALUES ($1, $2, $3, $4, 'arrival'), ($1, $2, $3, $5, 'final')`,
    [titular, objeto, versao, chegada, final],
  );
  await dona.query(
    `INSERT INTO stored_versions (owner_id, id, object_id, sequence, operation_id, original_name,
       arrival_key, final_key, declared_size, declared_sha256, stored_size, stored_sha256,
       media_type, status, created_at, expires_at, finished_at)
     VALUES ($1, $2, $3, 1, $4, 'contrato.pdf', $5, $6, 20, $7, 20, $7, 'application/pdf',
             'ready', $8, $8::timestamptz + interval '10 minutes', $8)`,
    [titular, versao, objeto, randomUUID(), chegada, final, resumo, agora],
  );
  await dona.query(
    `INSERT INTO stored_objects (owner_id, id, purpose, original_name, current_version_id,
       current_key, current_sequence, last_sequence, created_at)
     VALUES ($1, $2, 'drive_pdf', 'contrato.pdf', $3, $4, 1, 1, $5)`,
    [titular, objeto, versao, final, agora],
  );
  await dona.query(
    `INSERT INTO drive_entries (owner_id, id, object_id, name, origin, modified_at, channel)
     VALUES ($1, $2, $2, 'contrato.pdf', 'upload', $3, 'web')`,
    [titular, objeto, agora],
  );
  await dona.query("SET session_replication_role = origin");
  antes = await retrato(dona, DADOS);

  await migrar(migrador, { tudoOuNada: true });
  await migrador.end();
  instalada = await conectar({ ...admin(), banco: nova });
}, 120_000);

afterAll(async () => {
  await dona?.end();
  await instalada?.end();
  const fundacao = await conectar(admin());
  for (const base of [velha, nova]) {
    await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
  }
  await fundacao.end();
});

describe("atualização a partir da primeira versão do ambiente", () => {
  it("mantém a conta, as tarefas e o arquivo", async () => {
    expect(antes.map((linhas) => (linhas as unknown[]).length)).toEqual([1, 1, 1, 2, 1, 1, 2, 1]);
    expect(await retrato(dona, DADOS)).toEqual(antes);
  });

  it("deixa o esquema igual ao de uma instalação nova", async () => {
    expect(await retrato(dona, ESQUEMA)).toEqual(await retrato(instalada, ESQUEMA));
  });
});
