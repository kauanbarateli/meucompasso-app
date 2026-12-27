/**
 * Compara duas formas de levar as mudanças confirmadas para fora sem ler o banco inteiro:
 * A, o WAL decodificado por um slot lógico, lido por SQL; B, a chave anotada por gatilho
 * (`captura.sql`). Mede no contêiner do ensaio: bytes que saem, idas e voltas, duração da
 * sessão, custo na origem e o que acontece com quem confirma fora de ordem.
 *
 * `node infra/recuperacao/medir.ts [--saida docs/provas/PR-05/trilhas.json]`
 *
 * Só dado sintético. Liga o próprio contêiner e o remove no fim.
 */
import { spawnSync } from "node:child_process";
import { randomBytes, randomFillSync } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type pg from "pg";
import { contaNoServidor } from "../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../modules/tarefas/servidor.ts";
import { criarGeradorDeIds } from "../../packages/base/gerador-de-ids.ts";
import { fuso, instante } from "../../packages/base/tempo.ts";
import { criarApi } from "../../packages/servidor/api.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { conteiner } from "../banco/conteiner.ts";
import { conectar, criarBase } from "../banco/local.ts";
import { recolher } from "./trecho.ts";

const BASE = "medida";
/** Ida e volta deste Mac ao Neon de São Paulo, medida em PR-03. */
const IDA_E_VOLTA_MS = 56;

const meu = conteiner({
  ambiente: { ...process.env, BANCO_PROJETO: "pr05-ensaio-principal", BANCO_PORTA: "55051" },
  // A saída do pg_dump passa do limite padrão de 1 MB do `spawnSync`.
  docker: (argumentos, variaveis) => {
    const saida = spawnSync("docker", argumentos, {
      encoding: "utf8",
      env: variaveis,
      maxBuffer: 512 * 1024 * 1024,
    });
    return {
      status: saida.status,
      stdout: saida.stdout,
      stderr: saida.stderr ?? String(saida.error),
    };
  },
});

interface Conta {
  bytes: number;
  idasEVoltas: number;
  duracaoMs: number;
}

/** Abre a própria sessão, como a rotina faria, e conta o que passou pelo soquete. */
async function sessao<T>(admin: BancoLocal, trabalho: (c: pg.Client) => Promise<T>) {
  const inicio = performance.now();
  const conexao = await conectar(admin, "app_migrator", BASE);
  const soquete = (conexao as unknown as { connection: { stream: { bytesRead: number } } })
    .connection.stream;
  let idasEVoltas = 2; // abrir e autenticar
  const consultar = conexao.query.bind(conexao) as (...a: unknown[]) => Promise<pg.QueryResult>;
  const contada = Object.assign(Object.create(conexao), {
    query: (...argumentos: unknown[]) => {
      idasEVoltas++;
      return consultar(...argumentos);
    },
  }) as pg.Client;
  const resultado = await trabalho(contada);
  const bytes = soquete.bytesRead;
  await conexao.end();
  const conta: Conta = { bytes, idasEVoltas, duracaoMs: Math.round(performance.now() - inicio) };
  return { resultado, ...conta };
}

/** Forma B, com o código que a cópia usa: recolhe o trecho e apaga o que leu. */
async function exportarPorGatilho(conexao: pg.Client) {
  await conexao.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  const { conteudo, lidas } = await recolher(conexao);
  await conexao.query("COMMIT");
  await conexao.query("DELETE FROM recovery.changes WHERE seq = ANY($1::bigint[])", [lidas]);
  const { tables } = JSON.parse(conteudo.toString("utf8")) as { tables: { rows: string[] }[] };
  return tables.flatMap((t) => t.rows);
}

const PLUGIN = "'proto_version','1','publication_names','medida'";

