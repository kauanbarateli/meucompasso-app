/**
 * O banco do app de teste, só dele: projeto, contêiner, porta e volume próprios, marcados com a
 * pasta de dados da instalação e não com a do repositório. Por isso nem `banco:recriar` nem
 * `banco:apagar` o alcançam. Quem chama são os scripts de `apps/mac`, com `BANCO_PROJETO`,
 * `BANCO_PORTA` e `BANCO_RAIZ`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { conteiner } from "./conteiner.ts";
import { descreverErroDeMigracao, type ErroDoBanco } from "./erro-de-migracao.ts";
import { conectar, criarBase } from "./local.ts";
import { migrar } from "./migrar.ts";
import { aceitarPelasSinteticas, semear } from "./sementes.ts";
import { assumir, naVez } from "./troca-de-base.ts";

const { BANCO_PROJETO, BANCO_PORTA, BANCO_RAIZ, BANCO_OPERACAO = "", BANCO_TRAVA } = process.env;
if (!BANCO_PROJETO || !BANCO_PORTA || !BANCO_RAIZ) {
  throw new Error("Faltam BANCO_PROJETO, BANCO_PORTA e BANCO_RAIZ. Use os scripts de apps/mac.");
}

const meu = conteiner({
  raiz: BANCO_RAIZ,
  composicoes: [fileURLToPath(new URL("./compose.app-de-teste.yaml", import.meta.url))],
});
const BASE = "app";
/** A cópia descartável onde a atualização confere a versão anterior. */
const PROVA = "app_prova";
/** Onde a cópia do banco é restaurada antes de tomar o lugar dele. */
const VOLTA = "app_volta";
const MIGRACOES = new URL("./migracoes/", import.meta.url);
const migracoesDaCopia = () =>
  readdirSync(MIGRACOES)
    .filter((nome) => nome.endsWith(".sql"))
    .sort();

/**
 * O que separa o banco desta cópia, sem mudar nada: o que falta aplicar, o que o banco tem e a
 * cópia não conhece, e o que já foi aplicado e aqui está diferente.
 */
async function conferir(conexao: Awaited<ReturnType<typeof conectar>>) {
  const { rows } = await conexao.query("SELECT name, checksum FROM migrations.applied");
  const aplicadas = new Map<string, string>(rows.map((linha) => [linha.name, linha.checksum]));
  const daCopia = migracoesDaCopia();
  const linhas: string[] = [];
  for (const nome of daCopia) {
    const anotado = aplicadas.get(nome);
    if (!anotado) linhas.push(`FALTA: ${nome}`);
    else {
      const texto = readFileSync(new URL(nome, MIGRACOES), "utf8");
      if (createHash("sha256").update(texto).digest("hex") !== anotado) {
        linhas.push(`ALTERADA: ${nome}`);
      }
    }
  }
  for (const nome of [...aplicadas.keys()].sort()) {
    if (!daCopia.includes(nome)) linhas.push(`DESCONHECIDA: ${nome}`);
  }
  return linhas;
}

/** A execução que tem a instalação agora, como o script a escreveu na trava. */
const daVez = () => readFileSync(BANCO_TRAVA ?? "", "utf8").trim();

/**
 * Liga o que já existe, sem recriar. Nunca cria um banco no lugar de um que sumiu: sem o
 * contêiner, ele só volta se o volume, com os dados, ainda estiver lá.
 */
function ligarOConteiner() {
  if (meu.existe()) return meu.ligar("--no-recreate");
  if (meu.temVolume()) return meu.ligar();
  throw new Error(`O banco desta instalação, do projeto ${meu.projeto}, não existe mais.`);
}

/**
 * Antes de mexer no banco, a execução da vez se anota nele. Uma restauração cortada entre apagar o
 * banco e renomear deixa só a cópia, lida até o fim: ela toma o lugar antes de qualquer outra
 * coisa.
 */
async function ligarOExistente() {
  const admin = ligarOConteiner();
  await assumir(admin, BANCO_OPERACAO, daVez);
  const conexao = await conectar(admin);
  let cortada = false;
  try {
    const { rows } = await conexao.query("SELECT datname FROM pg_database");
    const bases = new Set(rows.map((linha) => linha.datname));
    cortada = !bases.has(BASE) && bases.has(VOLTA);
  } finally {
    await conexao.end();
  }
  if (cortada) {
    await naVez(admin, BANCO_OPERACAO, (trocando) =>
      trocando.query(`ALTER DATABASE ${VOLTA} RENAME TO ${BASE}`),
    );
  }
  return admin;
}

