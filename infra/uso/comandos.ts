/**
 * `pnpm uso:subir | parar | situacao | atualizar | caixa | google`: o sistema de pé nesta
 * máquina, para usar de verdade. Nada aqui apaga dado: não há comando para isso.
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
  renameSync,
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
import {
  bancoAFrente,
  type EmCurso,
  faltamMigracoes,
  fraseDoBancoAFrente,
  qualServe,
  trocar,
} from "./atualizacao.ts";
import {
  comandoDoGoogle,
  lerChavesDoGoogle,
  perguntarNoTerminal,
  RecusaDoGoogle,
} from "./google.ts";
import {
  ANOTACAO,
  aceitaGoogle,
  ambienteBase,
  ambienteDaCompilacao,
  ambienteDoAgendador,
  anotarGoogle,
  anotarVersao,
  BASE,
  comoVoltar,
  dependenciasEmDia,
  ORIGEM,
  PORTA,
  PORTA_DO_BANCO,
  PROJETO,
  pastaDeUso,
  versaoDaCompilacao,
} from "./regras.ts";
import {
  aplicarSenhas,
  confiaPelaRede,
  lerHba,
  ligarSenha,
  type NoBanco,
  recarregar,
  senhaDe,
} from "./senha.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
const WEB = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const NEXT = join(WEB, "node_modules/next/dist/bin/next");
const pasta = pastaDeUso();
const PROCESSO = join(pasta, "servico.pid");
const AGENDADOR = join(pasta, "agendador.pid");
const VISITAS = fileURLToPath(new URL("./agendador.ts", import.meta.url));
const ATUAL = join(pasta, "compilacao-atual");
const EM_CURSO = join(pasta, ANOTACAO);
const [UMA, OUTRA] = [".next-uso", ".next-uso-b"];
const conhecida = (valor: unknown): valor is string => valor === UMA || valor === OUTRA;
function atual(): string {
  if (!existsSync(ATUAL)) return UMA;
  const marca = readFileSync(ATUAL, "utf8").trim();
  if (conhecida(marca)) return marca;
  throw new Parada(
    `O arquivo ${ATUAL} não diz ${UMA} nem ${OUTRA}, e nada foi ligado. Corrija-o e rode de novo.`,
  );
}
const compilado = (destino: string) => join(WEB, destino, "BUILD_ID");
/** Fica na pasta enquanto se compila: sobrando, a compilação foi cortada ou falhou. */
const compilando = (destino: string) => join(pasta, `compilando${destino}`);
/** As migrações do código de que a compilação saiu. */
const listaDe = (destino: string) => join(WEB, destino, "migracoes.json");
const migracoesDoCodigo = () =>
  readdirSync(new URL("../banco/migracoes/", import.meta.url))
    .filter((nome) => nome.endsWith(".sql"))
    .sort();

/** Uma frase para a pessoa, sem pilha de erro. */
class Parada extends Error {}
/** O banco está à frente da versão que ligaria: a frase já diz o que fazer. */
class Recusada extends Parada {}

/** De uma vez: um corte no meio deixa o arquivo de antes, e não a metade do novo. */
function gravar(arquivo: string, texto: string) {
  writeFileSync(`${arquivo}.novo`, texto, { mode: 0o600 });
  renameSync(`${arquivo}.novo`, arquivo);
}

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

const noBanco: NoBanco = (comando, entrada) => {
  const saida = spawnSync(
    "docker",
    ["exec", "-i", "-u", "postgres", `${PROJETO}-banco-1`, ...comando],
    {
      input: entrada ?? "",
      encoding: "utf8",
    },
  );
  // Só a primeira linha: as seguintes repetem o comando que o banco recebeu.
  if (saida.status !== 0) throw new Error(saida.stderr?.split("\n")[0] || "o Docker não respondeu");
  return saida.stdout;
};

