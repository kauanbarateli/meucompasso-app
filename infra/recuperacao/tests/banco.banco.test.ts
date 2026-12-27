/**
 * A recuperação do banco pelas portas dela: copiar para um destino cifrado, restaurar em uma
 * base isolada e comparar. Origem, oficina e destino são bases do contêiner da suíte, e os
 * dados, sintéticos, são gravados como o serviço grava.
 */
import { spawnSync } from "node:child_process";
import { randomBytes, randomFillSync } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterAll, beforeAll, describe, expect, inject, it, onTestFinished } from "vitest";
import transcricaoSintetica from "../../../contracts/timbro/v1/transcricao.exemplo.json" with {
  type: "json",
};
import { contaNoServidor } from "../../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../../modules/tarefas/servidor.ts";
import { criarGeradorDeIds } from "../../../packages/base/gerador-de-ids.ts";
import type { Id } from "../../../packages/base/identificadores.ts";
import { instante } from "../../../packages/base/tempo.ts";
import { criarBanco } from "../../../packages/servidor/banco.ts";
import { criarEliminacao } from "../../../packages/servidor/eliminacao.ts";
import { conteiner } from "../../banco/conteiner.ts";
import { semear } from "../../banco/sementes.ts";
import { contextoDoEnsaio } from "../ambiente.ts";
import { criarArmazem } from "../armazem.ts";
import { consolidar, copiar as copiarNoDestino } from "../copia.ts";
import { lerExclusoes, registrarExclusao, registroNoArmazem } from "../exclusoes.ts";
import { montar } from "../montagem.ts";
import { lerPonto, numeroDoUltimoPonto } from "../ponto.ts";
import { restaurar } from "../restauracao.ts";
import { conferirResumo, resumoDoBanco, resumoNaConexao } from "../resumo.ts";
import { instalarCaptura, type Servidor, servidorEmConteiner } from "../servidor.ts";
import {
  enviarArquivo,
  excluirConta,
  excluirTarefaPelaApi,
  NOVA_TAREFA,
  pdf,
  semearAgenda,
  semearDriveELivro,
  titulares,
} from "../sinteticos.ts";
import { type Cenario, criarCenario, semAcessos } from "./apoio.ts";

const AGORA = new Date("2026-03-16T13:00:00Z");
const DEPOIS = (minutos: number) => new Date(AGORA.getTime() + minutos * 60_000);

let cenario: Cenario;
const pastas: string[] = [];

const copiar = (pedido: Omit<Parameters<typeof copiarNoDestino>[0], "oficina">) =>
  copiarNoDestino({ ...pedido, oficina: cenario.servidor(cenario.baseNova()) });

function destino(chave = randomBytes(32)) {
  const pasta = mkdtempSync(join(tmpdir(), "recuperacao-"));
  pastas.push(pasta);
  return { pasta, chave, armazem: criarArmazem({ pasta, chave }) };
}

/** Restaura o último ponto em uma base nova e devolve o nome dela. */
async function restaurarEmBaseNova(armazem: ReturnType<typeof destino>["armazem"], minutos = 10) {
  const base = cenario.baseNova();
  await restaurar({
    armazem,
    destino: cenario.servidor(base),
    armazenamento: cenario.arquivos,
    agora: () => DEPOIS(minutos),
  });
  return base;
}

const titulos = async (base: string) =>
  (await cenario.sql<{ title: string }>(base, "SELECT title FROM tasks ORDER BY title")).map(
    (linha) => linha.title,
  );

beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});

afterAll(async () => {
  await cenario.fechar();
  for (const pasta of pastas) rmSync(pasta, { recursive: true, force: true });
});

function conferirSemChave(conteudo: Buffer, byte: number) {
  expect(conteudo.includes(Buffer.alloc(32, byte))).toBe(false);
  expect(conteudo.includes(Buffer.from(byte.toString(16).padStart(2, "0").repeat(32)))).toBe(false);
}

it("a prova acusa uma cópia que contém a chave diária", async () => {
  const origem = await cenario.origem();
  await cenario.sql(
    origem.base,
    "INSERT INTO identity.daily_network_key (key_day, secret) VALUES (DATE '2026-03-16', decode(repeat('aa', 32), 'hex'))",
  );
  // Contraprova: dump sem a exclusão, com dados sintéticos, nunca publicado como cópia.
  const comChave = origem.servidor.pgDump(["--format=custom", "--compress=0"]);
  expect(comChave.includes(Buffer.from("aa".repeat(32)))).toBe(true);
  expect(() => conferirSemChave(comChave, 0xaa)).toThrow();
});

it("não leva a chave diária de rede na cópia completa nem no trecho", async () => {
  const origem = await cenario.origem();
  const { armazem } = destino();
  const copia = (minutos: number) =>
    copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(minutos),
    });
  await cenario.sql(
    origem.base,
    "INSERT INTO identity.daily_network_key (key_day, secret) VALUES (DATE '2026-03-16', decode(repeat('aa', 32), 'hex'))",
  );
  await cenario.sql(
    origem.base,
    `
    INSERT INTO identity.password_attempt (id, account_hash, group_hash, network_hash, created_at, outcome)
      VALUES (gen_random_uuid(), repeat('a', 43), repeat('g', 43), repeat('b', 43), now(), 'failed');
    INSERT INTO identity.password_denial (subject_hash, attempts, expires_at)
      VALUES (repeat('a', 43), 1, now() + interval '15 minutes');
    INSERT INTO identity.registration_daily_slot (id, reserved_at, completed_at, account_hash)
      VALUES (gen_random_uuid(), now(), now(), repeat('r', 43))`,
  );
  const primeiroPonto = await copia(0);
  const completa = armazem.ler(lerPonto(armazem, primeiroPonto.ponto).full);
  conferirSemChave(completa, 0xaa);
  const primeira = await restaurarEmBaseNova(armazem);
  expect(await cenario.sql(primeira, "SELECT key_day FROM identity.daily_network_key")).toEqual([]);
  expect(await cenario.sql(primeira, "SELECT id FROM identity.password_attempt")).toEqual([]);
  expect(await cenario.sql(primeira, "SELECT id FROM identity.registration_daily_slot")).toEqual(
    [],
  );
  expect(await cenario.sql(primeira, "SELECT subject_hash FROM identity.password_denial")).toEqual(
    [],
  );
  await cenario.sql(
    origem.base,
    "INSERT INTO identity.daily_network_key (key_day, secret) VALUES (DATE '2026-03-17', decode(repeat('bb', 32), 'hex'))",
  );
  await cenario.sql(
    origem.base,
    `
    INSERT INTO identity.password_attempt (id, account_hash, group_hash, network_hash, created_at, outcome)
      VALUES (gen_random_uuid(), repeat('c', 43), repeat('g', 43), repeat('d', 43), now(), 'failed');
    INSERT INTO identity.password_denial (subject_hash, attempts, expires_at)
      VALUES (repeat('c', 43), 1, now() + interval '15 minutes');
    INSERT INTO identity.registration_daily_slot (id, reserved_at, completed_at, account_hash)
      VALUES (gen_random_uuid(), now(), now(), repeat('s', 43))`,
  );
  const segundoPonto = await copia(5);
  for (const nome of lerPonto(armazem, segundoPonto.ponto).segments) {
    const trecho = armazem.ler(nome);
    conferirSemChave(trecho, 0xbb);
    expect(trecho.toString("utf8")).not.toContain("daily_network_key");
    expect(trecho.toString("utf8")).not.toContain("password_attempt");
    expect(trecho.toString("utf8")).not.toContain("password_denial");
    expect(trecho.toString("utf8")).not.toContain("registration_daily_slot");
  }
  const segunda = await restaurarEmBaseNova(armazem);
  expect(await cenario.sql(segunda, "SELECT key_day FROM identity.daily_network_key")).toEqual([]);
  expect(await cenario.sql(segunda, "SELECT id FROM identity.password_attempt")).toEqual([]);
  expect(await cenario.sql(segunda, "SELECT id FROM identity.registration_daily_slot")).toEqual([]);
  expect(await cenario.sql(segunda, "SELECT subject_hash FROM identity.password_denial")).toEqual(
    [],
  );
});

it("recusa e remove captura antiga da chave diária antes de copiar", async () => {
  const origem = await cenario.origem();
  const { armazem } = destino();
  await cenario.sql(
    origem.base,
    `
    CREATE TRIGGER recovery_capture AFTER INSERT OR UPDATE OR DELETE ON identity.daily_network_key
      FOR EACH ROW EXECUTE FUNCTION recovery.capture('key_day');
    INSERT INTO identity.daily_network_key (key_day, secret)
      VALUES (DATE '2026-03-16', decode(repeat('cc', 32), 'hex'))`,
  );
  const copiarPonto = () =>
    copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
  await expect(copiarPonto()).rejects.toThrow(/reinstale a captura/);
  await instalarCaptura(origem.servidor);
  expect(
    await cenario.sql(
      origem.base,
      "SELECT 1 FROM recovery.changes WHERE schema_name = 'identity' AND table_name = 'daily_network_key'",
    ),
  ).toEqual([]);
  const ponto = await copiarPonto();
  const dump = armazem.ler(lerPonto(armazem, ponto.ponto).full);
  expect(dump.includes(Buffer.from("cc".repeat(32)))).toBe(false);
});

describe("cópia completa", () => {
  it("volta igual em uma base isolada, e as contas entram com a mesma senha", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [titular] = await titulares(origem.servidor);
    if (!titular) throw new Error("Conta sintética ausente.");
    await cenario.sql(
      origem.base,
      "INSERT INTO activity_private.useful_activity(owner_id, day, series) VALUES ($1, '2026-03-16', repeat('a', 64))",
      [titular],
    );
    await cenario.sql(
      origem.base,
      "INSERT INTO activity_private.test_accounts(owner_id) VALUES ($1)",
      [titular],
    );

    const copia = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    const alvo = cenario.baseNova();
    const volta = await restaurar({
      armazenamento: cenario.arquivos,
      armazem,
      destino: cenario.servidor(alvo),
      agora: () => DEPOIS(10),
    });

    expect(
      await cenario.sql(
        alvo,
        "SELECT day::text FROM activity_private.useful_activity WHERE owner_id = $1",
        [titular],
      ),
    ).toEqual([{ day: "2026-03-16" }]);
    expect(
      await cenario.sql(
        alvo,
        "SELECT owner_id FROM activity_private.test_accounts WHERE owner_id = $1",
        [titular],
      ),
    ).toEqual([{ owner_id: titular }]);
    expect(copia.tipo).toBe("completa");
    expect(volta.ponto).toBe(copia.ponto);
    expect(volta.idadeMinutos).toBe(10);
    expect(semAcessos(await resumoDoBanco(cenario.servidor(alvo)))).toEqual(
      semAcessos(await resumoDoBanco(origem.servidor)),
    );
    for (const email of ["a@exemplo.invalid", "b@exemplo.invalid"]) {
      await expect(cenario.entrar(alvo, email)).resolves.toContain("session_token");
    }
  });
});

it("recupera a imagem privada e o foco do Painel na cópia completa", async () => {
  const origem = await cenario.origem();
  const [titular] = await titulares(origem.servidor);
  if (!titular) throw new Error("Conta sintética ausente.");
  const conteudo = readFileSync(
    new URL("../../../apps/web/tests/fixtures/imagem-larga.png", import.meta.url),
  );
  const imagem = await enviarArquivo(cenario.servico(origem.base), cenario.arquivos, {
    email: "a@exemplo.invalid",
    conteudo,
    finalidade: "capa_painel",
  });
  await cenario.sql(
    origem.base,
    "UPDATE account_profiles SET panel_cover_id = $1, panel_focus_x = 2500, panel_focus_y = 7500 WHERE owner_id = $2",
    [imagem.objeto, titular],
  );
  const { armazem } = destino();
  await copiar({
    origem: origem.servidor,
    armazem,
    armazenamento: cenario.arquivos,
    agora: () => AGORA,
  });
  const alvo = await restaurarEmBaseNova(armazem);
  expect(
    await cenario.sql(
      alvo,
      "SELECT panel_cover_id, panel_focus_x, panel_focus_y FROM account_profiles WHERE owner_id = $1",
      [titular],
    ),
  ).toEqual([{ panel_cover_id: imagem.objeto, panel_focus_x: 2500, panel_focus_y: 7500 }]);
  expect(
    await cenario.sql(
      alvo,
      "SELECT id, current_version_id FROM stored_objects WHERE owner_id = $1 AND id = $2",
      [titular, imagem.objeto],
    ),
  ).toEqual([{ id: imagem.objeto, current_version_id: imagem.versao }]);
});

async function leitorDaCopia(origem: Awaited<ReturnType<Cenario["origem"]>>) {
  const papel = `leitor_da_copia_${randomBytes(6).toString("hex")}`;
  const admin = await origem.servidor.administrar();
  let criouPapel = false;
  const fechar = async () => {
    try {
      if (criouPapel) {
        await admin.query(`DROP OWNED BY ${papel}`);
        await admin.query(`DROP ROLE ${papel}`);
      }
    } finally {
      await admin.end();
    }
  };
  try {
    await admin.query(`CREATE ROLE ${papel} LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB BYPASSRLS`);
    criouPapel = true;
    await admin.query(`
      GRANT USAGE ON SCHEMA public, connection_private, identity, migrations, storage_private, recovery, activity_private TO ${papel};
      GRANT SELECT ON ALL TABLES IN SCHEMA public, connection_private, identity, migrations, storage_private, recovery, activity_private TO ${papel};
      GRANT SELECT ON ALL SEQUENCES IN SCHEMA public, connection_private, identity, migrations, storage_private, recovery TO ${papel};
      GRANT app_backup_diagnostico TO ${papel};
      GRANT USAGE ON SCHEMA sync_meta TO ${papel};
      GRANT SELECT ON sync_meta.journal_epoch TO ${papel};
      GRANT INSERT ON recovery.origin, recovery.state TO ${papel};
      GRANT UPDATE ON recovery.state TO ${papel};
      GRANT DELETE ON recovery.changes TO ${papel};
    `);
    const contexto = contextoDoEnsaio();
    const id = conteiner().composicao("ps", "--quiet", "banco").trim();
    const servidor = servidorEmConteiner(
      { ...inject("banco"), banco: origem.base, usuario: papel },
      id,
      contexto,
      papel,
    );
    return { servidor, admin, papel, fechar };
  } catch (erro) {
    await fechar();
    throw erro;
  }
}

