/**
 * Deixa um alvo pronto para as suítes e as medidas: a temporária do Neon ou, no ensaio, o
 * contêiner desta cópia. Daqui para a frente os dois são iguais.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as esperar } from "node:timers/promises";
import pg from "pg";
import type { BancoDasSuites } from "../../packages/testes/ambiente.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { conteiner } from "../banco/conteiner.ts";
import { criarBase } from "../banco/local.ts";
import { BANCO, oculto, PAPEL } from "./cli.ts";
import { criarPapeisDasSuites, darSenhaAoServico, sortearSenha } from "./papeis.ts";
import type { Filtro } from "./saida.ts";
import type { Temporaria } from "./temporaria.ts";

export interface Alvo {
  /** O que as suítes recebem: o modelo migrado e por onde cada papel conecta. */
  banco: BancoDasSuites;
  /** Conexão direta, com o papel pedido. */
  conectar(usuario: string, database?: string): Promise<pg.Client>;
  /** Como `conectar`, pelo caminho do serviço (a conexão compartilhada, no Neon). */
  conectarComoServico(database: string): Promise<pg.Client>;
  /** O dono do banco de ensaio, só no Neon. */
  conectarDono?: () => Promise<pg.Client>;
  /** O que o preparo viu e vale registrar. */
  preparo: Record<string, unknown>;
  fechar(): Promise<void>;
}

/** Papel recém-criado leva um instante para valer no computador da branch: tenta por um tempo. */
export async function abrirConexao(config: pg.ClientConfig, limiteMs = 45_000): Promise<pg.Client> {
  const inicio = performance.now();
  for (;;) {
    const conexao = new pg.Client({
      connectionTimeoutMillis: 20_000,
      query_timeout: 60_000,
      ...config,
    });
    // Conexão encerrada pelo servidor não pode derrubar o processo antes da limpeza.
    conexao.on("error", () => {});
    try {
      await conexao.connect();
      return conexao;
    } catch (erro) {
      await conexao.end().catch(() => {});
      if (performance.now() - inicio >= limiteMs) throw semEndereco(erro);
      await esperar(1_000);
    }
  }
}

/** O `pg` põe o computador na mensagem e em campos do erro: sai um erro novo, só com o código. */
function semEndereco(erro: unknown) {
  const { code } = erro as { code?: string };
  return Object.assign(new Error(`conexão falhou (código ${code ?? "desconhecido"})`), { code });
}

const nomeDoModelo = () => `modelo_${randomBytes(6).toString("hex")}`;

/**
 * As suítes copiam o modelo a cada ambiente, e a cópia exige que ninguém esteja ligado nele.
 * No Neon há quem se ligue: o modelo passa a não aceitar conexão, e a cópia é provada antes.
 */
async function protegerModelo(
  conectar: Alvo["conectar"],
  banco: BancoDasSuites,
  manutencao: string,
) {
  const migrador = await conectar("app_migrator", manutencao);
  await migrador.query(`ALTER DATABASE ${banco.banco} WITH ALLOW_CONNECTIONS false`);
  await migrador.end();

  const administrador = await conectar(banco.usuario, manutencao);
  const ligados = async () =>
    (
      await administrador.query(
        `SELECT pid, usename, application_name, backend_type, state FROM pg_stat_activity
          WHERE datname = $1`,
        [banco.banco],
      )
    ).rows;
  try {
    // Quem já estava ligado sai sozinho ou é encerrado; ninguém novo entra.
    const vistos = new Map<number, unknown>();
    const inicio = performance.now();
    for (let atual = await ligados(); atual.length; atual = await ligados()) {
      for (const { pid, ...quem } of atual) {
        vistos.set(pid, quem);
        await administrador.query("SELECT pg_terminate_backend($1)", [pid]).catch(() => {});
      }
      if (performance.now() - inicio > 90_000) {
        throw new Error(`O modelo segue ocupado: ${JSON.stringify([...vistos.values()])}`);
      }
      await esperar(2_000);
    }
    const esperaMs = Math.round(performance.now() - inicio);
    const copias: number[] = [];
    for (let n = 0; n < 3; n++) {
      const passo = performance.now();
      await administrador.query(
        `CREATE DATABASE ensaio_copia TEMPLATE ${banco.banco} OWNER app_migrator`,
      );
      copias.push(Math.round(performance.now() - passo));
      await administrador.query("DROP DATABASE ensaio_copia WITH (FORCE)");
    }
    return { ligadosNoModelo: [...vistos.values()], esperaMs, copiasDoModeloMs: copias };
  } finally {
    await administrador.end();
  }
}

