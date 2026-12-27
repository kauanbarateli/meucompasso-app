/**
 * `pnpm uso:subir | parar | situacao | atualizar | caixa`: o sistema de pé nesta máquina, para
 * usar de verdade. Nada aqui apaga dado: não há comando para isso.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { lerCaixa } from "../../apps/web/servidor/uso-local.ts";
import { conteiner } from "../banco/conteiner.ts";
import { conectar, criarBase } from "../banco/local.ts";
import { migrar } from "../banco/migrar.ts";
import { trocar } from "./atualizacao.ts";
import {
  ambienteBase,
  ambienteDoServico,
  BASE,
  comoVoltar,
  dependenciasEmDia,
  ORIGEM,
  PORTA,
  PORTA_DO_BANCO,
  PROJETO,
  pastaDeUso,
} from "./regras.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
const WEB = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const NEXT = join(WEB, "node_modules/next/dist/bin/next");
const pasta = pastaDeUso();
const PROCESSO = join(pasta, "servico.pid");
const AGENDADOR = join(pasta, "agendador.pid");
const VISITAS = fileURLToPath(new URL("./agendador.ts", import.meta.url));
const ATUAL = join(pasta, "compilacao-atual");
const [UMA, OUTRA] = [".next-uso", ".next-uso-b"];
const atual = () => (existsSync(ATUAL) ? readFileSync(ATUAL, "utf8") : UMA);
const compilado = (destino: string) => join(WEB, destino, "BUILD_ID");

/** Uma frase para a pessoa, sem pilha de erro. */
class Parada extends Error {}

const meu = () =>
  conteiner({
    raiz: pasta,
    ambiente: { ...process.env, BANCO_PROJETO: PROJETO, BANCO_PORTA: String(PORTA_DO_BANCO) },
    composicoes: [fileURLToPath(new URL("../banco/compose.app-de-teste.yaml", import.meta.url))],
  });

function exigirDocker() {
  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) {
    throw new Parada(
      "O Docker está desligado. Abra o Docker Desktop, espere subir e rode de novo.",
    );
  }
}

/** O Next lê sozinho os `.env*` da pasta dele. Aqui nenhum pode entrar. */
function exigirSemArquivoDeAmbiente() {
  if (readdirSync(WEB).some((nome) => /^\.env(\.|$)/.test(nome) && nome !== ".env.example")) {
    throw new Parada("Há um arquivo .env em apps/web. Tire-o de lá: o ambiente de uso não o lê.");
  }
}

function processoNoAr(arquivo = PROCESSO, marca = "next"): number | null {
  if (!existsSync(arquivo)) return null;
  const pid = Number(readFileSync(arquivo, "utf8"));
  const comando = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  // O número pode ter sido reaproveitado depois de reiniciar o computador.
  return comando.status === 0 && comando.stdout.includes(marca) ? pid : null;
}

const agendadorNoAr = () => processoNoAr(AGENDADOR, "agendador.ts");

const ocupada = (porta: number) =>
  new Promise<boolean>((resolver) => {
    const tentativa = connect({ port: porta, host: "localhost" });
    tentativa.once("connect", () => {
      tentativa.destroy();
      resolver(true);
    });
    tentativa.once("error", () => resolver(false));
  });

async function exigirPortasLivres() {
  if (await ocupada(PORTA)) {
    throw new Parada(`A porta ${PORTA} está ocupada por outro programa. Feche-o e rode de novo.`);
  }
  if (!meu().endereco() && (await ocupada(PORTA_DO_BANCO))) {
    throw new Parada(
      `A porta ${PORTA_DO_BANCO} está ocupada por outro programa. Feche-o e rode de novo.`,
    );
  }
}

function compilar(destino: string) {
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const registro = join(pasta, "compilacao.log");
  const saida = openSync(registro, "w", 0o600);
  console.log("Compilando. Leva alguns minutos.");
  const { status } = spawnSync(process.execPath, [NEXT, "build"], {
    cwd: WEB,
    // Em casa os textos podem estar em rascunho: a trava deles na compilação é da publicação.
    env: {
      ...ambienteBase(),
      NODE_ENV: "production",
      USO_LOCAL: "1",
      USO_DIST: destino,
      COMPILACAO_DE_PROVA: "1",
    },
    stdio: ["ignore", saida, saida],
  });
  closeSync(saida);
  if (status !== 0) {
    rmSync(compilado(destino), { force: true });
    throw new Parada(`A compilação falhou e nada mudou. O motivo está em ${registro}`);
  }
}