/**
 * Liga o contêiner e devolve como cada papel se conecta. Com a senha já ligada, o arquivo é quem
 * manda: um arquivo perdido ganha senhas novas, que o banco passa a ter.
 */
function ligarBanco() {
  const banco = meu().ligar();
  if (!confiaPelaRede(lerHba(noBanco))) {
    aplicarSenhas(pasta, noBanco);
    // Fechado no arquivo pode não ter sido relido, se o comando anterior foi cortado.
    recarregar(noBanco);
  }
  return (papel: string) => ({ ...banco, usuario: papel, senha: senhaDe(pasta, papel) });
}

type Endereco = NonNullable<ReturnType<ReturnType<typeof meu>["endereco"]>>;

/** `null` quando entrou; senão, o erro. */
const recusa = (banco: Endereco, papel: string, senha: string) =>
  conectar({ ...banco, senha }, papel, BASE).then(
    async (conexao) => {
      await conexao.end();
      return null;
    },
    (erro: Error & { code?: string }) => erro,
  );

/** Se o banco existente passa a pedir senha. Falhando, o ambiente segue como antes e avisa. */
async function protegerBanco() {
  try {
    const banco = meu().ligar();
    await ligarSenha({
      pasta,
      noBanco,
      entra: async (papel, senha) => (await recusa(banco, papel, senha)) === null,
    });
    console.log("O banco pede senha para quem chega pela porta.");
  } catch (erro) {
    const motivo = (erro as Error).message.split("\n")[0];
    const pede = jaPedeSenha();
    const frase =
      pede === null
        ? "não deu para conferir a senha do banco"
        : pede
          ? "o banco pede senha, mas a conferência dela falhou"
          : "a senha do banco NÃO foi ligada, e o ambiente continua entrando como antes";
    console.log(`ATENÇÃO: ${frase}. Motivo: ${motivo}`);
  }
}

/** Se o arquivo de regras já exige senha; `null` quando não deu para ler. */
function jaPedeSenha(): boolean | null {
  try {
    return !confiaPelaRede(lerHba(noBanco));
  } catch {
    return null;
  }
}

/** Em toda subida, enquanto a conversão não tiver terminado. */
function avisarSemSenha() {
  const pede = jaPedeSenha();
  if (pede) return;
  console.log(
    pede === null
      ? "ATENÇÃO: não deu para conferir a senha do banco. Veja `pnpm uso:situacao`."
      : "ATENÇÃO: o banco ainda aceita entrar sem senha. Rode `pnpm uso:atualizar`, que copia antes de ligar a senha.",
  );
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
  const pedidas = migracoesDoCodigo();
  writeFileSync(compilando(destino), "", { mode: 0o600 });
  rmSync(listaDe(destino), { force: true });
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
  gravar(listaDe(destino), JSON.stringify(pedidas));
  anotarVersao(join(WEB, destino), RAIZ);
  anotarGoogle(join(WEB, destino));
  rmSync(compilando(destino));
}

/** Código novo não é ligado sobre um banco sem as migrações dele: só o `atualizar` as põe. */
async function exigirMigracoes(pedidas: readonly string[]) {
  const aplicadas = await migracoesAplicadas();
  // Sem base, quem recusa é o `prepararBanco`, com a frase certa.
  const faltam = aplicadas ? faltamMigracoes(pedidas, aplicadas) : [];
  if (faltam.length === 0) return;
  throw new Parada(
    `Faltam ao banco ${faltam.length} migração(ões) que esta versão pede, a primeira ${faltam[0]}. Rode \`pnpm uso:atualizar\`, que copia antes de migrar.`,
  );
}

/**
 * Liga o banco e cria a base na primeira vez. Migração nova só entra quando se pede, depois da
 * cópia, e entra inteira ou nenhuma. Num ambiente já em uso, base que sumiu não é recriada: uma
 * vazia no lugar esconderia a perda.
 */