it.each(["antes da cópia", "durante a leitura"] as const)(
  "a cópia mantém o último ponto quando o papel perde BYPASSRLS %s",
  async (momento) => {
    const origem = await cenario.origem();
    const { servidor, admin, papel, fechar } = await leitorDaCopia(origem);
    const alvo = cenario.baseNova();
    try {
      const { armazem } = destino();
      const rodada = (minutos: number, origemDaRodada = servidor, completa = false) =>
        copiar({
          origem: origemDaRodada,
          completa,
          armazem,
          armazenamento: cenario.arquivos,
          agora: () => DEPOIS(minutos),
        });

      const completa = await rodada(0);
      expect(completa.tipo).toBe("completa");
      expect(lerPonto(armazem, completa.ponto).roles).toContainEqual({
        name: papel,
        login: true,
        bypass_rls: true,
        create_role: false,
        member_of: [{ role: "app_backup_diagnostico", inherit: true, set: true }],
      });
      const leitor = await servidor.conectar();
      try {
        const { rows } = await leitor.query(`SELECT rolname, rolsuper, rolcreaterole, rolcreatedb,
          has_schema_privilege(current_user, 'operation_diagnostics', 'USAGE') AS usa_diagnostico,
          has_table_privilege(current_user, 'operation_diagnostics.alerts', 'SELECT') AS le_alertas,
          has_table_privilege(current_user, 'operation_diagnostics.alerts', 'INSERT') AS grava_alertas
        FROM pg_roles WHERE rolname = current_user`);
        expect(rows).toEqual([
          {
            rolname: papel,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: false,
            usa_diagnostico: true,
            le_alertas: true,
            grava_alertas: false,
          },
        ]);
        const grupo =
          await admin.query(`SELECT rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls
          FROM pg_roles WHERE rolname = 'app_backup_diagnostico'`);
        expect(grupo.rows).toEqual([
          {
            rolcanlogin: false,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: false,
            rolbypassrls: false,
          },
        ]);
      } finally {
        await leitor.end();
      }
      const tarefasAntes = await titulos(origem.base);
      await cenario.sql(origem.base, "UPDATE tasks SET title = title || ' revisada'");
      await cenario.sql(origem.base, NOVA_TAREFA, ["depois da completa do leitor"]);
      const trilhaAntes = await cenario.sql(
        origem.base,
        "SELECT seq::text FROM recovery.changes ORDER BY recovery.changes.seq",
      );
      expect(trilhaAntes.length).toBeGreaterThan(0);

      let abriuRetrato = false;
      let perdeuAcesso = momento === "antes da cópia";
      if (perdeuAcesso) await admin.query(`ALTER ROLE ${papel} NOBYPASSRLS`);
      const comRevogacao = {
        ...servidor,
        async conectar() {
          const conexao = await servidor.conectar();
          return new Proxy(conexao, {
            get(alvo, propriedade) {
              if (propriedade === "query") {
                return async (sql: string, valores?: unknown[]) => {
                  if (sql.startsWith("BEGIN ISOLATION LEVEL")) abriuRetrato = true;
                  if (!perdeuAcesso && sql.includes("jsonb_populate_recordset")) {
                    await admin.query(`ALTER ROLE ${papel} NOBYPASSRLS`);
                    perdeuAcesso = true;
                  }
                  return alvo.query(sql, valores);
                };
              }
              return Reflect.get(alvo, propriedade, alvo);
            },
          });
        },
      };
      const recusa = {
        code: "42501",
        message: expect.stringMatching(/falta permissão ao papel da cópia/i),
      };
      await expect(rodada(4, comRevogacao)).rejects.toMatchObject(recusa);
      expect(perdeuAcesso).toBe(true);
      expect(abriuRetrato).toBe(momento === "durante a leitura");
      await expect(rodada(4, servidor, true)).rejects.toMatchObject(recusa);
      await expect(resumoDoBanco(servidor)).rejects.toMatchObject(recusa);
      expect(numeroDoUltimoPonto(armazem)).toBe(completa.ponto);
      expect(armazem.listar("pontos/")).toHaveLength(1);
      expect(
        await cenario.sql(
          origem.base,
          "SELECT seq::text FROM recovery.changes ORDER BY recovery.changes.seq",
        ),
      ).toEqual(trilhaAntes);

      const anterior = cenario.baseNova();
      try {
        await montar(armazem, cenario.servidor(anterior), lerPonto(armazem, completa.ponto));
        expect(await titulos(anterior)).toEqual(tarefasAntes);
      } finally {
        await admin.query(`DROP DATABASE IF EXISTS ${anterior} WITH (FORCE)`);
      }

      await admin.query(`ALTER ROLE ${papel} BYPASSRLS`);
      await expect(rodada(5)).resolves.toMatchObject({ tipo: "trecho" });
      expect(await resumoDoBanco(servidor)).toHaveProperty(["public.tasks"]);
      await restaurar({
        armazem,
        destino: cenario.servidor(alvo),
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(10),
      });
      expect(await titulos(alvo)).toEqual(await titulos(origem.base));
      expect(await cenario.sql(origem.base, "SELECT seq FROM recovery.changes")).toEqual([]);
    } finally {
      try {
        await admin.query(`DROP DATABASE IF EXISTS ${alvo} WITH (FORCE)`);
      } finally {
        await fechar();
      }
    }
  },
);

it.each(["trecho", "resumo da completa", "lista de arquivos", "pg_dump"] as const)(
  "a cópia preserva o diagnóstico de falta de permissão em %s",
  async (etapa) => {
    const origem = await cenario.origem();
    const { servidor, admin, papel, fechar } = await leitorDaCopia(origem);
    const { armazem } = destino();
    try {
      await copiar({
        origem: servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => AGORA,
      });
      const sentinela = "SENTINELA-DA-PERMISSAO";
      await cenario.sql(origem.base, NOVA_TAREFA, [sentinela]);
      const lerTrilha = () =>
        cenario.sql(
          origem.base,
          "SELECT seq::text FROM recovery.changes ORDER BY recovery.changes.seq",
        );
      const anterior = await lerTrilha();
      const ultimaTabela = '"sync_meta"."journal_epoch"';
      const noDump = etapa === "pg_dump";

      const tabela = etapa === "lista de arquivos" ? "public.stored_versions" : "public.tasks";
      if (!noDump) await admin.query(`REVOKE SELECT ON ${tabela} FROM ${papel}`);
      let chegouAoDump = false;
      const vigiado: Servidor = {
        ...servidor,
        async conectar() {
          const conexao = await servidor.conectar();
          if (!noDump) return conexao;
          return new Proxy(conexao, {
            get(alvo, propriedade) {
              if (propriedade === "query") {
                return async (sql: string, valores?: unknown[]) => {
                  const resultado = await alvo.query(sql, valores);
                  if (sql.includes("string_agg(t::text") && sql.includes(ultimaTabela)) {
                    await admin.query(`ALTER ROLE ${papel} NOBYPASSRLS`);
                  }
                  return resultado;
                };
              }
              return Reflect.get(alvo, propriedade, alvo);
            },
          });
        },
        pgDump(argumentos, local) {
          chegouAoDump = true;
          return servidor.pgDump(argumentos, local);
        },
      };
      const erro = await copiar({
        origem: vigiado,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(5),
        completa: etapa !== "trecho",
      }).catch((falha: unknown) => falha);
      expect(chegouAoDump).toBe(noDump);
      expect(erro).toMatchObject({
        code: "42501",
        message: expect.stringMatching(/falta permissão ao papel da cópia/i),
        ...(noDump ? {} : { tabela }),
      });
      const exposto = inspect(erro, { depth: 10, showHidden: true });
      for (const valor of [papel, "127.0.0.1", sentinela]) {
        expect(exposto).not.toContain(valor);
      }
      expect(numeroDoUltimoPonto(armazem)).toBe(1);
      expect(armazem.listar("pontos/")).toHaveLength(1);
      expect(await lerTrilha()).toEqual(anterior);
    } finally {
      await fechar();
    }
  },
);

it.each(["USAGE ON SCHEMA sync_meta", "SELECT ON sync_meta.journal_epoch"] as const)(
  "a cópia preserva o ponto sem %s e retoma ao devolver o acesso à época",
  async (acesso) => {
    const origem = await cenario.origem();
    const { servidor, admin, papel, fechar } = await leitorDaCopia(origem);
    const { armazem } = destino();
    const rodar = (minutos: number) =>
      copiar({
        origem: servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(minutos),
        completa: true,
      });
    try {
      const anterior = await rodar(0);
      await admin.query("UPDATE sync_meta.journal_epoch SET epoch = gen_random_uuid()");
      const trilha = () =>
        cenario.sql(origem.base, "SELECT seq::text FROM recovery.changes ORDER BY seq");
      const pendentes = await trilha();
      expect(pendentes.length).toBeGreaterThan(0);

      await admin.query(`REVOKE ${acesso} FROM ${papel}`);
      await expect(rodar(5)).rejects.toMatchObject({
        code: "42501",
        tabela: "sync_meta.journal_epoch",
      });
      expect(numeroDoUltimoPonto(armazem)).toBe(anterior.ponto);
      expect(await trilha()).toEqual(pendentes);

      await admin.query(`GRANT ${acesso} TO ${papel}`);
      const nova = await rodar(6);
      expect(nova.ponto).toBeGreaterThan(anterior.ponto);
      expect(numeroDoUltimoPonto(armazem)).toBe(nova.ponto);
      expect(await trilha()).toEqual([]);
    } finally {
      await fechar();
    }
  },
);

it("a limpeza diária dos códigos vencidos mantém as 30 rodadas em trecho", {
  timeout: 120_000,
}, async () => {
  const origem = await cenario.origem();
  const { armazem } = destino();
  // Milissegundos da rodada e, deles, os da conferência. Saem também quando o prazo estoura, e
  // dizem se o tempo vai crescendo com os trechos ou se uma rodada parou.
  const tempos: [number, number][] = [];
  onTestFinished(() => console.log(JSON.stringify({ limpezaEm: tempos })));
  const rodar = async (instante: Date) => {
    const inicio = performance.now();
    const copia = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => instante,
    });
    tempos.push([Math.round(performance.now() - inicio), copia.conferencia.duracaoMs]);
    return copia;
  };
  await cenario.sql(origem.base, "DELETE FROM identity.verification");
  await rodar(AGORA);

  const hora = 3_600_000;
  const dia = 24 * hora;
  const uso = [3, 5, 2, 4, 4, 0, 1, 6, 3, 2, 5, 3, 0, 0, 4];
  const medidas = [];
  for (const [indice, pedidos] of uso.entries()) {
    const inicio = AGORA.getTime() + (indice + 1) * dia;
    await cenario.sql(
      origem.base,
      `
      INSERT INTO identity.verification (identifier, value, "expiresAt", "createdAt", "updatedAt")
      SELECT 'codigo-sintetico-' || $3::text || '-' || h, 'sintetico',
             $1::timestamptz + h * interval '1 hour' + interval '10 minutes',
             $1::timestamptz + h * interval '1 hour',
             $1::timestamptz + h * interval '1 hour'
        FROM generate_series(0, $2::int - 1) AS h
    `,
      [new Date(inicio), pedidos, indice],
    );
    await cenario.sql(origem.base, NOVA_TAREFA, [`tarefa do dia ${indice}`]);
    medidas.push(await rodar(new Date(inicio + 18 * hora)));
    const limpeza = new Date(inicio + 27 * hora);
    const corte = new Date(limpeza.getTime() - 9 * hora - dia);
    await cenario.sql(
      origem.base,
      `
      DELETE FROM identity.verification WHERE id IN (
        SELECT id FROM identity.verification WHERE "expiresAt" < $1 LIMIT 1000
      )
    `,
      [corte],
    );
    medidas.push(await rodar(limpeza));
  }

  expect(medidas.map(({ tipo }) => tipo)).toEqual(Array.from({ length: 30 }, () => "trecho"));
  const alvo = cenario.baseNova();
  await restaurar({
    armazem,
    destino: cenario.servidor(alvo),
    armazenamento: cenario.arquivos,
    agora: () => new Date(AGORA.getTime() + uso.length * dia + 27 * hora),
  });
  expect(await titulos(alvo)).toEqual(await titulos(origem.base));
  expect(await cenario.sql(alvo, "SELECT id FROM identity.verification")).toEqual([]);
  const vazios = medidas.filter(({ mudancas }) => mudancas === 0);
  console.log(
    "Prova local de limpeza",
    JSON.stringify({
      rodadas: medidas.length,
      completas: medidas.filter(({ tipo }) => tipo === "completa").length,
      bytesDeSaida: medidas.reduce((soma, copia) => soma + copia.bytesDoBanco, 0),
      bytesPorTrechoVazio: vazios.map(({ bytesDoBanco }) => bytesDoBanco),
    }),
  );
});