/** Forma A: olha o que o slot tem e só depois avança, para não perder se a gravação falhar. */
async function exportarPorWal(conexao: pg.Client) {
  const { rows } = await conexao.query(
    `SELECT lsn::text, encode(data, 'base64') AS dado
       FROM pg_logical_slot_peek_binary_changes('medida', NULL, NULL, ${PLUGIN})`,
  );
  const fim = rows.at(-1)?.lsn;
  if (fim) await conexao.query("SELECT pg_replication_slot_advance('medida', $1)", [fim]);
  return rows.map((r) => Buffer.from(r.dado, "base64"));
}

const contem = (mensagens: unknown[], trecho: string) =>
  mensagens.some((m) =>
    (Buffer.isBuffer(m) ? m.toString("latin1") : JSON.stringify(m)).includes(trecho),
  );

async function lsn(conexao: pg.Client) {
  return (await conexao.query("SELECT pg_current_wal_insert_lsn()::text AS l")).rows[0].l as string;
}

async function bytesEntre(conexao: pg.Client, de: string, ate: string) {
  const { rows } = await conexao.query("SELECT pg_wal_lsn_diff($1, $2)::bigint AS n", [ate, de]);
  return Number(rows[0].n);
}

/** Quinhentas gravações, uma transação cada, para medir o que a origem escreve a mais. */
async function custoNaOrigem(admin: BancoLocal, titular: string) {
  const conexao = await conectar(admin, "app_migrator", BASE);
  await conexao.query("DELETE FROM tasks WHERE title LIKE 'custo %'");
  await conexao.query("CHECKPOINT").catch(() => {});
  const antes = await lsn(conexao);
  const inicio = performance.now();
  for (let n = 0; n < 500; n++) {
    await conexao.query(
      `INSERT INTO tasks (owner_id, id, title, created_at, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), $2, now(), now(), 'web')`,
      [titular, `custo ${n}`],
    );
  }
  const duracaoMs = Math.round(performance.now() - inicio);
  const walBytes = await bytesEntre(conexao, antes, await lsn(conexao));
  await conexao.end();
  return { gravacoes: 500, walBytes, duracaoMs };
}

/** Contas e tarefas pelo caminho dos comandos, como o serviço grava de verdade. */
async function povoar(admin: BancoLocal, email: string) {
  const banco = criarBanco({
    host: admin.host,
    port: admin.porta,
    user: "app_service",
    password: admin.senha,
    database: BASE,
  });
  const origem = "http://localhost:3000";
  const relogio = { agora: () => instante(new Date().toISOString()) };
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const chave = randomBytes(32).toString("hex");
  const identidade = criarIdentidade({ conexoes: banco.conexoes, segredo: chave, origem });
  const api = criarApi({
    banco,
    sessoes: identidade,
    conta: contaNoServidor,
    modulos: [contaNoServidor, tarefasNoServidor],
    relogio,
    ids,
    origem,
    chave,
    registrar: () => {},
  });
  const acesso = { email, senha: "senha-sintetica-local" };
  const titular = await identidade.criarAcesso({ ...acesso, nome: "Conta de medida" });
  await banco.comoPessoa(titular, (t) =>
    contaNoServidor.criar(t, { titular, fuso: fuso("America/Sao_Paulo") }, relogio.agora()),
  );
  const cookie = await identidade.entrar(acesso);

  const criar = async (title: string) => {
    const resposta = await api.tratar(
      new Request(`${origem}/api/v1/comandos`, {
        method: "POST",
        headers: {
          cookie,
          "x-app-account": titular,
          origin: origem,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contract: "sync/v1",
          command: "criarTarefa",
          operation_id: ids.novo(),
          entity_id: ids.novo(),
          observed_version: null,
          after: null,
          changes: { title: { next: title }, description: { next: "" }, due_on: { next: null } },
          created_at: relogio.agora(),
        }),
      }),
    );
    if (resposta.status !== 200) throw new Error("Comando sintético recusado.");
  };
  return { titular, criar, fechar: () => banco.fechar() };
}