async function prepararBanco(migrando: boolean, emUso = existsSync(ATUAL)) {
  const como = ligarBanco();
  const admin = await conectar(como("postgres"));
  let existe: boolean;
  try {
    existe =
      (await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [BASE])).rowCount === 1;
  } finally {
    await admin.end();
  }
  if (!existe) {
    if (emUso) {
      throw new Parada("A base deste ambiente não existe mais, e outra não é criada no lugar.");
    }
    // Base que ainda não existe é de banco sem senha: ela só entra depois da base pronta.
    return criarBase(como("postgres"), BASE);
  }
  if (!migrando) return;
  const migrador = await conectar(como("app_migrator"), "app_migrator", BASE);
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
    env: { ...ambienteDaCompilacao(pasta, join(WEB, atual())), USO_DIST: atual() },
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
    env: ambienteDoAgendador(pasta),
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
    // Só depois de o processo sair: ele pode soltar a porta e continuar escrevendo.
    for (let vez = 0; processoNoAr() || (await ocupada(PORTA)); vez += 1) {
      if (vez === 300) {
        throw new Parada(`O serviço (processo ${pid}) não saiu. Encerre-o e rode de novo.`);
      }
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
    // Aqui só na primeira vez, com o banco vazio. Num ambiente em uso, é o `atualizar`, com cópia.
    if (migrando) await protegerBanco();
    // Base pronta é ambiente em uso, mesmo que o serviço não suba.
    if (!existsSync(ATUAL)) gravar(ATUAL, atual());
    // A compilação sem a lista, de antes dela existir, passa sem a conferência.
    const lista = listaDe(atual());
    if (existsSync(lista)) await exigirMigracoes(JSON.parse(readFileSync(lista, "utf8")));
    // O que volta ao ar depois de uma migração que não entrou também passa por aqui.
    await exigirVersaoQueConheceOBanco("subir", atual());
  } catch (erro) {
    naoSeguiu(erro);
  }
  try {
    await ligarServico();
  } catch (erro) {
    meu().parar();
    throw erro;
  }
  console.log(`No ar em ${ORIGEM}. Os e-mails ficam em ${ORIGEM}/uso/caixa`);
  avisarSemSenha();
}

function lerAnotacao(): EmCurso {
  try {
    const lida = JSON.parse(readFileSync(EM_CURSO, "utf8")) as EmCurso;
    const inteira =
      conhecida(lida?.antiga) &&
      conhecida(lida.nova) &&
      typeof lida.antes === "string" &&
      (lida.copia === undefined || typeof lida.copia === "string");
    if (inteira) return lida;
  } catch {
    // Cai na mesma frase.
  }
  throw new Parada(
    `O arquivo ${EM_CURSO} não pôde ser entendido, e nada foi ligado. Mova-o para outro lugar e rode \`pnpm uso:atualizar\`, que copia o banco antes de migrar. As cópias anteriores estão em ${join(pasta, "copias")}.`,
  );
}

const responde = async () =>
  processoNoAr() !== null &&
  (await fetch(`${ORIGEM}/entrar`, { signal: AbortSignal.timeout(5000) }).then(
    (resposta) => resposta.ok,
    () => false,
  ));

/** Serviço respondendo é troca que chegou ao fim: a volta não pode mais apontar para a cópia dela. */
async function encerrarAnotacao() {
  if (existsSync(EM_CURSO) && (await responde())) rmSync(EM_CURSO);
}

/**
 * Depois de uma atualização que não terminou, quem diz a versão é o banco. Devolve a anotação
 * quando ele já não é o da antiga.
 */