/**
 * Liga o banco e cria a base na primeira vez. Migração nova só entra quando se pede, depois da
 * cópia, e entra inteira ou nenhuma.
 */
async function prepararBanco(migrando: boolean) {
  const banco = meu().ligar();
  const admin = await conectar(banco);
  let existe: boolean;
  try {
    existe =
      (await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [BASE])).rowCount === 1;
  } finally {
    await admin.end();
  }
  if (!existe) return criarBase(banco, BASE);
  if (!migrando) return;
  const migrador = await conectar(banco, "app_migrator", BASE);
  try {
    await migrar(migrador, { tudoOuNada: true });
  } finally {
    await migrador.end();
  }
}

async function ligarServico() {
  const registro = join(pasta, "servico.log");
  const saida = openSync(registro, "a", 0o600);
  const filho = spawn(process.execPath, [NEXT, "start", "-H", "localhost", "-p", String(PORTA)], {
    cwd: WEB,
    env: { ...ambienteDoServico(pasta), USO_DIST: atual() },
    detached: true,
    stdio: ["ignore", saida, saida],
  });
  closeSync(saida);
  writeFileSync(PROCESSO, String(filho.pid), { mode: 0o600 });
  filho.unref();
  for (let vez = 0; vez < 120 && filho.exitCode === null; vez += 1) {
    const resposta = await fetch(`${ORIGEM}/entrar`).catch(() => null);
    if (resposta?.ok) return ligarAgendador(Number(filho.pid));
    await new Promise((pronto) => setTimeout(pronto, 500));
  }
  await desligarServico();
  throw new Parada(`O serviço não respondeu. O motivo está em ${registro}`);
}

/** Visita o serviço na hora em que sobe e depois de tempos em tempos. */
function ligarAgendador(servico: number) {
  const saida = openSync(join(pasta, "agendador.log"), "a", 0o600);
  const filho = spawn(process.execPath, [VISITAS, String(servico)], {
    env: ambienteDoServico(pasta),
    detached: true,
    stdio: ["ignore", saida, saida],
  });
  closeSync(saida);
  writeFileSync(AGENDADOR, String(filho.pid), { mode: 0o600 });
  filho.unref();
}

async function desligarServico() {
  const visitas = agendadorNoAr();
  if (visitas) process.kill(visitas, "SIGTERM");
  rmSync(AGENDADOR, { force: true });
  const pid = processoNoAr();
  if (pid) {
    process.kill(pid, "SIGTERM");
    // Só depois de sair: senão o novo acharia a porta ocupada, ou o antigo responderia por ele.
    for (let vez = 0; vez < 100 && (await ocupada(PORTA)); vez += 1) {
      await new Promise((pronto) => setTimeout(pronto, 100));
    }
  }
  rmSync(PROCESSO, { force: true });
}

async function ligarTudo(migrando: boolean) {
  // Sem compilar antes, a pasta ainda pode não existir.
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  try {
    await prepararBanco(migrando);
  } catch (erro) {
    meu().parar();
    const motivo = erro instanceof Error ? erro.message.split("\n")[0] : "erro desconhecido";
    throw new Parada(`O banco não ficou pronto, e nada foi ligado: ${motivo}`);
  }
  try {
    await ligarServico();
  } catch (erro) {
    meu().parar();
    throw erro;
  }
  console.log(`No ar em ${ORIGEM}. Os e-mails ficam em ${ORIGEM}/uso/caixa`);
}

async function subir() {
  exigirSemArquivoDeAmbiente();
  exigirDocker();
  const noAr = processoNoAr();
  if (noAr) {
    if (!agendadorNoAr()) ligarAgendador(noAr);
    return console.log(`Já está no ar em ${ORIGEM}.`);
  }
  await exigirPortasLivres();
  if (!existsSync(compilado(atual()))) compilar(atual());
  // Depois da primeira vez, só o `atualizar` migra: é ele que copia antes.
  await ligarTudo(!existsSync(ATUAL));
  writeFileSync(ATUAL, atual());
}

async function parar() {
  await desligarServico();
  exigirDocker();
  if (meu().existe()) meu().parar();
  console.log("Parado. Os dados ficam guardados.");
}