it("o diagnóstico da conferência aponta a tabela divergente", async () => {
  const origem = await cenario.origem();
  const esperado = await resumoDoBanco(origem.servidor);
  esperado["public.tasks"] = { linhas: -1, conteudo: "" };
  const conexao = await origem.servidor.administrar();
  try {
    await expect(conferirResumo(conexao, esperado)).rejects.toMatchObject({
      code: "RESUMO_DIVERGENTE",
      tabela: "public.tasks",
    });
  } finally {
    await conexao.end();
  }
});

async function semearTranscricao(base: string, titular: string) {
  await cenario.sql(
    base,
    `
    WITH entrada AS (
      INSERT INTO drive_entries (owner_id, id, name, modified_at, channel)
      VALUES ($1, gen_random_uuid(), 'Transcrição sintética da recuperação', now(), 'timbro')
      RETURNING owner_id, id
    ), documento AS (
      INSERT INTO drive_transcripts (owner_id, id, content, stored_size)
      SELECT owner_id, id, $2::jsonb, octet_length($2::text) FROM entrada
      RETURNING owner_id, id
    ), derivados AS (
      INSERT INTO meeting_derivatives (owner_id, id, transcript_id, source_revision, kind, content, created_at)
      SELECT owner_id, gen_random_uuid(), id, 1, 'resumo', '{"pontos":[]}'::jsonb, now() FROM documento
    ), estado_do_resumo AS (
      INSERT INTO meeting_summary_state (owner_id, id, source_revision, status, changed_at)
      SELECT owner_id, id, 1, 'pronto', now() FROM documento
    ), publicacao AS (
      INSERT INTO meeting_publications
        (owner_id, id, session_id, client_id, mode, notice_version, authorized_at, document_id, digest)
      SELECT owner_id, $3, $4, 'timbro-sintetico', 'manual', '1', now(), id,
             decode(repeat('01', 32), 'hex')
      FROM documento
      RETURNING owner_id, client_id, id, document_id
    ), trabalho AS (
      INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
      SELECT owner_id, gen_random_uuid(), 'reunioes', 'transcricao', document_id, now() FROM publicacao
    )
    INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
    SELECT owner_id, client_id, gen_random_uuid(), id, now() FROM publicacao
  `,
    [
      titular,
      JSON.stringify(transcricaoSintetica),
      transcricaoSintetica.publicationId,
      transcricaoSintetica.sessionId,
    ],
  );
}