async function resolverCorte(): Promise<EmCurso | undefined> {
  if (!existsSync(EM_CURSO)) return undefined;
  const emCurso = lerAnotacao();
  let aplicadas: string;
  try {
    aplicadas = await migracoesAplicadas();
  } catch (erro) {
    throw new Parada(
      `Uma atualização não terminou e o banco não respondeu para dizer qual versão serve. Nada foi ligado: ${(erro as Error).message}`,
    );
  }
  const serve = qualServe(emCurso, aplicadas);
  console.log(
    serve === "nova"
      ? `A última atualização não terminou. O banco já mudou: vale a versão nova (${emCurso.nova}).`
      : `A última atualização não terminou. O banco não mudou: vale a versão anterior (${emCurso.antiga}).`,
  );
  if (serve === "nova") {
    gravar(ATUAL, emCurso.nova);
    return emCurso;
  }
  gravar(ATUAL, emCurso.antiga);
  rmSync(EM_CURSO);
  return undefined;
}

async function subir() {
  exigirSemArquivoDeAmbiente();
  exigirDocker();
  // Arquivo de senhas ou do Google corrompido para aqui, antes de mexer em qualquer coisa.
  senhaDe(pasta, "app_service");
  lerChavesDoGoogle(pasta);
  const noAr = processoNoAr();
  if (noAr) {
    if (!agendadorNoAr()) ligarAgendador(noAr);
    await encerrarAnotacao();
    if (meu().endereco()) avisarSemSenha();
    return console.log(`Já está no ar em ${ORIGEM}.`);
  }
  await exigirPortasLivres();
  await resolverCorte();
  // Depois da primeira vez, só o `atualizar` migra: é ele que copia antes.
  const primeiraVez = !existsSync(ATUAL);
  if (primeiraVez && (meu().existe() || meu().temVolume()) && (await migracoesAplicadas())) {
    meu().parar();
    throw new Parada(
      "Este banco já está em uso e não há registro da versão. Rode `pnpm uso:atualizar`, que copia antes de migrar.",
    );
  }
  const destino = atual();
  const porCompilar = !existsSync(compilado(destino)) || existsSync(compilando(destino));
  if (porCompilar) {
    // Antes de gastar os minutos: o código de agora pode ser mais velho que o banco, ou pedir o
    // que ele não tem. O que vai servir é conferido de novo ao ligar.
    if (!primeiraVez) {
      try {
        await exigirVersaoQueConheceOBanco("subir");
        await exigirMigracoes(migracoesDoCodigo());
      } catch (erro) {
        naoSeguiu(erro);
      }
    }
    compilar(destino);
  }
  await ligarTudo(primeiraVez);
  rmSync(EM_CURSO, { force: true });
}

async function parar() {
  await encerrarAnotacao();
  await desligarServico();
  exigirDocker();
  if (meu().existe()) meu().parar();
  console.log("Parado. Os dados ficam guardados.");
}

async function situacaoDaSenha(banco: Endereco) {
  // Uma senha errada de propósito: vazia, o driver buscaria outra no terminal de quem roda.
  const erro = await recusa(banco, "app_service", "errada");
  if (!erro) return "desligada";
  return erro.code === "28P01" ? "ligada" : "não conferida";
}

async function situacao() {
  exigirDocker();
  console.log(processoNoAr() ? `Serviço no ar em ${ORIGEM}.` : "Serviço parado.");
  const banco = meu().endereco();
  console.log(banco ? "Banco no ar." : "Banco parado.");
  const senha = banco ? await situacaoDaSenha(banco) : "não conferida, com o banco parado";
  console.log(`Senha do banco: ${senha}.`);
  console.log(agendadorNoAr() ? "Agendador no ar." : "Agendador parado.");
  console.log(`Google: ${situacaoDoGoogle()}.`);
  console.log(`Dados e registros em ${pasta}`);
}

function situacaoDoGoogle() {
  if (!lerChavesDoGoogle(pasta)) return "simulado";
  return aceitaGoogle(join(WEB, atual()))
    ? "ligado"
    : "simulado (as chaves valem depois do `pnpm uso:atualizar`)";
}