function situacao() {
  exigirDocker();
  console.log(processoNoAr() ? `Serviço no ar em ${ORIGEM}.` : "Serviço parado.");
  console.log(meu().endereco() ? "Banco no ar." : "Banco parado.");
  console.log(agendadorNoAr() ? "Agendador no ar." : "Agendador parado.");
  console.log(`Dados e registros em ${pasta}`);
}

/** Cópia do banco e dos arquivos, com o serviço parado, antes de qualquer migração nova. */
function copiar(): string {
  const copias = join(pasta, "copias");
  mkdirSync(copias, { recursive: true, mode: 0o700 });
  const nome = new Date().toISOString().replace(/[:.]/g, "-");
  const destino = join(copias, `${nome}.dump`);
  const dentro = "/tmp/uso.dump";
  meu().composicao("exec", "-T", "banco", "pg_dump", "-U", "postgres", "-Fc", "-f", dentro, BASE);
  meu().composicao("cp", `banco:${dentro}`, destino);
  chmodSync(destino, 0o600);
  const arquivos = join(pasta, "arquivos");
  if (existsSync(arquivos)) cpSync(arquivos, join(copias, `${nome}-arquivos`), { recursive: true });
  return destino;
}

/** Os nomes do que já foi aplicado; vazio enquanto não há base. */
async function migracoesAplicadas(): Promise<string> {
  const banco = meu().ligar();
  const admin = await conectar(banco);
  try {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [BASE]);
    if (rowCount !== 1) return "";
  } finally {
    await admin.end();
  }
  const base = await conectar(banco, banco.usuario, BASE);
  try {
    const { rows } = await base.query("SELECT name FROM migrations.applied ORDER BY name");
    return rows.map(({ name }) => name).join(",");
  } finally {
    await base.end();
  }
}

/**
 * Compila ao lado do que está no ar, para o serviço, copia, migra e troca. A anterior só volta
 * enquanto o banco não mudou: as regras disso estão em `atualizacao.ts`.
 */
async function atualizar() {
  exigirSemArquivoDeAmbiente();
  if (!dependenciasEmDia(RAIZ)) {
    throw new Parada(
      "As dependências instaladas não são as do pnpm-lock.yaml, e nada foi parado. Rode `pnpm install --frozen-lockfile` e depois `pnpm uso:atualizar`.",
    );
  }
  exigirDocker();
  const antiga = atual();
  const nova = antiga === UMA ? OUTRA : UMA;
  compilar(nova);
  writeFileSync(ATUAL, antiga);
  await desligarServico();
  await trocar({
    async copiar() {
      await exigirPortasLivres();
      // Sem banco ainda não há o que copiar.
      if (!meu().existe() && !meu().temVolume()) return undefined;
      meu().ligar();
      const copia = copiar();
      console.log(`Cópia guardada em ${copia}`);
      return copia;
    },
    aplicadas: migracoesAplicadas,
    migrar: () => prepararBanco(true),
    async ligarNova() {
      await ligarServico();
      console.log(`No ar em ${ORIGEM}. Os e-mails ficam em ${ORIGEM}/uso/caixa`);
    },
    voltarAntiga: () => ligarTudo(false),
    marcar: (versao) => writeFileSync(ATUAL, versao === "nova" ? nova : antiga),
    comoVoltar: (copia) =>
      comoVoltar({
        pasta,
        copia,
        compilacao: antiga,
        comArquivos: existsSync(`${copia.replace(/\.dump$/, "")}-arquivos`),
      }),
  }).catch((erro: Error) => {
    throw new Parada(erro.message);
  });
}

function caixa() {
  const [email] = lerCaixa(pasta);
  if (!email) return console.log("Nenhum e-mail chegou ainda.");
  console.log(`Para: ${email.para}\nAssunto: ${email.assunto}\n\n${email.texto}`);
  if (email.codigo) console.log(`\nCódigo: ${email.codigo}`);
  if (email.link) console.log(`\nAbra este link: ${email.link}`);
  console.log(`\nTodas as mensagens: ${ORIGEM}/uso/caixa`);
}

const acoes: Record<string, () => unknown> = { subir, parar, situacao, atualizar, caixa };

try {
  const acao = acoes[process.argv[2] ?? ""];
  if (!acao) throw new Parada("Use subir, parar, situacao, atualizar ou caixa.");
  await acao();
} catch (erro) {
  console.error(
    erro instanceof Parada ? erro.message : `Não deu certo: ${(erro as Error).message}`,
  );
  process.exitCode = 1;
}