export async function prepararNaTemporaria(temporaria: Temporaria, filtro: Filtro): Promise<Alvo> {
  // Toda conexão deste processo, inclusive a de `criarBase`, exige TLS com certificado.
  process.env.PGSSLMODE = "verify-full";

  const inicio = performance.now();
  await temporaria.criarAcesso();
  const acessoMs = Math.round(performance.now() - inicio);
  const { direta, compartilhada } = await temporaria.enderecos();
  const { host, senha: senhaDoDono } = direta.revelar();
  const doServico = compartilhada.revelar();
  const senha = sortearSenha();
  for (const segredo of [senhaDoDono, doServico.senha, senha]) filtro.esconder(segredo);

  const ligar = (host: string, user: string, password: string, database: string) =>
    abrirConexao({ host, port: direta.porta, user, password, database, ssl: true });
  const conectar: Alvo["conectar"] = (usuario, database = BANCO) =>
    ligar(host, usuario, senha, database);
  const conectarDono = () => ligar(host, PAPEL, senhaDoDono, BANCO);

  const dono = await conectarDono();
  let versao: unknown;
  try {
    versao = (await dono.query("SHOW server_version")).rows[0];
    await criarPapeisDasSuites(dono, senha);
  } finally {
    await dono.end();
  }

  const admin: BancoLocal = {
    // O tipo só admite host local: aqui, e só neste comando, o destino é a temporária.
    host: host as BancoLocal["host"],
    porta: direta.porta,
    usuario: "postgres",
    senha,
    banco: BANCO,
  };
  const modelo = nomeDoModelo();
  let passo = performance.now();
  await criarBase(admin, modelo).catch((erro: unknown) => {
    throw semEndereco(erro);
  });
  const migracaoMs = Math.round(performance.now() - passo);

  const migrador = await conectar("app_migrator");
  await darSenhaAoServico(migrador, senha);
  await migrador.end();

  const banco: BancoDasSuites = oculto({
    ...admin,
    banco: modelo,
    hostDoServico: doServico.host,
    bancoDeManutencao: BANCO,
  });
  passo = performance.now();
  const protecao = await protegerModelo(conectar, banco, BANCO);

  const atributos = await conectar("postgres");
  const { rows: papeis } = await atributos.query(
    `SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole FROM pg_roles
      WHERE rolname IN ('app_service', 'app_person', 'app_migrator', 'postgres') ORDER BY 1`,
  );
  await atributos.end();

  return {
    banco,
    conectar,
    conectarComoServico: (database) => ligar(doServico.host, "app_service", senha, database),
    conectarDono,
    preparo: { ...(versao as object), acessoMs, migracaoMs, ...protecao, papeis },
    fechar: async () => {},
  };
}

/** O ensaio: o mesmo caminho no contêiner desta cópia, sem nada do Neon. */
export async function prepararLocal(): Promise<Alvo> {
  const { banco: admin, desligar } = conteiner().usar();
  const modelo = nomeDoModelo();
  const conectar: Alvo["conectar"] = (usuario, database = admin.banco) =>
    abrirConexao({
      host: admin.host,
      port: admin.porta,
      user: usuario,
      password: admin.senha,
      database,
    });
  try {
    await criarBase(admin, modelo);
    const banco = oculto({ ...admin, banco: modelo });
    const protecao = await protegerModelo(conectar, banco, admin.banco);
    return {
      banco,
      conectar,
      conectarComoServico: (database) => conectar("app_service", database),
      preparo: protecao,
      async fechar() {
        const conexao = await conectar(admin.usuario);
        await conexao.query(`DROP DATABASE IF EXISTS ${modelo} WITH (FORCE)`);
        await conexao.end();
        desligar?.();
      },
    };
  } catch (erro) {
    desligar?.();
    throw erro;
  }
}