/** Cópia do banco e dos arquivos, com o serviço parado, antes de qualquer migração nova. */
function copiar(): string {
  const copias = join(pasta, "copias");
  mkdirSync(copias, { recursive: true, mode: 0o700 });
  const nome = new Date().toISOString().replace(/[:.]/g, "-");
  const destino = join(copias, `${nome}.dump`);
  // Só ganha o nome definitivo inteira: um corte deixa um `.parcial`, que ninguém restaura.
  const parcial = `${destino}.parcial`;
  const dentro = "/tmp/uso.dump";
  meu().composicao("exec", "-T", "banco", "pg_dump", "-U", "postgres", "-Fc", "-f", dentro, BASE);
  meu().composicao("cp", `banco:${dentro}`, parcial);
  chmodSync(parcial, 0o600);
  const arquivos = join(pasta, "arquivos");
  if (existsSync(arquivos)) {
    const copiaDosArquivos = join(copias, `${nome}-arquivos`);
    cpSync(arquivos, `${copiaDosArquivos}.parcial`, { recursive: true });
    renameSync(`${copiaDosArquivos}.parcial`, copiaDosArquivos);
  }
  renameSync(parcial, destino);
  return destino;
}

/** Os nomes do que já foi aplicado; vazio enquanto não há base. */
async function migracoesAplicadas(): Promise<string> {
  const como = ligarBanco();
  const admin = await conectar(como("postgres"));
  try {
    const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [BASE]);
    if (rowCount !== 1) return "";
  } finally {
    await admin.end();
  }
  const base = await conectar(como("postgres"), "postgres", BASE);
  try {
    // A trava das migrações: quem foi cortado no meio ainda pode estar rodando no servidor.
    await base.query("SET lock_timeout = '60s'");
    await base.query("SELECT pg_advisory_lock(hashtext('migracoes'))");
    const tabela = await base.query("SELECT to_regclass('migrations.applied') AS nome");
    if (!tabela.rows[0].nome) return "";
    const { rows } = await base.query("SELECT name FROM migrations.applied ORDER BY name");
    return rows.map(({ name }) => name).join(",");
  } finally {
    await base.end();
  }
}

const listaDaCompilacao = (destino: string): string[] | undefined =>
  existsSync(listaDe(destino)) ? JSON.parse(readFileSync(listaDe(destino), "utf8")) : undefined;

/** O commit de uma das duas compilações que conhece tudo o que o banco tem, se alguma conhece. */
function versaoQueConhece(aplicadas: string): string | undefined {
  const destino = [UMA, OUTRA].find((pasta) => {
    const lista = listaDaCompilacao(pasta);
    return lista && !bancoAFrente({ aplicadas, doCodigo: lista });
  });
  return destino && versaoDaCompilacao(join(WEB, destino)).APP_VERSAO;
}

/**
 * Ligar ou atualizar com o banco à frente poria no ar uma versão que grava sem entender o esquema.
 * O `atualizar` compila o código de agora, e só ele é conferido; ao ligar, a compilação `destino`
 * é conferida também. Quem chama desliga o banco que a conferência tiver ligado.
 */
async function exigirVersaoQueConheceOBanco(comando: "subir" | "atualizar", destino?: string) {
  if (!meu().existe() && !meu().temVolume()) return;
  const aplicadas = await migracoesAplicadas();
  const frente = bancoAFrente({
    aplicadas,
    doCodigo: migracoesDoCodigo(),
    daCompilacao: destino ? listaDaCompilacao(destino) : undefined,
  });
  if (!frente) return;
  const commit = versaoQueConhece(aplicadas);
  throw new Recusada(fraseDoBancoAFrente(frente, { comando, commit }));
}