/**
 * Um comando do superusuário fora da base do app, sem ninguém mais ligado a ela. É por aqui que se
 * apaga e renomeia, e só a execução da vez passa.
 */
async function semNinguemNaBase(...comandos: string[]) {
  const admin = await ligarOExistente();
  await naVez(admin, BANCO_OPERACAO, async (conexao) => {
    await conexao.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
      [BASE],
    );
    for (const comando of comandos) await conexao.query(comando);
  });
  return admin;
}

/**
 * Volta o banco à cópia sem nunca ficar sem um: ela entra primeiro em uma base à parte, e só toma
 * o lugar do banco quando foi lida até o fim.
 */
async function restaurar(copia: string) {
  await semNinguemNaBase(
    `DROP DATABASE IF EXISTS ${VOLTA} WITH (FORCE)`,
    `CREATE DATABASE ${VOLTA} OWNER app_migrator`,
  );
  const lida = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      `${meu.projeto}-banco-1`,
      "pg_restore",
      "-U",
      "postgres",
      "--exit-on-error",
      "-d",
      VOLTA,
    ],
    { input: readFileSync(copia), encoding: "utf8" },
  );
  if (lida.status !== 0) throw new Error(`A cópia não entrou no banco: ${lida.stderr}`);
  await semNinguemNaBase(
    `DROP DATABASE ${BASE} WITH (FORCE)`,
    `ALTER DATABASE ${VOLTA} RENAME TO ${BASE}`,
  );
}

const acao = process.argv[2];
if (acao === "criar") {
  if (meu.existe()) throw new Error(`Já há um banco no projeto ${meu.projeto}.`);
  const admin = meu.ligar();
  await criarBase(admin, BASE);
  await semear({ ...admin, banco: BASE, usuario: "app_service" });
  console.log(`Serviço: postgresql://app_service@${admin.host}:${admin.porta}/${BASE}`);
} else if (acao === "conferir") {
  const conexao = await conectar(await ligarOExistente(), "app_migrator", BASE);
  try {
    for (const linha of await conferir(conexao)) console.log(linha);
  } finally {
    await conexao.end();
  }
} else if (acao === "ligar" || acao === "atualizar") {
  const admin = await ligarOExistente();
  if (acao === "atualizar") {
    const conexao = await conectar(admin, "app_migrator", BASE);
    try {
      await migrar(conexao);
    } catch (erro) {
      // Cada migração tem a sua transação: a primeira que não está anotada é a que falhou.
      const primeira = (await conferir(conexao)).find((linha) => linha.startsWith("FALTA: "));
      const falhou = primeira?.slice("FALTA: ".length) ?? "desconhecida";
      console.error(`MIGRACAO: ${falhou}`);
      console.error(descreverErroDeMigracao(falhou, erro as ErroDoBanco));
      process.exitCode = 1;
    } finally {
      await conexao.end();
    }
    // A conta do app de teste é sintética: aceita, como na semente, o que a versão nova pede.
    if (!process.exitCode) await aceitarPelasSinteticas({ ...admin, banco: BASE });
  }
  console.log(`Serviço: postgresql://app_service@${admin.host}:${admin.porta}/${BASE}`);
} else if (acao === "copiar-para-prova") {
  const admin = await semNinguemNaBase(
    `DROP DATABASE IF EXISTS ${PROVA} WITH (FORCE)`,
    `CREATE DATABASE ${PROVA} TEMPLATE ${BASE} OWNER app_migrator`,
  );
  console.log(`Serviço: postgresql://app_service@${admin.host}:${admin.porta}/${PROVA}`);
} else if (acao === "fim-da-prova") {
  await semNinguemNaBase(`DROP DATABASE IF EXISTS ${PROVA} WITH (FORCE)`);
} else if (acao === "restaurar") {
  const copia = process.argv[3];
  if (!copia) throw new Error("Falta a cópia a restaurar.");
  await restaurar(copia);
} else if (acao === "parar") {
  if (meu.existe()) meu.parar();
} else if (acao === "apagar") {
  // Leva o volume, até com o banco parado: uma remoção que ficou para trás não chega aqui.
  if (!BANCO_OPERACAO || daVez() !== BANCO_OPERACAO) {
    throw new Error("Outra execução assumiu esta instalação: o banco não foi apagado.");
  }
  meu.apagar();
} else if (acao === "situacao") {
  const semConteiner = meu.temVolume() ? "só o volume" : "não existe";
  console.log(meu.endereco() ? "no ar" : meu.existe() ? "parado" : semConteiner);
} else {
  throw new Error(
    "Use criar, ligar, conferir, atualizar, copiar-para-prova, fim-da-prova, restaurar, parar, apagar ou situacao.",
  );
}