async function medir() {
  let admin = meu.recriar();
  await criarBase(admin, BASE);

  const povo = await povoar(admin, "medida@exemplo.invalid");
  const dono = () => conectar(admin, "app_migrator", BASE);
  let conexao = await dono();
  // Volume de partida: 3.000 tarefas com 1 KB de descrição.
  await conexao.query(
    `INSERT INTO tasks (owner_id, id, title, description, created_at, changed_at, changed_channel)
     SELECT $1, gen_random_uuid(), 'volume ' || n, repeat(md5(n::text), 32), now(), now(), 'web'
     FROM generate_series(1, 3000) AS n`,
    [povo.titular],
  );
  await conexao.end();

  const custoSemNada = await custoNaOrigem(admin, povo.titular);
  conexao = await dono();
  await conexao.query(readFileSync(new URL("./captura.sql", import.meta.url), "utf8"));
  await conexao.end();
  const custoComGatilho = await custoNaOrigem(admin, povo.titular);

  // A forma A exige wal_level=logical, que só vale depois de reiniciar.
  await povo.fechar();
  const superusuario = await conectar(admin);
  await superusuario.query("ALTER SYSTEM SET wal_level = 'logical'");
  await superusuario.query("ALTER ROLE app_migrator REPLICATION");
  await superusuario.end();
  meu.composicao("restart");
  admin = meu.ligar();
  conexao = await dono();
  await conexao.query("ALTER TABLE tasks DISABLE TRIGGER recovery_capture");
  await conexao.end();
  const custoComWalLogico = await custoNaOrigem(admin, povo.titular);
  conexao = await dono();
  await conexao.query("ALTER TABLE tasks ENABLE TRIGGER recovery_capture");
  await conexao.query("DELETE FROM recovery.changes");
  const superDaBase = await conectar(admin, admin.usuario, BASE);
  await superDaBase.query(
    "CREATE PUBLICATION medida FOR TABLES IN SCHEMA public, identity, migrations",
  );
  await superDaBase.end();
  await conexao.query("SELECT pg_create_logical_replication_slot('medida', 'pgoutput')");
  await conexao.end();

  // O contêiner reiniciou: conexão nova, e outra conta para escrever pelo serviço.
  const povo2 = await povoar(admin, "medida2@exemplo.invalid");
  // Lê o que o preparo escreveu, para o intervalo vazio estar mesmo vazio.
  await sessao(admin, exportarPorWal);
  await sessao(admin, exportarPorGatilho);
  const vazio = {
    wal: await sessao(admin, exportarPorWal),
    gatilho: await sessao(admin, exportarPorGatilho),
  };

  // Um intervalo movimentado: 200 criações, 200 edições em 50 tarefas e 20 exclusões.
  for (let n = 0; n < 200; n++) await povo2.criar(`intervalo ${n}`);
  conexao = await dono();
  for (let n = 0; n < 200; n++) {
    await conexao.query(
      `UPDATE tasks SET title = $1, version = version + 1
        WHERE owner_id = $2 AND title LIKE $3`,
      [`editada ${n % 50}`, povo.titular, n < 50 ? `volume ${n + 1}` : `editada ${n % 50}`],
    );
  }
  await conexao.query(
    `DELETE FROM tasks WHERE ctid IN (SELECT ctid FROM tasks WHERE title LIKE 'volume 2%' LIMIT 20)`,
  );
  await conexao.end();
  const cheio = {
    wal: await sessao(admin, exportarPorWal),
    gatilho: await sessao(admin, exportarPorGatilho),
  };

  // Fora de ordem: a primeira grava antes e confirma depois.
  const lenta = await dono();
  const rapida = await dono();
  const inserir = (c: pg.Client, titulo: string) =>
    c.query(
      `INSERT INTO tasks (owner_id, id, title, created_at, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), $2, now(), now(), 'web')`,
      [povo.titular, titulo],
    );
  await lenta.query("BEGIN");
  await inserir(lenta, "fora-de-ordem-lenta");
  await inserir(rapida, "fora-de-ordem-rapida");
  const maiorVisto = Number(
    (await rapida.query("SELECT coalesce(max(seq), 0) AS n FROM recovery.changes")).rows[0].n,
  );
  const primeira = {
    wal: (await sessao(admin, exportarPorWal)).resultado,
    gatilho: (await sessao(admin, exportarPorGatilho)).resultado,
  };
  await lenta.query("COMMIT");
  // O atalho comum: ler só o que tem número maior que o último visto.
  const comCursor = await rapida.query("SELECT key FROM recovery.changes WHERE seq > $1", [
    maiorVisto,
  ]);
  const segunda = {
    wal: (await sessao(admin, exportarPorWal)).resultado,
    gatilho: (await sessao(admin, exportarPorGatilho)).resultado,
  };
  const foraDeOrdem = {
    wal: {
      lentaNaPrimeira: contem(primeira.wal, "fora-de-ordem-lenta"),
      lentaNaSegunda: contem(segunda.wal, "fora-de-ordem-lenta"),
    },
    gatilho: {
      lentaNaPrimeira: contem(primeira.gatilho, "fora-de-ordem-lenta"),
      lentaNaSegunda: contem(segunda.gatilho, "fora-de-ordem-lenta"),
    },
    cursorPorNumero: { lentaNaSegunda: (comCursor.rowCount ?? 0) > 0 },
  };
  await lenta.end();

  // Rotina parada: o que cada forma acumula na origem em 500 gravações sem ninguém ler.
  await sessao(admin, exportarPorWal);
  await sessao(admin, exportarPorGatilho);
  await custoNaOrigem(admin, povo.titular);
  const retido = (
    await rapida.query(`SELECT
      pg_wal_lsn_diff(pg_current_wal_insert_lsn(), restart_lsn)::bigint AS wal,
      pg_total_relation_size('recovery.changes')::bigint AS gatilho
      FROM pg_replication_slots WHERE slot_name = 'medida'`)
  ).rows[0];

  // A cópia completa, para comparar: os dados das tabelas, sem compressão, como saem do banco.
  const completa = meu.composicao(
    "exec",
    "-T",
    "banco",
    "pg_dump",
    "--username=postgres",
    "--data-only",
    "--exclude-schema=recovery",
    BASE,
  );
  await rapida.end();
  await povo2.fechar();

  const projetar = ({ resultado, ...conta }: Conta & { resultado: unknown[] }) => ({
    ...conta,
    itens: resultado.length,
    acordadoNoNeonMsProjetado: conta.duracaoMs + conta.idasEVoltas * IDA_E_VOLTA_MS,
  });
  return {
    medidoEm: new Date().toISOString(),
    postgres: "18, no contêiner, 512 MB",
    copiaCompleta: { bytesDeDados: Buffer.byteLength(completa) },
    intervaloVazio: { wal: projetar(vazio.wal), gatilho: projetar(vazio.gatilho) },
    intervaloMovimentado: {
      carga: "200 criarTarefa pela API, 200 edições em 50 tarefas, 20 exclusões",
      wal: projetar(cheio.wal),
      gatilho: projetar(cheio.gatilho),
    },
    custoNaOrigem: {
      semNada: custoSemNada,
      comGatilho: custoComGatilho,
      comWalLogico: custoComWalLogico,
    },
    foraDeOrdem,
    retidoNaOrigemApos500GravacoesSemLeitura: {
      walBytes: Number(retido.wal),
      gatilhoBytes: Number(retido.gatilho),
    },
  };
}

try {
  const resultado = await medir();
  const texto = `${JSON.stringify(resultado, null, 2)}\n`;
  const saida = process.argv.indexOf("--saida");
  if (saida > 0) writeFileSync(process.argv[saida + 1] as string, texto);
  process.stdout.write(texto);
} finally {
  meu.apagar();
}