/** Antes de ligar o serviço, o banco não passou: ele não fica ligado, e a frase diz por quê. */
function naoSeguiu(erro: unknown): never {
  meu().parar();
  if (erro instanceof Recusada) throw erro;
  const motivo = erro instanceof Error ? erro.message.split("\n")[0] : "erro desconhecido";
  throw new Parada(`O banco não ficou pronto, e nada foi ligado: ${motivo}`);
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
  // Antes de compilar e de parar o serviço.
  senhaDe(pasta, "app_service");
  lerChavesDoGoogle(pasta);
  const jaNoAr = Boolean(meu().endereco());
  try {
    await exigirVersaoQueConheceOBanco("atualizar");
  } catch (erro) {
    if (!jaNoAr) meu().parar();
    throw erro;
  }
  const jaEmUso = existsSync(ATUAL);
  await encerrarAnotacao();
  const preso = await resolverCorte();
  // Presa numa versão que não subiu, compila por cima dela: a outra pasta é a única boa.
  const antiga = preso ? preso.antiga : atual();
  const nova = preso ? preso.nova : antiga === UMA ? OUTRA : UMA;
  compilar(nova);
  await desligarServico();
  await trocar({
    ...(preso && { preso: { copia: preso.copia } }),
    async copiar() {
      await exigirPortasLivres();
      if (!meu().existe() && !meu().temVolume()) {
        if (jaEmUso) throw new Parada("O banco deste ambiente não existe mais.");
        // Sem banco ainda não há o que copiar.
        return undefined;
      }
      meu().ligar();
      const copia = copiar();
      console.log(`Cópia guardada em ${copia}`);
      return copia;
    },
    aplicadas: migracoesAplicadas,
    async migrar() {
      await prepararBanco(true, jaEmUso);
      await protegerBanco();
    },
    async ligarNova() {
      await ligarServico();
      console.log(`No ar em ${ORIGEM}. Os e-mails ficam em ${ORIGEM}/uso/caixa`);
    },
    voltarAntiga: () => ligarTudo(false),
    anotar: (antes, copia) =>
      gravar(EM_CURSO, JSON.stringify({ antiga, nova, antes, copia } satisfies EmCurso)),
    concluir: () => rmSync(EM_CURSO, { force: true }),
    marcar(versao) {
      if (versao === "nova") gravar(ATUAL, nova);
      else if (jaEmUso) gravar(ATUAL, antiga);
      else rmSync(ATUAL, { force: true });
    },
    comoVoltar: (copia) => {
      const { banco, codigo } = comoVoltar({
        pasta,
        copia,
        compilacao: antiga,
        comArquivos: existsSync(`${copia.replace(/\.dump$/, "")}-arquivos`),
      });
      return `Primeiro, com o código como está, cole inteiro:\n${banco}\nDepois volte o código para a versão anterior (git) e cole inteiro:\n${codigo}`;
    },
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

async function google() {
  const mudou = await comandoDoGoogle({
    pasta,
    origem: ORIGEM,
    argumentos: process.argv.slice(3),
    terminal: Boolean(process.stdin.isTTY),
    perguntar: perguntarNoTerminal,
    dizer: (frase) => console.log(frase),
  });
  if (!mudou) return;
  // Compilação anterior a este comando não recebe as chaves: religar não adiantaria.
  if (lerChavesDoGoogle(pasta) && existsSync(ATUAL) && !aceitaGoogle(join(WEB, atual()))) {
    return console.log("A versão compilada é anterior: rode `pnpm uso:atualizar` para valer.");
  }
  if (!processoNoAr()) return console.log("Rode `pnpm uso:subir` para valer.");
  exigirSemArquivoDeAmbiente();
  await desligarServico();
  await ligarServico();
  console.log("Serviço religado.");
}

const acoes: Record<string, () => unknown> = { subir, parar, situacao, atualizar, caixa, google };

try {
  const acao = acoes[process.argv[2] ?? ""];
  if (!acao) throw new Parada("Use subir, parar, situacao, atualizar, caixa ou google.");
  await acao();
} catch (erro) {
  console.error(
    erro instanceof Parada || erro instanceof RecusaDoGoogle
      ? erro.message
      : `Não deu certo: ${(erro as Error).message}`,
  );
  process.exitCode = 1;
}