it("cada tabela de dados do catálogo leva uma linha pelo trecho", async () => {
  const origem = await cenario.origem({ semear: false });
  const { armazem } = destino();
  const rodar = (minutos: number) =>
    copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(minutos),
    });
  const completas = await rodar(0);
  const antes = await resumoDoBanco(origem.servidor);

  await semear(cenario.servico(origem.base));
  const [a] = await titulares(origem.servidor);
  await cenario.aparelho(origem.base, a as string);
  const pessoa = { email: "a@exemplo.invalid", titular: a as string };
  await semearDriveELivro(cenario.servico(origem.base), pessoa);
  await semearAgenda(cenario.servico(origem.base), pessoa);
  await enviarArquivo(cenario.servico(origem.base), cenario.arquivos, {
    email: "a@exemplo.invalid",
    conteudo: pdf("catálogo"),
  });
  // A migração já fornece a única linha da época. A atualização viaja no trecho.
  await cenario.sql(origem.base, "UPDATE sync_meta.journal_epoch SET epoch = gen_random_uuid()");

  // As tabelas que a API desse ensaio não aciona ainda precisam de um exemplar.
  for (const sql of [
    `INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
       SELECT owner_id, repeat('a', 43), decode(repeat('ab', 32), 'hex'), true, now() + interval '1 day'
       FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO activity_private.action_series (series, commands)
       VALUES (repeat('a', 64), ARRAY['criarTarefa'])`,
    `INSERT INTO activity_private.active_people_daily (series, day, active_people)
       VALUES (repeat('a', 64), (now() AT TIME ZONE 'UTC')::date, 1)`,
    `INSERT INTO operation_diagnostics.events (request_id, event, code, observed_at, server_error, record)
       VALUES (gen_random_uuid(), 'consulta', 'indisponivel', now(), true, '{}'::jsonb)`,
    `UPDATE operation_diagnostics.episodes SET active = true WHERE code = 'erros_do_servidor'`,
    `INSERT INTO operation_diagnostics.alerts (code, count, observed_at)
       VALUES ('erros_do_servidor', 5, now())`,
    `INSERT INTO operation_diagnostics.account_usage (day, account_ref, event, count)
       SELECT current_date, diagnostic_ref, 'consulta', 1 FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO operation_diagnostics.usage_totals (day, event, name, module, channel, code, count, duration_ms)
       VALUES (current_date, 'consulta', 'listaSintetica', 'sintetico', 'web', 'ok', 1, 10)`,
    `INSERT INTO identity.jwks ("publicKey", "privateKey", "createdAt")
       VALUES ('chave pública sintética', 'chave privada sintética', now())`,
    `INSERT INTO identity."oauthResource" (identifier, name)
       VALUES ('recurso-sintetico', 'Recurso sintético')`,
    `INSERT INTO identity."oauthClientResource" ("clientId", "resourceId")
       SELECT "clientId", 'recurso-sintetico' FROM identity."oauthClient"`,
    `INSERT INTO identity."oauthConsent" ("clientId", "userId", scopes, "createdAt", "updatedAt")
       SELECT "clientId", (SELECT owner_id FROM accounts ORDER BY owner_id LIMIT 1), '[]', now(), now()
         FROM identity."oauthClient"`,
    `INSERT INTO identity."oauthClientAssertion" ("expiresAt") VALUES (now() + interval '1 hour')`,
    `INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at)
       SELECT repeat('r', 43), owner_id, now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.password_attempt (id, account_hash, group_hash, network_hash, created_at, outcome)
       VALUES (gen_random_uuid(), repeat('a', 43), repeat('g', 43), repeat('b', 43), now(), 'failed')`,
    `INSERT INTO identity.password_denial (subject_hash, attempts, expires_at)
       VALUES (repeat('a', 43), 1, now() + interval '15 minutes')`,
    `INSERT INTO identity.used_challenge (proof_hash, expires_at)
       VALUES (repeat('p', 43), now() + interval '5 minutes')`,
    `INSERT INTO identity.recovery_rate_limit (subject_hash, accepted_at, attempts, allowed, expires_at)
       VALUES (repeat('h', 43), ARRAY[now()], 1, true, now() + interval '1 hour')`,
    `INSERT INTO identity.recovery_network_rate_limit (scope, subject_hash, window_end, attempts)
       VALUES ('network', repeat('q', 43), now() + interval '1 hour', 1)`,
    `INSERT INTO identity.registration_rate_limit (scope, subject_hash, window_end, attempts)
       VALUES ('network', repeat('n', 43), now() + interval '1 hour', 1)`,
    `INSERT INTO identity.email_confirmation
       (owner_id, token_hash, code_hash, address_hash, created_at, expires_at)
       SELECT owner_id, repeat('c', 43), repeat('d', 43), repeat('e', 43), now(), now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_delivery_rate (address_hash, kind, created_at)
       VALUES (repeat('e', 43), 'confirmacao', now())`,
    `INSERT INTO identity.pending_email_change (owner_id, address, requested_at)
       SELECT owner_id, 'novo@sintetico.invalid', now() FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.separated_access (user_id, separated_at, expires_at)
       SELECT owner_id, now(), now() + interval '30 days' FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.unconfirmed_recovery (token_hash, owner_id, address_hash, expires_at)
       SELECT repeat('u', 43), owner_id, repeat('e', 43), now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_outbox
         (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)
       SELECT gen_random_uuid(), owner_id, 'recuperacao', repeat('e', 43), decode('00', 'hex'),
         now(), now() + interval '1 hour' FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO identity.email_sent (id, address_hash, kind, sent_at)
       VALUES (gen_random_uuid(), repeat('e', 43), 'recuperacao', now())`,
    `INSERT INTO identity.email_suppression (address_hash, reason, expires_at)
       VALUES (repeat('s', 43), 'devolvido', now() + interval '1 day')`,
    `INSERT INTO identity.email_count (day, outcome, total) VALUES ('2026-03-16', 'enviado', 1)`,
    `INSERT INTO operation_switches.changes (kind, target, enabled, note, changed_by)
       VALUES ('module', 'agenda', true, 'ensaio sintetico', 'responsavel')`,
    `INSERT INTO operation_switches.overdue_alerts (change_id, alerted_at)
       SELECT id, now() FROM operation_switches.changes LIMIT 1`,
    `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at)
       SELECT owner_id, 'pedido', now(), now() FROM accounts ORDER BY owner_id DESC LIMIT 1`,
    `INSERT INTO identity.deleted_account_tokens (token_hash, expires_at)
       VALUES (repeat('t', 43), now() + interval '1 day')`,
    `INSERT INTO identity.answered_consent (request_hash, expires_at)
       VALUES (repeat('a', 43), now() + interval '10 minutes')`,
    // O aparelho do app, que o ajudante de aparelho autorizado não cria.
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
       SELECT owner_id, 'app-mac', repeat('b', 43), 'Mac sintético', '1.0.0', now()
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO task_positions (owner_id, task_id, position)
       SELECT owner_id, id, repeat('4', 32) FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO projects (owner_id, id, name, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Projeto sintético', now(), now(), 'web'
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO project_tasks (owner_id, task_id, project_id, version, changed_at, changed_channel)
       SELECT t.owner_id, t.id, p.id, 2, now(), 'web'
         FROM tasks t JOIN projects p ON p.owner_id = t.owner_id ORDER BY t.id LIMIT 1`,
    `INSERT INTO project_links
         (owner_id, id, project_id, kind, target_id, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'nota', gen_random_uuid(), now(), now(), 'web'
         FROM projects ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO work_notes
         (owner_id, id, version, work_id, note_id, chapter, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, id, gen_random_uuid(), 4, now(), now(), 'web'
         FROM works ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       SELECT owner_id, gen_random_uuid(), 'ensaio', 'tarefa', id, now() FROM tasks LIMIT 1`,
    `INSERT INTO external_operations
         (owner_id, id, kind, provider, connection_id, content, changed_channel, changed_at, proposed_at)
       SELECT owner_id, gen_random_uuid(), 'enviar', 'simulado', gen_random_uuid(), '{}', 'web', now(), now()
         FROM accounts LIMIT 1`,
    `INSERT INTO account_exports (owner_id, id, requested_at, source_plan)
       SELECT owner_id, gen_random_uuid(), now(), ARRAY['identidade:perfil'] FROM accounts LIMIT 1`,
    `INSERT INTO account_export_files (owner_id, export_id, attempt_id, kind, source, position, size)
       SELECT owner_id, id, gen_random_uuid(), 'fragment', 0, 1, 1 FROM account_exports LIMIT 1`,
    `INSERT INTO account_export_file_plan (owner_id, export_id, position, metadata)
       SELECT owner_id, id, 1, '{"name":"arquivo sintético"}' FROM account_exports LIMIT 1`,

    `INSERT INTO ai_permissions (owner_id, id, source_module, policy, enabled, version,
         changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'tarefas', 'prova', TRUE, 1, now(), 'web'
         FROM accounts LIMIT 1`,
    `INSERT INTO ai_usage (owner_id, id, month, requested_at, sources, reserved_cents,
         tokens, cost_cents)
       SELECT owner_id, gen_random_uuid(), '2026-03', now(), ARRAY['modulo:tarefas'], 1, 15, 1
         FROM accounts LIMIT 1`,
    `INSERT INTO storage_private.removal_queue (storage_key, remove_after)
       VALUES (gen_random_uuid(), now() + interval '1 day')`,
    `INSERT INTO habits (owner_id, id, name, started_on, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Hábito sintético', '2026-03-18', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO habit_goals (owner_id, habit_id, effective_from, weekly_target)
       SELECT owner_id, id, '2026-03-16', 3 FROM habits`,
    `INSERT INTO module_settings (owner_id, id, module, hidden, disabled, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'habitos', TRUE, FALSE, now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
       SELECT owner_id, 'tarefa', id, ' sintetica', ' sintetica', now()
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO search_recents (owner_id, id, entity_type, entity_id, opened_at)
       SELECT owner_id, gen_random_uuid(), 'tarefa', id, now()
         FROM tasks ORDER BY owner_id, id LIMIT 1`,
    `INSERT INTO habit_marks (owner_id, habit_id, marked_on, created_at)
       SELECT owner_id, id, '2026-03-18', now() FROM habits`,
    `INSERT INTO habit_pauses (owner_id, habit_id, reason, starts_on)
       SELECT owner_id, id, 'pause', '2026-03-19' FROM habits`,
    `INSERT INTO captures
         (owner_id, id, version, content, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, 'Captura sintética', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO notebooks
         (owner_id, id, version, name, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, 'Caderno sintético', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO notes
         (owner_id, id, version, notebook_id, title, content, first_line, created_at, changed_at,
          changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, id, 'Nota sintética', '{"version":1,"blocks":[]}', '',
              now(), now(), 'web'
         FROM notebooks LIMIT 1`,
    `INSERT INTO note_versions
         (owner_id, id, version, note_id, title, content, written_channel, created_at, changed_at,
          changed_channel)
       SELECT owner_id, gen_random_uuid(), 1, id, 'Versão sintética', '{"version":1,"blocks":[]}',
              'web', now(), now(), 'web'
         FROM notes LIMIT 1`,
    `INSERT INTO notices (owner_id, id, item_type, item_id, mark, due_at, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'tarefa', gen_random_uuid(), '2026-03-18T09:00|na_hora',
              '2026-03-18T12:00:00Z', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO notice_choices (owner_id, item_id, item_type, lead, chosen_at, changed_channel)
       SELECT owner_id, item_id, item_type, 'na_hora', now(), 'web' FROM notices`,
    `INSERT INTO notice_types (owner_id, id, item_type, enabled, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'tarefa', TRUE, now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO bills (owner_id, id, name, amount_cents, due_on, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Energia sintética', 14800, '2026-03-18', now(), now(),
              'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO bill_series (owner_id, id, name, amount_cents, direction, frequency, starts_on,
         month_day, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Internet sintética', 11990, 'pagar', 'mensal',
              '2026-03-18', 18, now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO bill_payments (owner_id, id, bill_id, amount_cents, paid_on, created_at)
       SELECT owner_id, gen_random_uuid(), id, amount_cents, '2026-03-17', now() FROM bills`,
    `INSERT INTO bank_accounts (owner_id, id, name, kind, initial_cents, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Corrente sintética', 'corrente', 100000, now(), now(),
              'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description,
         account_id, origin, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), 'saida', 5000, '2026-03-17', 'Almoço sintético', id,
              'manual', now(), now(), 'web'
         FROM bank_accounts`,
    `INSERT INTO budgets (owner_id, id, month, limits, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), '2026-03', '{"moradia": 90000}', now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO savings_goals (owner_id, id, name, target_cents, due_on, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Meta sintética', 100000, '2026-12-31', now(), now(),
              'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO goal_contributions (owner_id, id, goal_id, amount_cents, contributed_on,
         created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 5000, '2026-03-17', now(), now(), 'web'
         FROM savings_goals`,
    `INSERT INTO credit_cards (owner_id, id, name, closing_day, due_day, created_at, changed_at,
         changed_channel)
       SELECT owner_id, gen_random_uuid(), 'Cartão sintético', 25, 5, now(), now(), 'web'
         FROM accounts ORDER BY owner_id LIMIT 1`,
    `INSERT INTO card_purchases (owner_id, id, card_id, description, category, amount_cents,
         installments, bought_on, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'Compra sintética', 'outros', 30000, 1,
              '2026-03-10', now(), now(), 'web'
         FROM credit_cards`,
    `INSERT INTO card_items (owner_id, id, card_id, purchase_id, kind, installment, installments,
         description, category, amount_cents, invoice_month, closes_on, due_on, occurred_on,
         created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), card_id, id, 'parcela', 1, 1, description, category,
              amount_cents, '2026-04', '2026-03-25', '2026-04-05', bought_on, now(), now(), 'web'
         FROM card_purchases`,
    `INSERT INTO card_payments (owner_id, id, card_id, ledger_id, linked, amount_cents, paid_on,
         created_at, changed_at, changed_channel)
       SELECT c.owner_id, gen_random_uuid(), c.id, l.id, TRUE, 5000, l.occurred_on, now(), now(),
              'web'
         FROM credit_cards c JOIN ledger_entries l USING (owner_id) LIMIT 1`,
    `INSERT INTO card_payment_parts (owner_id, payment_id, invoice_month, category, amount_cents)
       SELECT owner_id, id, '2026-04', 'outros', amount_cents FROM card_payments`,
    `INSERT INTO statement_import_maps (owner_id, account_id, mapping, changed_at)
       SELECT owner_id, id, '{"data":"dia_mes_ano"}'::jsonb, now() FROM bank_accounts`,
    `INSERT INTO statement_import_batches
         (owner_id, id, account_id, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, now(), now(), 'web' FROM bank_accounts`,
    `INSERT INTO statement_import_rows
         (owner_id, batch_id, account_id, row_number, occurred_on, description, amount_cents,
          occurrence, action, entry_id, entry_version)
       SELECT owner_id, id, account_id, 1, '2026-03-17', 'Extrato sintético', -5000, 1,
              'create', NULL, NULL FROM statement_import_batches`,
    `INSERT INTO money_preferences (owner_id, version, hidden, changed_at, changed_channel)
       SELECT owner_id, 2, TRUE, now(), 'web' FROM accounts ORDER BY owner_id LIMIT 1`,
    `UPDATE migrations.applied SET applied_at = applied_at + interval '1 second'
       WHERE name = (SELECT min(name) FROM migrations.applied)`,
  ]) {
    await cenario.sql(origem.base, sql);
  }

  // A cópia trata as credenciais como bytes opacos. Os bytes do ensaio são sintéticos.
  const envelope = Buffer.alloc(61);
  envelope[0] = 1;
  await cenario.sql(
    origem.base,
    `INSERT INTO vaults (
       owner_id, id, vault_id, version, format, state, kdf, password_salt,
       password_envelope, password_verifier_hash, recovery_envelope, recovery_verifier_hash,
       key_proof_hash, pass_proof_hash, changed_at, changed_channel
     ) VALUES ($1, gen_random_uuid(), gen_random_uuid(), 1, 1, 'unconfirmed', '{}',
               $2, $3, $4, $3, $4, $4, $4, now(), 'web')`,
    [a, Buffer.alloc(16), envelope, Buffer.alloc(32)],
  );
  for (const sql of [
    `INSERT INTO activity_private.useful_activity (owner_id, day, series)
       VALUES ($1, (now() AT TIME ZONE 'UTC')::date, repeat('a', 64))`,
    `INSERT INTO activity_private.test_accounts (owner_id) VALUES ($1)`,
    `INSERT INTO vault_retired_ids (owner_id, vault_id) VALUES ($1, gen_random_uuid())`,
    `INSERT INTO connections
       (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), 'google', 'conta-da-copia',
               'Conta sintética para a cópia', now(), now(), 'web')`,
    // ClickUp: aqui só importa cada tabela levar uma linha, e a conexão já criada serve a todas.
    `INSERT INTO clickup_task_links (owner_id, id, workspace_id, external_id)
       VALUES ($1, gen_random_uuid(), 'espaco-sintetico', 'tarefa-externa')`,
    `INSERT INTO clickup_task_access (owner_id, task_id, connection_id, content)
       SELECT l.owner_id, l.id, c.id, '{}'::jsonb
         FROM clickup_task_links l JOIN connections c USING (owner_id) WHERE l.owner_id = $1`,
    `INSERT INTO clickup_task_positions (owner_id, task_id, position)
       SELECT owner_id, id, repeat('4', 32) FROM clickup_task_links WHERE owner_id = $1`,
    `INSERT INTO clickup_catalog
       (owner_id, id, connection_id, workspace_id, kind, external_id, space_id, name, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 'list', 'lista-sintetica',
              'area-sintetica', 'Lista sintética', now(), 'web'
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO clickup_loads
       (owner_id, id, connection_id, workspace_id, generation, assignee_id, selected_lists, closed_since, started_at)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 1, 'pessoa-sintetica', '[]'::jsonb,
              now(), now()
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO clickup_load_items (owner_id, connection_id, workspace_id, external_id, content)
       SELECT owner_id, connection_id, workspace_id, 'tarefa-externa', '{}'::jsonb
         FROM clickup_loads WHERE owner_id = $1`,
    `INSERT INTO clickup_discoveries (owner_id, id, connection_id, generation, started_at)
       SELECT owner_id, gen_random_uuid(), id, 1, now() FROM connections WHERE owner_id = $1`,
    `INSERT INTO clickup_status_groups
       (owner_id, id, connection_id, workspace_id, original_status, local_group, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 'aberta', 'open', now(), 'web'
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO connection_permissions (owner_id, connection_id, permission)
       SELECT owner_id, id, 'consultar_calendarios' FROM connections WHERE owner_id = $1`,
    `INSERT INTO google_calendars
       (owner_id, id, connection_id, external_id, name, visible, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'calendario-da-copia', 'Calendário sintético',
              true, now(), 'web'
         FROM connections WHERE owner_id = $1 AND service = 'google'`,
    `INSERT INTO google_drive_items (owner_id, id, connection_id, external_id, created_at, changed_at, changed_channel)
       SELECT owner_id, gen_random_uuid(), id, 'arquivo-da-copia', now(), now(), 'web'
         FROM connections WHERE owner_id = $1 AND service = 'google'`,
    `INSERT INTO google_events (owner_id, id, calendar_id, external_id, title, start_day, end_day, changed_at)
       SELECT owner_id, gen_random_uuid(), id, 'evento-da-copia', 'Evento sintético', '2026-03-16', '2026-03-17', now()
         FROM google_calendars WHERE owner_id = $1`,
    `INSERT INTO agenda_google_preferences (owner_id,version,own_visible,hidden_connections,categories,changed_at,changed_channel)
       SELECT owner_id, 2, true, ARRAY[id], '{"convite-sintetico":"work"}'::jsonb, now(), 'web' FROM connections WHERE owner_id = $1 LIMIT 1`,
    `INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation, full_reload, since_at, page_token, payload, started_at)
       SELECT owner_id, id, gen_random_uuid(), 1, true, now(), 'pagina-sintetica', '[{"title":"Evento temporário"}]'::jsonb, now()
         FROM google_calendars WHERE owner_id = $1`,
    `INSERT INTO connection_requests
       (owner_id, id, service, connection_id, state_hash, session_hash, created_at, expires_at)
       SELECT owner_id, gen_random_uuid(), service, id, decode(repeat('12', 32), 'hex'),
              decode(repeat('34', 32), 'hex'), now(), now() + interval '10 minutes'
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO connection_request_starts (owner_id, id, session_hash, created_at)
       SELECT owner_id, gen_random_uuid(), decode(repeat('34', 32), 'hex'), now()
         FROM connections WHERE owner_id = $1`,
    `INSERT INTO connection_revocations (owner_id, id, service, external_id)
       VALUES ($1, gen_random_uuid(), 'agenda-simulada', 'outra-conta-sintetica')`,
    `INSERT INTO connection_private.connection_secrets (owner_id, id, key_number, sealed)
       SELECT owner_id, id, 1, decode(repeat('ab', 32), 'hex')
         FROM connections WHERE owner_id = $1
       UNION ALL
       SELECT owner_id, id, 1, decode(repeat('cd', 32), 'hex')
         FROM connection_revocations WHERE owner_id = $1
       UNION ALL
       SELECT owner_id, id, 1, decode(repeat('ef', 32), 'hex')
         FROM connection_requests WHERE owner_id = $1`,
    `INSERT INTO clickup_notice_channels (owner_id, id, connection_id, workspace_id, generation, health, checked_at)
       SELECT owner_id, gen_random_uuid(), id, 'espaco-sintetico', 1, 'active', now()
       FROM connections WHERE owner_id = $1 AND service = 'google'`,
    `INSERT INTO connection_private.connection_secrets (owner_id, id, key_number, sealed)
       SELECT owner_id, id, 1, decode(repeat('ef', 32), 'hex') FROM clickup_notice_channels WHERE owner_id = $1`,
    `INSERT INTO clickup_notice_events (owner_id, channel_id, event_id, task_id, sequence, received_at)
       SELECT owner_id, id, 'aviso-sintetico', 'tarefa-sintetica', 2, now()
       FROM clickup_notice_channels WHERE owner_id = $1`,
    `INSERT INTO clickup_notice_watermarks (owner_id, channel_id, task_id, sequence)
       SELECT owner_id, id, 'tarefa-sintetica', 2 FROM clickup_notice_channels WHERE owner_id = $1`,
    `INSERT INTO clickup_notice_pending (owner_id, channel_id, task_id, sequence)
       SELECT owner_id, id, 'tarefa-sintetica', 2 FROM clickup_notice_channels WHERE owner_id = $1`,
    `INSERT INTO clickup_notice_losses (owner_id, task_id, connection_id, lost_at)
       SELECT l.owner_id, l.id, c.id, now() FROM clickup_task_links l
       JOIN connections c ON c.owner_id = l.owner_id AND c.service = 'google' WHERE l.owner_id = $1`,
    `INSERT INTO vault_items (owner_id, item_id, version, envelope, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), 1, decode('01' || repeat('00', 284), 'hex'), now(), 'web')`,
    `INSERT INTO private_access_attempts (owner_id, scope, resource_id, channel, failures)
       VALUES ($1, 'sintetico', gen_random_uuid(), 'senha', 1)`,
    `INSERT INTO private_access_epochs (owner_id, scope, resource_id)
       VALUES ($1, 'sintetico', gen_random_uuid())`,
    `INSERT INTO private_access_passes
       (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
       VALUES ($1, 'sintetico', gen_random_uuid(), 1, gen_random_uuid(), repeat('a', 43),
               decode(repeat('ab', 32), 'hex'), now() + interval '5 minutes')`,
    `INSERT INTO connection_account_deletions (owner_id, started_at)
       SELECT owner_id, now() FROM accounts WHERE owner_id <> $1 LIMIT 1`,
    `INSERT INTO panel_profiles (owner_id, state, version, changed_at, changed_channel)
     VALUES ($1, '{"selected":"01990000-0000-7000-8000-000000000001","profiles":[]}', 2, now(), 'web')`,
    `INSERT INTO appearance
       (owner_id, theme, transparency, reduce_motion, version, changed_at, changed_channel)
     VALUES ($1, 'grafite', false, true, 2, now(), 'web')`,
    `INSERT INTO shortcut_choices (owner_id, combos, version, changed_at, changed_channel)
     VALUES ($1, '{"tarefas.nova":null}', 2, now(), 'web')`,
  ]) {
    await cenario.sql(origem.base, sql, [a]);
  }

  await semearTranscricao(origem.base, a as string);
  await cenario.sql(
    origem.base,
    `INSERT INTO meeting_calendar_rules (owner_id,id,calendar_id,enabled,changed_at,changed_channel)
    SELECT owner_id,gen_random_uuid(),id,true,now(),'web' FROM google_calendars WHERE owner_id=$1 LIMIT 1`,
    [a],
  );
  await cenario.sql(
    origem.base,
    `INSERT INTO meeting_occurrence_refs
    (owner_id,id,rule_id,rule_version,device_id,occurrence_key,occurrence_version,starts_at,ends_at,expires_at)
    SELECT owner_id,gen_random_uuid(),id,version,repeat('a',43),'evento-sintetico','v1',now(),now(),now()+interval '30 days'
    FROM meeting_calendar_rules WHERE owner_id=$1 LIMIT 1`,
    [a],
  );
  await cenario.sql(
    origem.base,
    `INSERT INTO meeting_event_links
    (owner_id,document_id,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,changed_at,changed_channel)
    SELECT t.owner_id,t.id,c.id,'evento-sintetico','v1',now(),now(),now(),'web'
    FROM drive_transcripts t JOIN google_calendars c ON c.owner_id=t.owner_id WHERE t.owner_id=$1 LIMIT 1`,
    [a],
  );

  const catalogo = await cenario.sql<{ tabela: string }>(
    origem.base,
    `SELECT n.nspname || '.' || c.relname AS tabela
       FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p')
        AND left(n.nspname, 3) <> 'pg_'
        AND n.nspname NOT IN ('recovery', 'information_schema')
        AND NOT (n.nspname = 'identity' AND c.relname IN ('daily_network_key', 'password_attempt', 'password_denial', 'registration_daily_slot'))
      ORDER BY tabela`,
  );
  const esperado = await resumoDoBanco(origem.servidor);
  expect(Object.keys(esperado).sort()).toEqual(catalogo.map(({ tabela }) => tabela).sort());
  for (const { tabela } of catalogo) {
    expect(esperado[tabela]?.linhas, tabela).toBeGreaterThan(0);
    expect(esperado[tabela], tabela).not.toEqual(antes[tabela]);
  }

  const rodada = await rodar(30);
  expect(rodada.tipo).toBe("trecho");
  const publicado = lerPonto(armazem, rodada.ponto);
  expect(publicado.full).toBe(lerPonto(armazem, completas.ponto).full);
  const alvo = cenario.servidor(cenario.baseNova());
  await montar(armazem, alvo, publicado);
  const admin = await alvo.administrar();
  try {
    expect(await resumoNaConexao(admin)).toEqual(esperado);
  } finally {
    await admin.end();
  }
});

describe("dados do trecho", () => {
  it("leva 150 mil mudanças de uma tabela sem estourar a pilha", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(origem.base, "CREATE TABLE rajada (id integer PRIMARY KEY)");
    await instalarCaptura(origem.servidor);
    const rodada = (minutos: number) =>
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(minutos),
      });
    await rodada(0);
    await cenario.sql(origem.base, "INSERT INTO rajada SELECT generate_series(1, 150000)");
    expect(await rodada(5)).toMatchObject({ tipo: "trecho", mudancas: 150000 });
    const base = await restaurarEmBaseNova(armazem);
    expect(await cenario.sql(base, "SELECT count(*)::int, min(id), max(id) FROM rajada")).toEqual([
      { count: 150000, min: 1, max: 150000 },
    ]);
  }, 60_000);

  it("repõe colunas graváveis e preserva identidade e valores gerados no trecho", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(
      origem.base,
      `
      CREATE TABLE tabela_gerada (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        removida integer,
        paginas integer NOT NULL,
        dobro integer GENERATED ALWAYS AS (paginas * 2) STORED,
        mais_um integer GENERATED ALWAYS AS (paginas + 1) VIRTUAL
      );
      ALTER TABLE tabela_gerada DROP COLUMN removida`,
    );
    await instalarCaptura(origem.servidor);
    const rodada = (minutos: number) =>
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(minutos),
      });
    await rodada(0);
    await cenario.sql(origem.base, "INSERT INTO tabela_gerada (paginas) VALUES (30)");
    expect((await rodada(5)).tipo).toBe("trecho");
    await cenario.sql(origem.base, NOVA_TAREFA, ["tarefa posterior"]);
    expect((await rodada(8)).tipo).toBe("trecho");

    const base = await restaurarEmBaseNova(armazem);
    expect(
      await cenario.sql(base, "SELECT id, paginas, dobro, mais_um FROM tabela_gerada"),
    ).toEqual([{ id: "1", paginas: 30, dobro: 60, mais_um: 31 }]);
    expect(await titulos(base)).toContain("tarefa posterior");
    expect(
      await cenario.sql(base, "INSERT INTO tabela_gerada (paginas) VALUES (40) RETURNING id"),
    ).toEqual([{ id: "2" }]);
    await consolidar({ armazem, oficina: cenario.servidor(cenario.baseNova()) });
    const consolidada = await restaurarEmBaseNova(armazem);
    expect(await cenario.sql(consolidada, "SELECT id, dobro, mais_um FROM tabela_gerada")).toEqual([
      { id: "1", dobro: 60, mais_um: 31 },
    ]);
  });

  it("preserva uma chave bigint além da precisão do Number na coleta e na aplicação", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(
      origem.base,
      "CREATE TABLE chave_grande (id bigint PRIMARY KEY, medida bigint)",
    );
    await instalarCaptura(origem.servidor);
    const rodada = (minutos: number) =>
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(minutos),
      });

    await rodada(0);
    const id = "9007199254740993";
    const medida = "9223372036854775807";
    const vizinha = { id: "9007199254740992", medida: "5" };
    await cenario.sql(origem.base, "INSERT INTO chave_grande VALUES ($1, $2), ($3, $4)", [
      id,
      medida,
      vizinha.id,
      vizinha.medida,
    ]);
    expect((await rodada(5)).tipo).toBe("trecho");

    const leitura = (base: string) =>
      cenario.sql(base, "SELECT id::text, medida::text FROM chave_grande ORDER BY chave_grande.id");
    expect(await leitura(await restaurarEmBaseNova(armazem))).toEqual([vizinha, { id, medida }]);

    await cenario.sql(origem.base, "DELETE FROM chave_grande WHERE id = $1", [id]);
    expect((await rodada(8)).tipo).toBe("trecho");
    expect(await leitura(await restaurarEmBaseNova(armazem))).toEqual([vizinha]);
  });

  it.each([
    { removidas: 2, repostas: false, tipo: "trecho" },
    { removidas: 3, repostas: true, tipo: "completa" },
    { removidas: 4, repostas: false, tipo: "completa" },
  ])(
    "ao remover $removidas de quatro chaves, publica $tipo",
    async ({ removidas, repostas, tipo }) => {
      const origem = await cenario.origem();
      const { armazem } = destino();
      await cenario.sql(origem.base, "CREATE TABLE chaves_removidas (id int PRIMARY KEY)");
      await instalarCaptura(origem.servidor);
      await cenario.sql(origem.base, "INSERT INTO chaves_removidas SELECT generate_series(1, 4)");
      const rodar = (minutos: number) =>
        copiar({
          origem: origem.servidor,
          armazem,
          armazenamento: cenario.arquivos,
          agora: () => DEPOIS(minutos),
        });
      const anterior = await rodar(0);
      await cenario.sql(origem.base, "DELETE FROM chaves_removidas WHERE id <= $1", [removidas]);
      if (repostas) {
        await cenario.sql(origem.base, "INSERT INTO chaves_removidas VALUES (5), (6), (7)");
      }
      const rodada = await rodar(5);
      expect(rodada.tipo).toBe(tipo);
      const ponto = lerPonto(armazem, rodada.ponto);
      if (tipo === "completa") {
        expect(rodada.motivo).toMatch(/mais da metade.*public.chaves_removidas/);
        expect(ponto.segments).toEqual([]);
        expect(ponto.full).not.toBe(lerPonto(armazem, anterior.ponto).full);
      } else {
        expect(rodada.motivo).toBeNull();
        expect(ponto.segments).toHaveLength(1);
      }
      const base = await restaurarEmBaseNova(armazem);
      const leitura = (bd: string) =>
        cenario.sql(bd, "SELECT id FROM chaves_removidas ORDER BY id");
      expect(await leitura(base)).toEqual(await leitura(origem.base));
    },
  );

  it("expõe só código, tabela e passo quando o Postgres recusa uma linha do trecho", async () => {
    const { armazem } = await doisPontos();
    const base = cenario.baseNova();
    const servidor = cenario.servidor(base);
    const marcador = "conteudo-sintetico-na-falha";
    const erroBruto = Object.assign(new Error(marcador), {
      code: "23505",
      detail: marcador,
      hint: marcador,
      where: marcador,
      internalQuery: marcador,
    });

    const resultado = await restaurar({
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(40),
      destino: {
        ...servidor,
        async administrar(banco) {
          const conexao = await servidor.administrar(banco);
          return new Proxy(conexao, {
            get(alvo, propriedade) {
              if (propriedade === "query") {
                return (texto: string, ...argumentos: unknown[]) => {
                  if (texto.startsWith('INSERT INTO "public"."tasks"')) throw erroBruto;
                  return Reflect.apply(alvo.query, alvo, [texto, ...argumentos]);
                };
              }
              const valor = Reflect.get(alvo, propriedade);
              return typeof valor === "function" ? valor.bind(alvo) : valor;
            },
          });
        },
      },
    }).catch((erro: unknown) => erro);

    expect(resultado).toMatchObject({
      code: "23505",
      tabela: "public.tasks",
      passo: "inserir trecho",
    });
    for (const saida of [String(resultado), inspect(resultado), JSON.stringify(resultado)]) {
      expect(saida).not.toContain(marcador);
    }
    await expect(cenario.conectarComoServico(base)).rejects.toMatchObject({ code: "42501" });
  });
});

describe("trilha das mudanças", () => {
  it("leva só o que mudou, inclusive exclusões, e o ponto volta igual à origem", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(
      origem.base,
      `INSERT INTO tasks (owner_id, id, title, description, created_at, changed_at, changed_channel)
         SELECT owner_id, gen_random_uuid(), 'volume ' || n, repeat(md5(n::text), 30), now(), now(), 'web'
           FROM accounts, generate_series(1, 200) AS n`,
    );
    const completa = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });

    await cenario.sql(origem.base, NOVA_TAREFA, ["criada depois"]);
    await cenario.sql(
      origem.base,
      "UPDATE tasks SET title = 'editada' WHERE title = 'Revisar notas'",
    );
    await cenario.sql(origem.base, "DELETE FROM tasks WHERE title = 'Separar documentos'");
    const trecho = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(30),
    });

    expect(trecho.tipo).toBe("trecho");
    expect(trecho.bytesDoBanco).toBeLessThan(completa.bytesDoBanco / 5);
    const base = await restaurarEmBaseNova(armazem, 40);
    expect(semAcessos(await resumoDoBanco(cenario.servidor(base)))).toEqual(
      semAcessos(await resumoDoBanco(origem.servidor)),
    );
    expect(await titulos(base)).not.toContain("Separar documentos");
  });

  it("não perde a transação que começa antes e confirma depois", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });

    const lenta = await origem.servidor.conectar();
    await lenta.query("BEGIN");
    await lenta.query(NOVA_TAREFA, ["confirmada por último"]);
    await cenario.sql(origem.base, NOVA_TAREFA, ["confirmada primeiro"]);
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(5),
    });
    const antes = await restaurarEmBaseNova(armazem);
    await lenta.query("COMMIT");
    await lenta.end();
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(10),
    });
    const depois = await restaurarEmBaseNova(armazem, 15);

    expect(await titulos(antes)).toContain("confirmada primeiro");
    expect(await titulos(antes)).not.toContain("confirmada por último");
    expect(await titulos(depois)).toContain("confirmada por último");
  });
});

describe("quem levar só o destino", () => {
  it("não lê conta, tarefa nem derivado de senha, e sem a chave não restaura", async () => {
    const origem = await cenario.origem();
    const { armazem, pasta } = destino();
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await cenario.sql(origem.base, NOVA_TAREFA, ["tarefa do trecho"]);
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(30),
    });
    const [conta] = await cenario.sql<{ password: string }>(
      origem.base,
      "SELECT password FROM identity.account LIMIT 1",
    );

    const bytes = Buffer.concat(
      readdirSync(pasta, { recursive: true, withFileTypes: true })
        .filter((item) => item.isFile())
        .map((item) => readFileSync(join(item.parentPath, item.name))),
    );
    for (const trecho of ["a@exemplo.invalid", "Enviar proposta", "tarefa do trecho", "Conta A"]) {
      expect(bytes.includes(trecho), trecho).toBe(false);
    }
    expect(bytes.includes(conta?.password as string)).toBe(false);
    const semChave = criarArmazem({
      pasta,
      chave: randomBytes(32),
      origem: lerPonto(armazem, 2).origin,
    });
    await expect(
      restaurar({
        armazenamento: cenario.arquivos,
        armazem: semChave,
        destino: cenario.servidor(cenario.baseNova()),
        agora: () => DEPOIS(40),
      }),
    ).rejects.toThrow(/corrompido ou de outra chave/);
  });
});

describe("a lista externa de exclusões", () => {
  async function umaTarefa(base: string) {
    const [linha] = await cenario.sql<{ owner_id: string; id: string; version: string }>(
      base,
      "SELECT owner_id, id, version::text FROM tasks WHERE title = 'Enviar proposta'",
    );
    if (!linha) throw new Error("Tarefa sintética ausente.");
    return { kind: "record" as const, table: "tasks", ...linha };
  }

  it("reaplica a exclusão registrada durante a montagem antes de liberar o serviço", async () => {
    const { origem, armazem } = await doisPontos();
    const tarefa = await umaTarefa(origem.base);
    const base = cenario.baseNova();
    const servidor = cenario.servidor(base);
    let registrada = false;
    let fechadaAoNascer = false;
    const resultado = await restaurar({
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(40),
      destino: {
        ...servidor,
        async administrar(banco) {
          const conexao = await servidor.administrar(banco);
          if (banco !== "postgres") return conexao;
          return new Proxy(conexao, {
            get(alvo, propriedade) {
              if (propriedade === "query") {
                return async (texto: string, ...argumentos: unknown[]) => {
                  const resposta = await Reflect.apply(alvo.query, alvo, [texto, ...argumentos]);
                  if (texto.startsWith("CREATE DATABASE ")) {
                    const acesso = await cenario.conectarComoServico(base).catch(() => null);
                    await acesso?.end();
                    fechadaAoNascer = acesso === null;
                    await registrarExclusao(armazem, tarefa, DEPOIS(35));
                    registrada = true;
                  }
                  return resposta;
                };
              }
              const valor = Reflect.get(alvo, propriedade);
              return typeof valor === "function" ? valor.bind(alvo) : valor;
            },
          });
        },
      },
    });

    expect(registrada).toBe(true);
    expect(fechadaAoNascer).toBe(true);
    expect(resultado.exclusoesReaplicadas).toBe(1);
    expect(await titulos(base)).not.toContain("Enviar proposta");
    await expect(cenario.entrar(base, "a@exemplo.invalid")).resolves.toContain("session_token");
  });

  it.each(["meio", "fim"])(
    "recusa a exclusão que sumiu do %s da lista posterior ao ponto",
    async (onde) => {
      const { armazem, pasta } = await doisPontos();
      await Promise.all([
        registrarExclusao(
          armazem,
          { kind: "session", session_id: "00000000-0000-4000-8000-000000000001" },
          DEPOIS(35),
        ),
        registrarExclusao(
          armazem,
          { kind: "session", session_id: "00000000-0000-4000-8000-000000000002" },
          DEPOIS(36),
        ),
        registrarExclusao(
          armazem,
          { kind: "session", session_id: "00000000-0000-4000-8000-000000000003" },
          DEPOIS(37),
        ),
      ]);
      expect(await restauro(armazem, 40)).toMatchObject({
        exclusoesReaplicadas: 0,
        exclusoesSemEfeito: 3,
      });
      const registros = armazem.listar("exclusoes/");
      const retirada = onde === "meio" ? registros[1] : registros.at(-1);
      rmSync(join(pasta, retirada as string));

      await expect(restauro(armazem, 40)).rejects.toThrow(/exclusões.*falta|ausente.*exclusoes/is);
    },
  );

  it("a exclusão do recibo tira a tarefa editada depois do ponto e conta só uma remoção", async () => {
    const { origem, armazem } = await doisPontos();
    const antiga = await umaTarefa(origem.base);
    await cenario.sql(origem.base, "UPDATE tasks SET version = version + 1 WHERE id = $1", [
      antiga.id,
    ]);
    const atual = await umaTarefa(origem.base);
    const version = await excluirTarefaPelaApi(
      cenario.servico(origem.base),
      "a@exemplo.invalid",
      atual,
    );
    expect(Number(version)).toBe(Number(atual.version) + 1);
    const exclusao = { ...atual, version };
    await registrarExclusao(armazem, exclusao, DEPOIS(35));
    await registrarExclusao(armazem, exclusao, DEPOIS(36));

    const base = cenario.baseNova();
    const resultado = await restauro(armazem, 40, { destino: cenario.servidor(base) });
    expect(await titulos(base)).not.toContain("Enviar proposta");
    expect(resultado).toMatchObject({ exclusoesReaplicadas: 1, exclusoesSemEfeito: 1 });
  });

  it("pede a reconstrução do índice da busca, que ficaria com o que se apagou", async () => {
    const { origem, armazem } = await doisPontos();
    const tarefa = await umaTarefa(origem.base);
    await cenario.sql(
      origem.base,
      `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
       SELECT owner_id, 'tarefa', id, ' sintetica', ' sintetica', now() FROM tasks WHERE id = $1`,
      [tarefa.id],
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(33),
    });
    await registrarExclusao(armazem, tarefa, DEPOIS(35));

    const base = cenario.baseNova();
    await restauro(armazem, 40, { destino: cenario.servidor(base) });

    expect(
      await cenario.sql(
        base,
        "SELECT count(*)::int AS pedidos FROM jobs WHERE kind = 'busca' AND entity_type = 'indice'",
      ),
    ).toEqual([{ pedidos: 1 }]);
  });

  it("a exclusão vale para a versão registrada e preserva a versão posterior", async () => {
    const { origem, armazem } = await doisPontos();
    const tarefa = await umaTarefa(origem.base);
    await cenario.sql(
      origem.base,
      "UPDATE tasks SET title = 'Versão nova', version = version + 1 WHERE id = $1",
      [tarefa.id],
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(35),
    });
    await registrarExclusao(armazem, tarefa, DEPOIS(37));

    expect(await titulos(await restaurarEmBaseNova(armazem, 40))).toContain("Versão nova");
    const anterior = cenario.baseNova();
    await restauro(armazem, 40, { ponto: 2, destino: cenario.servidor(anterior) });
    expect(await titulos(anterior)).not.toContain("Enviar proposta");
  });
});

it("descarta links de senha ainda válidos antes de liberar a base restaurada", async () => {
  const origem = await cenario.origem();
  const { armazem } = destino();
  await cenario.sql(
    origem.base,
    `INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at)
       SELECT repeat('r', 43), owner_id, now() + interval '1 hour'
         FROM accounts ORDER BY owner_id LIMIT 1`,
  );
  await copiar({
    origem: origem.servidor,
    armazem,
    armazenamento: cenario.arquivos,
    agora: () => AGORA,
  });

  const base = await restaurarEmBaseNova(armazem, 1);

  expect(await cenario.sql(base, "SELECT token_hash FROM identity.password_recovery")).toEqual([]);
});

it("restaura um ponto anterior à tabela de links de senha", async () => {
  const origem = await cenario.origem();
  const { armazem } = destino();
  await cenario.sql(origem.base, "DROP TABLE identity.password_recovery");
  await cenario.sql(origem.base, "DELETE FROM migrations.applied WHERE name = $1", [
    "202612261170_recuperacao_de_senha.sql",
  ]);
  await copiar({
    origem: origem.servidor,
    armazem,
    armazenamento: cenario.arquivos,
    agora: () => AGORA,
  });

  const base = await restaurarEmBaseNova(armazem, 1);

  expect(
    await cenario.sql(base, "SELECT to_regclass('identity.password_recovery') AS tabela"),
  ).toEqual([{ tabela: null }]);
});

describe("exclusões e revogações posteriores à cópia", () => {
  it("preserva os recibos até projetar a atividade na exclusão reaplicada", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [titular] = await titulares(origem.servidor);
    if (!titular) throw new Error("Conta sintética ausente.");
    await cenario.sql(
      origem.base,
      "UPDATE operation_receipts SET activity_day = (now() AT TIME ZONE 'UTC')::date, activity_series = repeat('a', 64), recorded_at = now() WHERE owner_id = $1 AND result = 'applied'",
      [titular],
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await registrarExclusao(armazem, { kind: "account", owner_id: titular }, DEPOIS(5));
    const base = await restaurarEmBaseNova(armazem, 20);
    expect(
      await cenario.sql(
        base,
        "SELECT 1 FROM activity_private.useful_activity WHERE owner_id = $1",
        [titular],
      ),
    ).toEqual([]);
    expect(
      await cenario.sql(base, "SELECT 1 FROM operation_receipts WHERE owner_id = $1", [titular]),
    ).toEqual([]);
    expect(
      await cenario.sql(
        base,
        "SELECT deleted_active FROM activity_private.active_people_daily WHERE series = repeat('a', 64) AND deleted_active > 0",
      ),
    ).toEqual([{ deleted_active: 1 }]);
  });

  it("a exclusão feita pelo serviço é anotada antes, e a conta não volta da cópia", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [a, b] = await titulares(origem.servidor);
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });

    const relogio = { agora: () => instante(DEPOIS(5).toISOString()) };
    const { host, porta, usuario, senha, banco: database } = cenario.servico(origem.base);
    const banco = criarBanco({ host, port: porta, user: usuario, password: senha, database });
    try {
      // A conta separada há trinta dias, como a disputa de endereço a deixa.
      await banco.conexoes.query(
        `INSERT INTO identity.separated_access (user_id, separated_at, expires_at)
         VALUES ($1, $2::timestamptz - interval '31 days', $2::timestamptz - interval '1 day')`,
        [a, relogio.agora()],
      );
      await criarEliminacao({
        banco,
        conta: contaNoServidor,
        modulos: [contaNoServidor, tarefasNoServidor],
        relogio,
        ids: criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync }),
        registrar: () => {},
        registroDeExclusoes: registroNoArmazem(armazem),
      }).excluirAgora(a as Id, "separacao");
    } finally {
      await banco.fechar();
    }
    const contas = "SELECT owner_id FROM accounts ORDER BY owner_id";
    expect(await cenario.sql(origem.base, contas)).toEqual([{ owner_id: b }]);
    expect(lerExclusoes(armazem).exclusoes).toEqual([{ kind: "account", owner_id: a }]);

    const base = await restaurarEmBaseNova(armazem, 20);

    expect(await cenario.sql(base, contas)).toEqual([{ owner_id: b }]);
  });

  it("apagam a conta com nota em caderno, sem passar pelas visões da cópia", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [titular] = await titulares(origem.servidor);
    if (!titular) throw new Error("Conta sintética ausente.");
    await cenario.sql(
      origem.base,
      `WITH caderno AS (
         INSERT INTO notebooks (owner_id, id, version, name, created_at, changed_at, changed_channel)
         VALUES ($1, gen_random_uuid(), 1, 'Caderno', $2, $2, 'web') RETURNING id
       )
       INSERT INTO notes (owner_id, id, version, notebook_id, title, content, first_line,
         created_at, changed_at, changed_channel)
       SELECT $1, gen_random_uuid(), 1, id, 'Nota', '{}', '', $2, $2, 'web' FROM caderno`,
      [titular, AGORA],
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await registrarExclusao(armazem, { kind: "account", owner_id: titular }, DEPOIS(5));

    const base = await restaurarEmBaseNova(armazem, 20);

    expect(
      await cenario.sql(
        base,
        `SELECT (SELECT count(*) FROM notes WHERE owner_id = $1)::int AS notas,
                (SELECT count(*) FROM notebooks WHERE owner_id = $1)::int AS cadernos,
                (SELECT count(*) FROM accounts WHERE owner_id = $1)::int AS contas`,
        [titular],
      ),
    ).toEqual([{ notas: 0, cadernos: 0, contas: 0 }]);
  });

  it("não reaparecem, mesmo com o banco perdido", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [a, b] = await cenario.sql<{ id: string }>(
      origem.base,
      `SELECT id FROM identity."user" ORDER BY email`,
    );
    const titularA = a?.id as string;
    const titularB = b?.id as string;
    const aparelho = await cenario.aparelho(origem.base, titularA);
    await semearDriveELivro(cenario.servico(origem.base), {
      email: "b@exemplo.invalid",
      titular: titularB,
    });
    await semearTranscricao(origem.base, titularB);
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });

    // O que o serviço faria depois da cópia, anotando cada coisa fora do banco.
    const [tarefa] = await cenario.sql<{ id: string; version: string }>(
      origem.base,
      "DELETE FROM tasks WHERE title = 'Enviar proposta' RETURNING id, version::text",
    );
    const sessoes = await cenario.sql<{ id: string }>(
      origem.base,
      `DELETE FROM identity.session WHERE "userId" = $1 RETURNING id`,
      [titularA],
    );
    await cenario.sql(
      origem.base,
      "UPDATE identity.authorized_client SET revoked_at = now() WHERE client_id = $1",
      [aparelho],
    );
    await excluirConta(origem.servidor, titularB);
    for (const exclusao of [
      {
        kind: "record",
        table: "tasks",
        owner_id: titularA,
        id: tarefa?.id as string,
        version: tarefa?.version as string,
      },
      ...sessoes.map((s) => ({ kind: "session", session_id: s.id }) as const),
      { kind: "device", owner_id: titularA, client_id: aparelho },
      { kind: "account", owner_id: titularB },
    ] as const) {
      await registrarExclusao(armazem, exclusao, DEPOIS(5));
    }
    // O oráculo é a própria origem, depois de apagar e antes de se perder.
    const esperado = semAcessos(await resumoDoBanco(origem.servidor));

    const base = await restaurarEmBaseNova(armazem, 20);

    const obtido = semAcessos(await resumoDoBanco(cenario.servidor(base)));
    // A revogação troca a geração da concessão e o instante; os links pendentes não voltam.
    for (const tabela of ["identity.authorized_client", "identity.verification"]) {
      delete esperado[tabela];
      delete obtido[tabela];
    }
    expect(obtido).toEqual(esperado);
    const restam = await cenario.sql(
      base,
      `SELECT (SELECT count(*) FROM identity.authorized_client WHERE revoked_at IS NULL)::int AS aparelhos,
              (SELECT count(*) FROM identity.approved_client_capability)::int AS aceites,
              (SELECT count(*) FROM identity."oauthRefreshToken")::int AS tokens,
              (SELECT count(*) FROM identity.verification)::int AS links`,
    );
    expect(restam).toEqual([{ aparelhos: 0, aceites: 0, tokens: 0, links: 0 }]);
    expect(await cenario.sql(base, "SELECT id FROM jobs WHERE kind = 'reunioes'")).toEqual([]);
    await expect(cenario.entrar(base, "b@exemplo.invalid")).rejects.toThrow();
  });

  it("reaplica a revogação de IA posterior à cópia, sem afetar a permissão de outro titular", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [a, b] = await titulares(origem.servidor);
    const id = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14";
    await cenario.sql(
      origem.base,
      `INSERT INTO ai_permissions (owner_id, id, source_module, policy, enabled, version, changed_at, changed_channel)
       VALUES ($1, $3, 'tarefas', 'prova', TRUE, 1, now(), 'web'),
              ($2, $3, 'tarefas', 'prova', TRUE, 1, now(), 'web')`,
      [a, b, id],
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await registrarExclusao(
      armazem,
      { kind: "ai_permission", owner_id: a as string, id, version: "2" },
      DEPOIS(5),
    );

    const base = await restaurarEmBaseNova(armazem);
    expect(
      await cenario.sql(
        base,
        "SELECT enabled, version FROM ai_permissions WHERE owner_id = $1 AND id = $2",
        [a, id],
      ),
    ).toEqual([{ enabled: false, version: 2 }]);
    expect(
      await cenario.sql(
        base,
        "SELECT enabled, version FROM ai_permissions WHERE owner_id = $1 AND id = $2",
        [b, id],
      ),
    ).toEqual([{ enabled: true, version: 1 }]);
  });

  it("retira um aceite sem revogar o aparelho", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    const [a] = await cenario.sql<{ id: string }>(
      origem.base,
      `SELECT id FROM identity."user" ORDER BY email`,
    );
    const aparelho = await cenario.aparelho(origem.base, a?.id as string);
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await registrarExclusao(
      armazem,
      {
        kind: "consent",
        owner_id: a?.id as string,
        client_id: aparelho,
        capability: "tarefas.escrever",
      },
      DEPOIS(5),
    );

    const base = await restaurarEmBaseNova(armazem);

    expect(
      await cenario.sql(base, "SELECT capability FROM identity.approved_client_capability"),
    ).toEqual([{ capability: "tarefas.ler" }]);
    expect(await cenario.sql(base, "SELECT revoked_at FROM identity.authorized_client")).toEqual([
      { revoked_at: null },
    ]);
  });

  it("guarda só identificadores", () => {
    const { armazem } = destino();
    const comTexto = {
      kind: "record",
      table: "tasks",
      owner_id: "00000000-0000-4000-8000-000000000001",
      id: "00000000-0000-4000-8000-000000000002",
      title: "conteúdo que não pode ir",
    };
    expect(() => registrarExclusao(armazem, comTexto as never, AGORA)).toThrow(
      /só identificadores/,
    );
    expect(armazem.listar("exclusoes/")).toEqual([]);
  });

  it("que falha ao ser reaplicada deixa a base fechada para o serviço", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await registrarExclusao(
      armazem,
      {
        kind: "record",
        table: "tabela_que_nao_existe",
        version: "1",
        owner_id: "00000000-0000-4000-8000-000000000001",
        id: "00000000-0000-4000-8000-000000000002",
      },
      DEPOIS(5),
    );

    const base = cenario.baseNova();
    await expect(
      restaurar({
        armazem,
        destino: cenario.servidor(base),
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(10),
      }),
    ).rejects.toThrow(/tabela_que_nao_existe/);
    await expect(cenario.entrar(base, "a@exemplo.invalid")).rejects.toThrow();
    await expect(cenario.conectarComoServico(base)).rejects.toThrow(/permission denied/);
  });
});

/** Origem com uma completa em `AGORA` e um trecho meia hora depois, que traz uma tarefa a mais. */
async function doisPontos() {
  const origem = await cenario.origem();
  const onde = destino();
  await copiar({
    armazenamento: cenario.arquivos,
    origem: origem.servidor,
    armazem: onde.armazem,
    agora: () => AGORA,
  });
  await cenario.sql(origem.base, NOVA_TAREFA, ["só no segundo ponto"]);
  await copiar({
    armazenamento: cenario.arquivos,
    origem: origem.servidor,
    armazem: onde.armazem,
    agora: () => DEPOIS(30),
  });
  return { origem, ...onde };
}

function apareceNoRegistro(sentinela: string, desde: string) {
  const contexto = contextoDoEnsaio();
  const id = conteiner().composicao("ps", "--quiet", "banco").trim();
  expect(id).toMatch(/^[0-9a-f]{64}$/);
  const registro = spawnSync("docker", ["--context", contexto, "logs", "--since", desde, id], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  expect(registro.status).toBe(0);
  return registro.stdout.includes(sentinela) || registro.stderr.includes(sentinela);
}

describe("registro da oficina", () => {
  it.each(["durante a coleta", "fora das migrações"])(
    "a conversão que falha %s preserva só a causa técnica",
    async (quando) => {
      const { origem, armazem } = await doisPontos();
      const sentinela = `SENTINELA-COR4-${randomBytes(8).toString("hex")}`;
      await cenario.sql(origem.base, NOVA_TAREFA, [sentinela]);
      const coluna = "ALTER TABLE tasks ADD COLUMN coluna_da_sonda text";
      let alterou = false;
      const antes = new Date().toISOString();
      if (quando === "fora das migrações") {
        await cenario.sql(origem.base, coluna);
        alterou = true;
      }
      const vigiada: Servidor = {
        ...origem.servidor,
        async conectar() {
          const conexao = await origem.servidor.conectar();
          return new Proxy(conexao, {
            get(alvo, propriedade) {
              if (propriedade === "query") {
                return async (sql: string, valores?: unknown[]) => {
                  if (!alterou && sql.includes("jsonb_populate_recordset")) {
                    alterou = true;
                    await cenario.sql(
                      origem.base,
                      `BEGIN; ${coluna};
                      INSERT INTO migrations.applied (name, checksum) VALUES ('deploy-sintetico', 'x');
                      COMMIT`,
                    );
                  }
                  return alvo.query(sql, valores);
                };
              }
              return Reflect.get(alvo, propriedade, alvo);
            },
          });
        },
      };

      const rodada = await copiar({
        origem: vigiada,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(35),
      });
      expect(alterou).toBe(true);
      expect(rodada.tipo).toBe("completa");
      expect(apareceNoRegistro(sentinela, antes)).toBe(false);
      expect(rodada).toMatchObject({
        falhaDoTrecho: { tipo: "inserir trecho", codigo: "22P02" },
      });
      expect(JSON.stringify(rodada)).not.toContain(sentinela);
    },
  );

  it("a falha de pg_restore preserva só o passo e o código", async () => {
    const origem = await cenario.origem();
    const sentinela = `SENTINELA-COR4-RESTORE-${randomBytes(8).toString("hex")}`;
    await cenario.sql(
      origem.base,
      `
      CREATE FUNCTION valida_na_origem(valor text) RETURNS boolean LANGUAGE plpgsql AS $$
      BEGIN
        IF current_database() <> '${origem.base}' THEN
          RAISE EXCEPTION 'linha %', valor USING ERRCODE = '22P02';
        END IF;
        RETURN true;
      END $$;
      CREATE TABLE dado_no_dump (
        id integer PRIMARY KEY,
        valor text CHECK (valida_na_origem(valor))
      )`,
    );
    await instalarCaptura(origem.servidor);
    await cenario.sql(origem.base, "INSERT INTO dado_no_dump VALUES (1, $1)", [sentinela]);
    const { armazem } = destino();
    const antes = new Date().toISOString();
    const erro = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    }).catch((falha: unknown) => falha);
    expect(erro).toMatchObject({ passo: "pg_restore", code: "PROCESSO_1" });
    expect(armazem.listar("pontos/")).toEqual([]);
    expect(apareceNoRegistro(sentinela, antes)).toBe(false);
    expect(String(erro)).not.toContain(sentinela);
  });
});

it("confere se a oficina está acessível antes de conectar à origem", async () => {
  const origem = await cenario.origem();
  const { armazem } = destino();
  let conectou = false;
  await expect(
    copiarNoDestino({
      origem: {
        ...origem.servidor,
        conectar() {
          conectou = true;
          return origem.servidor.conectar();
        },
      },
      oficina: {
        ...cenario.servidor(cenario.baseNova()),
        administrar() {
          return Promise.reject(
            Object.assign(new Error("oficina indisponível"), { code: "ECONNREFUSED" }),
          );
        },
      },
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    }),
  ).rejects.toMatchObject({ passo: "conectar à oficina", code: "OFICINA_INDISPONIVEL" });
  expect(conectou).toBe(false);
  expect(armazem.listar("pontos/")).toEqual([]);
});

describe("um ponto só vale depois de montado", () => {
  it("se o trecho monta com linhas divergentes, publica a completa conferida na mesma rodada", async () => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(origem.base, NOVA_TAREFA, ["da rodada conferida"]);
    const acervo = {
      ...armazem,
      ler(nome: string) {
        if (nome.startsWith("trechos/00000003-")) {
          expect(armazem.listar("pontos/")).toHaveLength(2);
          const trecho = JSON.parse(armazem.ler(nome).toString("utf8"));
          return Buffer.from(JSON.stringify({ ...trecho, tables: [] }));
        }
        return armazem.ler(nome);
      },
    };
    const resultado = await copiar({
      origem: origem.servidor,
      armazem: acervo,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(35),
    });
    expect(resultado).toMatchObject({ tipo: "completa", ponto: 3 });
    expect(lerPonto(armazem, 3).segments).toEqual([]);
    expect(await titulos(await restaurarEmBaseNova(armazem, 40))).toContain("da rodada conferida");
    expect(await cenario.sql(origem.base, "SELECT 1 FROM recovery.changes")).toEqual([]);
  });

  it("se também falha a completa, conserva a cabeceira publicada e a trilha da origem", async () => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(origem.base, NOVA_TAREFA, ["não chegou ao destino"]);
    const antes = await cenario.sql(origem.base, "SELECT * FROM recovery.changes ORDER BY seq");
    const acervo = {
      ...armazem,
      ler(nome: string) {
        if (nome.includes("/00000003-")) throw new Error("falha de leitura sintética");
        return armazem.ler(nome);
      },
    };
    await expect(
      copiar({
        origem: origem.servidor,
        armazem: acervo,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(35),
      }),
    ).rejects.toThrow();
    expect(armazem.listar("pontos/")).toHaveLength(2);
    expect(await cenario.sql(origem.base, "SELECT * FROM recovery.changes ORDER BY seq")).toEqual(
      antes,
    );
    expect(await titulos(await restaurarEmBaseNova(armazem, 40))).not.toContain(
      "não chegou ao destino",
    );
  });

  it("mantém a recusa real da completa junto da causa técnica do trecho", async () => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(origem.base, NOVA_TAREFA, ["a publicação desta rodada será recusada"]);
    const acervo = {
      ...armazem,
      ler(nome: string) {
        if (nome.startsWith("trechos/00000003-")) throw new Error("falha de leitura sintética");
        return armazem.ler(nome);
      },
      guardar(nome: string, conteudo: Buffer) {
        if (nome.startsWith("pontos/")) {
          throw new Error("O último ponto mudou durante a cópia. Recomece a rodada.");
        }
        return armazem.guardar(nome, conteudo);
      },
    };
    await expect(
      copiar({
        origem: origem.servidor,
        armazem: acervo,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(35),
      }),
    ).rejects.toMatchObject({
      message: "O último ponto mudou durante a cópia. Recomece a rodada.",
      falhaDoTrecho: { tipo: "montar", codigo: "FALHA" },
    });
    expect(armazem.listar("pontos/")).toHaveLength(2);
  });

  it("retoma após interrupção e remove só a base marcada mesmo havendo outra com nome parecido", async () => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(origem.base, NOVA_TAREFA, ["da rodada recomeçada"]);
    const antes = await cenario.sql(origem.base, "SELECT * FROM recovery.changes ORDER BY seq");
    const oficina = cenario.servidor(cenario.baseNova());
    const admin = await oficina.administrar("postgres");
    const outra = `recovery_check_${randomBytes(12).toString("hex")}`;
    let interrompida: string | undefined;
    let criouOutra = false;
    const copiarCom = (oficinaDaRodada: typeof oficina) =>
      copiarNoDestino({
        origem: origem.servidor,
        oficina: oficinaDaRodada,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(35),
      });
    const bases = async () => {
      const { rows } = await admin.query<{ datname: string }>(
        "SELECT datname FROM pg_database WHERE datname = ANY($1::text[]) ORDER BY datname",
        [[outra, interrompida]],
      );
      return rows.map(({ datname }) => datname);
    };
    try {
      await admin.query(`CREATE DATABASE ${outra} OWNER app_migrator ALLOW_CONNECTIONS false`);
      criouOutra = true;
      await expect(
        copiarCom({
          ...oficina,
          naBase(nome) {
            interrompida = nome;
            return {
              ...oficina.naBase(nome),
              pgRestore() {
                throw new Error("montagem interrompida");
              },
            };
          },
          async administrar(base) {
            const conexao = await oficina.administrar(base);
            return new Proxy(conexao, {
              get(alvo, propriedade) {
                if (propriedade === "query") {
                  return (sql: string, parametros?: unknown[]) => {
                    if (sql.startsWith("DROP DATABASE") && sql.includes(interrompida ?? ".")) {
                      throw new Error("processo interrompido antes da limpeza");
                    }
                    return alvo.query(sql, parametros);
                  };
                }
                return Reflect.get(alvo, propriedade, alvo);
              },
            });
          },
        }),
      ).rejects.toMatchObject({
        message: "processo interrompido antes da limpeza",
        falhaDoTrecho: { tipo: "montar", codigo: "FALHA" },
      });
      expect(await bases()).toEqual([outra, interrompida].sort());
      expect(armazem.listar("pontos/")).toHaveLength(2);
      expect(await cenario.sql(origem.base, "SELECT * FROM recovery.changes ORDER BY seq")).toEqual(
        antes,
      );
      expect(await titulos(await restaurarEmBaseNova(armazem, 40))).not.toContain(
        "da rodada recomeçada",
      );

      await expect(copiarCom(oficina)).resolves.toMatchObject({ tipo: "trecho", ponto: 3 });
      expect(await bases()).toEqual([outra]);
      expect(await titulos(await restaurarEmBaseNova(armazem, 40))).toContain(
        "da rodada recomeçada",
      );
    } finally {
      try {
        if (criouOutra) await admin.query(`DROP DATABASE ${outra}`);
      } finally {
        await admin.end();
      }
    }
  });

  it("recusa cópia se a vista de captura omite tabela do catálogo", async () => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(
      origem.base,
      `ALTER VIEW recovery.tables RENAME TO tables_completa;
      CREATE VIEW recovery.tables AS SELECT * FROM recovery.tables_completa
        WHERE (schema_name, table_name) <> ('public', 'tasks')`,
    );
    expect(await resumoDoBanco(origem.servidor)).toHaveProperty(["public.tasks"]);
    await expect(
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(35),
        completa: true,
      }),
    ).rejects.toThrow(/sem anotação.*public.tasks/);
  });
});

const restauro = (armazem: ReturnType<typeof destino>["armazem"], minutos: number, mais = {}) =>
  restaurar({
    armazenamento: cenario.arquivos,
    armazem,
    destino: cenario.servidor(cenario.baseNova()),
    agora: () => DEPOIS(minutos),
    ...mais,
  });

function alterarUmByte(arquivo: string) {
  const bytes = readFileSync(arquivo);
  bytes[bytes.length - 1] = (bytes[bytes.length - 1] as number) ^ 1;
  writeFileSync(arquivo, bytes);
}

describe("a identidade do conjunto cifrado", () => {
  it("recusa outro acervo inteiro mesmo usando a mesma chave de cifra", async () => {
    const origemA = await cenario.origem();
    const origemB = await cenario.origem();
    const a = destino();
    const b = destino(a.chave);
    const rodar = (origem: typeof origemA, armazem: typeof a.armazem) =>
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => AGORA,
      });

    await cenario.sql(origemB.base, NOVA_TAREFA, ["tarefa da origem B"]);
    await rodar(origemA, a.armazem);
    await rodar(origemB, b.armazem);
    cpSync(b.pasta, a.pasta, { recursive: true, force: true });

    await expect(restauro(a.armazem, 10)).rejects.toThrow(/origem|outra chave/i);
  });

  it("recusa o cabeçalho cujo marcador de formato foi alterado", async () => {
    const { armazem, pasta } = await doisPontos();
    const nome = armazem.listar("pontos/").at(-1) as string;
    const caminho = join(pasta, nome);
    const bytes = readFileSync(caminho);
    bytes[0] = (bytes[0] as number) ^ 1;
    writeFileSync(caminho, bytes);

    await expect(restauro(armazem, 40)).rejects.toThrow(/corrompido.*pontos/i);
  });
});

describe("cópia velha ou incompleta", () => {
  it("pede escolha explícita se a cabeceira está atrás de um manifesto guardado", async () => {
    const { armazem } = await doisPontos();
    armazem.publicarCabeca(
      "pontos",
      Buffer.from(JSON.stringify({ number: 1, origin: armazem.identidade() })),
    );

    await expect(restauro(armazem, 40)).rejects.toThrow(/ponto 1.*ponto 2.*número/s);
    await expect(restauro(armazem, 40, { ponto: 2 })).resolves.toMatchObject({ ponto: 2 });
    await expect(restauro(armazem, 40, { ponto: 1 })).resolves.toMatchObject({ ponto: 1 });
  });

  it("o consolidado recusa cabeceira atrasada e a próxima cópia preserva a tarefa", async () => {
    const { origem, armazem } = await doisPontos();
    armazem.publicarCabeca(
      "pontos",
      Buffer.from(JSON.stringify({ number: 1, origin: armazem.identidade() })),
    );

    await expect(
      consolidar({ armazem, oficina: cenario.servidor(cenario.baseNova()) }),
    ).rejects.toThrow(/ponto 1.*ponto 2/s);
    expect(armazem.listar("pontos/")).toHaveLength(2);
    await expect(restauro(armazem, 40)).rejects.toThrow(/ponto 1.*ponto 2/s);
    await expect(
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(35),
      }),
    ).resolves.toMatchObject({ tipo: "completa", ponto: 3 });
    expect(await titulos(await restaurarEmBaseNova(armazem, 40))).toContain("só no segundo ponto");
  });

  it("recusa a falta do último manifesto e do último trecho pelo número publicado", async () => {
    const { armazem, pasta } = await doisPontos();
    const trecho = lerPonto(armazem, 2).segments.at(-1) as string;
    rmSync(join(pasta, trecho));
    rmSync(join(pasta, armazem.listar("pontos/").at(-1) as string));

    await expect(restauro(armazem, 40)).rejects.toThrow(/ponto 2.*ponto 1, de 40 minutos/s);
    await expect(restauro(armazem, 40, { ponto: 1 })).resolves.toMatchObject({
      ponto: 1,
      idadeMinutos: 40,
    });
  });

  it("com um arquivo corrompido é recusada, e a mensagem diz o ponto que ainda serve", async () => {
    const { armazem, pasta } = await doisPontos();
    alterarUmByte(join(pasta, armazem.listar("trechos/")[0] as string));

    await expect(restauro(armazem, 40)).rejects.toThrow(
      /corrompido ou de outra chave.*trechos.*ponto 1, de 40 minutos/s,
    );
    await expect(restauro(armazem, 40, { ponto: 1 })).resolves.toMatchObject({ ponto: 1 });
  });

  it("sem um trecho é recusada", async () => {
    const { armazem, pasta } = await doisPontos();
    rmSync(join(pasta, armazem.listar("trechos/")[0] as string));

    await expect(restauro(armazem, 40)).rejects.toThrow(/ausente.*trechos/s);
  });

  it("sem o registro do último ponto é recusada, a não ser que se escolha o anterior", async () => {
    const { armazem, pasta } = await doisPontos();
    rmSync(join(pasta, armazem.listar("pontos/").at(-1) as string));

    await expect(restauro(armazem, 40)).rejects.toThrow(/ponto 2.*ausente/);
    await expect(restauro(armazem, 40, { ponto: 1 })).resolves.toMatchObject({ ponto: 1 });
  });

  it("sem uma exclusão que o ponto conhecia é recusada", async () => {
    const origem = await cenario.origem();
    const { armazem, pasta } = destino();
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    await registrarExclusao(
      armazem,
      { kind: "session", session_id: "00000000-0000-4000-8000-000000000001" },
      AGORA,
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    rmSync(join(pasta, armazem.listar("exclusoes/")[0] as string));

    await expect(restauro(armazem, 10)).rejects.toThrow(/ausente.*exclusoes/s);
  });

  it("com a rotina parada há mais de 60 minutos só volta se o atraso for aceito", async () => {
    const { armazem } = await doisPontos();

    const frase = "aceito o ponto 2 com 61 minutos";
    await expect(restauro(armazem, 91)).rejects.toThrow(frase);
    await expect(restauro(armazem, 91, { aceitarAtraso: "sim" })).rejects.toThrow(frase);
    await expect(restauro(armazem, 91, { aceitarAtraso: frase })).resolves.toMatchObject({
      ponto: 2,
      idadeMinutos: 61,
    });
    await expect(restauro(armazem, 90)).resolves.toMatchObject({ idadeMinutos: 60 });
  });
});

describe("registro apagado por engano", () => {
  it("volta de um ponto anterior ao engano", async () => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(origem.base, "DELETE FROM tasks WHERE title = 'Enviar proposta'");
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(60),
    });

    const base = cenario.baseNova();
    await restaurar({
      armazenamento: cenario.arquivos,
      armazem,
      destino: cenario.servidor(base),
      agora: () => DEPOIS(65),
      ponto: 2,
    });

    expect(await titulos(base)).toContain("Enviar proposta");
    expect(await titulos(base)).toContain("só no segundo ponto");
  });
});

describe("a identidade da captura", () => {
  it("captura gravação em réplica e exige completa depois de desligar e religar", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(origem.base, "CREATE TABLE captura_local (id int PRIMARY KEY)");
    await instalarCaptura(origem.servidor);
    const rodada = (minutos: number, completa = false) =>
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => DEPOIS(minutos),
        completa,
      });
    await rodada(0);

    const admin = await origem.servidor.administrar();
    try {
      await admin.query("SET session_replication_role = replica");
      await admin.query("INSERT INTO captura_local VALUES (1)");
    } finally {
      await admin.end();
    }
    expect((await rodada(2)).tipo).toBe("trecho");
    const linhas = (base: string) => cenario.sql(base, "SELECT id FROM captura_local ORDER BY id");
    expect(await linhas(await restaurarEmBaseNova(armazem))).toEqual([{ id: 1 }]);

    await cenario.sql(origem.base, "ALTER TABLE captura_local DISABLE TRIGGER recovery_capture");
    await expect(rodada(3)).rejects.toThrow(/sem anotação.*captura_local/);
    await cenario.sql(origem.base, "INSERT INTO captura_local VALUES (2)");
    await cenario.sql(
      origem.base,
      "ALTER TABLE captura_local ENABLE ALWAYS TRIGGER recovery_capture",
    );
    await expect(rodada(4)).rejects.toThrow(/a captura mudou.*completa/i);
    expect((await rodada(4, true)).tipo).toBe("completa");
    expect(await linhas(await restaurarEmBaseNova(armazem))).toEqual([{ id: 1 }, { id: 2 }]);

    await cenario.sql(
      origem.base,
      "ALTER TABLE captura_local ENABLE REPLICA TRIGGER recovery_capture",
    );
    await expect(rodada(5)).rejects.toThrow(/sem anotação.*captura_local/);
  });
});

describe("quando a trilha não basta", () => {
  it("recusa copiar uma tabela nova sem anotação, em vez de sair sem ela", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(origem.base, "CREATE TABLE sobra (id int PRIMARY KEY)");

    await expect(
      copiar({
        origem: origem.servidor,
        armazem,
        armazenamento: cenario.arquivos,
        agora: () => AGORA,
      }),
    ).rejects.toThrow(/sem anotação de mudança em public.sobra/);
    // A cabeça vazia das exclusões é preparada antes da captura; não publica ponto.
    expect(armazem.listar("")).toEqual(["cabecas/exclusoes"]);
    expect(numeroDoUltimoPonto(armazem)).toBeNull();
    expect(armazem.listar("pontos/")).toEqual([]);

    await cenario.sql(origem.base, "DROP TABLE sobra");
    const retomada = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });
    expect(retomada.ponto).toBe(1);
    expect(numeroDoUltimoPonto(armazem)).toBe(1);
  });

  it.each([
    ["a origem voltou no tempo", "UPDATE recovery.state SET last_point = 'de-antes'"],
    ["o esquema mudou", "INSERT INTO migrations.applied (name, checksum) VALUES ('nova', 'x')"],
    ["uma tabela foi esvaziada", "TRUNCATE project_tasks, task_positions, tasks"],
  ])("faz outra completa quando %s", async (_caso, mudanca) => {
    const { origem, armazem } = await doisPontos();
    await cenario.sql(origem.base, mudanca);

    const copia = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(60),
    });

    expect(copia).toMatchObject({ tipo: "completa", motivo: expect.any(String) });
    const base = await restaurarEmBaseNova(armazem, 65);
    expect(semAcessos(await resumoDoBanco(cenario.servidor(base)))).toEqual(
      semAcessos(await resumoDoBanco(origem.servidor)),
    );
  });
});

describe("o ponto do dia", () => {
  it("é montado no destino, sem ler a origem, e a trilha continua dele", async () => {
    const { origem, armazem } = await doisPontos();

    const oficina = cenario.baseNova();
    const montado = await consolidar({ armazem, oficina: cenario.servidor(oficina) });

    expect(montado).toMatchObject({ ponto: 3, cobertoAte: DEPOIS(30).toISOString() });
    expect(lerPonto(armazem, 3).segments).toEqual([]);
    const base = await restaurarEmBaseNova(armazem, 40);
    expect(semAcessos(await resumoDoBanco(cenario.servidor(base)))).toEqual(
      semAcessos(await resumoDoBanco(origem.servidor)),
    );

    await cenario.sql(origem.base, NOVA_TAREFA, ["depois do ponto do dia"]);
    const trecho = await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => DEPOIS(60),
    });
    expect(trecho).toMatchObject({ tipo: "trecho", ponto: 4 });
    expect(await titulos(await restaurarEmBaseNova(armazem, 70))).toContain(
      "depois do ponto do dia",
    );
  });
});

describe("o que ia sair para um serviço de fora", () => {
  it("volta com a confirmação vencida: a pessoa confere de novo antes de qualquer envio", async () => {
    const origem = await cenario.origem();
    const { armazem } = destino();
    await cenario.sql(
      origem.base,
      `INSERT INTO external_operations
         (owner_id, id, kind, provider, connection_id, content, changed_channel, changed_at, proposed_at)
       SELECT owner_id, gen_random_uuid(), 'enviar', 'simulado', gen_random_uuid(), '{}', 'web', now(), now()
         FROM accounts LIMIT 1`,
    );
    await cenario.sql(
      origem.base,
      "UPDATE external_operations SET status = 'confirmed', confirmed_at = now(), channel = 'web'",
    );
    await copiar({
      origem: origem.servidor,
      armazem,
      armazenamento: cenario.arquivos,
      agora: () => AGORA,
    });

    const base = await restaurarEmBaseNova(armazem);

    const [operacao] = await cenario.sql(
      base,
      `SELECT status, now() - proposed_at > interval '10 minutes' AS vencida FROM external_operations`,
    );
    expect(operacao).toEqual({ status: "confirmed", vencida: true });
  });
});
