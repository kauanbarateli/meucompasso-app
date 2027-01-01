/**
 * Atualizar uma instalação que já tem tarefas, de verdade: com Docker, compilação e o app
 * instalado em pasta temporária. É o que vai acontecer muitas vezes com o app de teste.
 *
 * Em etapas, para cada uma caber em uma chamada da fila. O estado fica na pasta, e a última
 * etapa remove tudo:
 *
 *   ENSAIO_DA_ATUALIZACAO=pasta pnpm vitest run --project unidade \
 *     apps/mac/tests/atualizacao-real -t "etapa 3:"
 *
 * A versão antiga sai do histórico: o commit mais novo que já instala no formato de hoje e a que
 * falta alguma migração. Enquanto não houver um, é o próprio `HEAD` sem a migração mais nova.
 * Nada de resumo escrito à mão, que envelhece.
 */
// @vitest-environment node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomFillSync } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";
import identidade from "../identidade.json" with { type: "json" };
import { exigirPastaDeEnsaio } from "./lugar.ts";

const PEDIDA = process.env.ENSAIO_DA_ATUALIZACAO;
const PASTA = PEDIDA ? exigirPastaDeEnsaio(PEDIDA) : "";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const PROVAS = join(RAIZ, "dist/mac/provas");
const PORTA = 3247;
const ORIGEM = `http://127.0.0.1:${PORTA}`;
const ARQUIVO = `${identidade.arquivo}-teste`;
const SENHA = "senha-sintetica-local";
const BOA = "999999999998_ensaio_boa.sql";
const QUEBRADA = "999999999999_ensaio_quebrada.sql";
/** Aplica sem erro, e a versão anterior deixa de funcionar sobre o banco. */
const ROMPE = "999999999999_ensaio_rompe.sql";
const MIGRACOES = "infra/banco/migracoes";
const ROMPER = "ALTER TABLE tasks RENAME TO tasks_de_antes;\n";
/** Uma migração que não atrapalha ninguém, para os cortes no meio de uma atualização. */
const CORTE = "999999999999_ensaio_corte.sql";

const antiga = join(PASTA, "antiga");
const seguinte = join(PASTA, "seguinte");
const cortada = join(PASTA, "cortada");
const destino = join(PASTA, "Aplicativos");
const dados = join(PASTA, "dados");
const app = join(destino, `${ARQUIVO}.app`);

interface Retrato {
  tarefas: Record<string, unknown>[];
  contas: number;
  migracoes: string[];
}

interface Guardado {
  commit: string;
  /** As migrações de hoje que a versão antiga não tem. */
  faltam: string[];
  antes: Retrato;
  /** Os cabeçalhos da sessão aberta antes da primeira atualização. */
  sessao: Record<string, string>;
  painel: unknown;
}

const guardado = () => JSON.parse(readFileSync(join(PASTA, "estado.json"), "utf8")) as Guardado;
const guardar = (novo: Partial<Guardado>) => {
  const arquivo = join(PASTA, "estado.json");
  const atual = existsSync(arquivo) ? guardado() : {};
  writeFileSync(arquivo, JSON.stringify({ ...atual, ...novo }, null, 2));
};
const anotar = (linha: string) => {
  appendFileSync(join(PASTA, "anotado.txt"), `${linha}\n`);
  console.log(linha);
};

const git = (...argumentos: string[]) =>
  execFileSync("git", ["-C", RAIZ, ...argumentos], { encoding: "utf8" }).trim();

const migracoesDe = (commit: string) =>
  git("ls-tree", "--name-only", commit, `${MIGRACOES}/`)
    .split("\n")
    .map((caminho) => caminho.slice(MIGRACOES.length + 1));

/** O commit da versão antiga, e se é preciso tirar dele a migração mais nova. */
function versaoAntiga() {
  const deHoje = migracoesDe("HEAD");
  const instalar = "apps/mac/scripts/instalar.sh";
  for (const commit of git("rev-list", "HEAD").split("\n")) {
    if (!git("ls-tree", "--name-only", commit, instalar)) continue;
    // Só os que já instalam no formato de hoje: os de antes têm outro recibo.
    if (!git("show", `${commit}:${instalar}`).includes("preparar_versao")) break;
    const dele = migracoesDe(commit);
    const faltam = deHoje.filter((migracao) => !dele.includes(migracao));
    if (faltam.length > 0) return { commit, faltam, tirar: false };
  }
  return { commit: "HEAD", faltam: [deHoje.at(-1) ?? ""], tirar: true };
}

/** A árvore de um commit, sozinha numa pasta, com as dependências do que já está no Mac. */
function extrair(commit: string, pasta: string) {
  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });
  execFileSync("/bin/sh", [
    "-c",
    'git -C "$1" archive "$2" | tar -x -C "$3"',
    "sh",
    RAIZ,
    commit,
    pasta,
  ]);
  execFileSync("pnpm", ["install", "--offline", "--frozen-lockfile"], {
    cwd: pasta,
    env: { ...process.env, CI: "true" },
    stdio: "pipe",
  });
}

const ambienteDosScripts = () => {
  const { BANCO_PROJETO: _, BANCO_PORTA: __, ...ambiente } = process.env;
  return {
    ...ambiente,
    DESTINO: destino,
    DADOS: dados,
    PORTA: String(PORTA),
    PORTA_DO_BANCO: String(PORTA + 1),
  };
};

function rodar(arvore: string, script: string, ...argumentos: string[]) {
  return rodarCom({}, arvore, script, ...argumentos);
}

function rodarCom(
  mais: Record<string, string>,
  arvore: string,
  script: string,
  ...argumentos: string[]
) {
  const saida = spawnSync("/bin/bash", [join(arvore, "apps/mac/scripts", script), ...argumentos], {
    encoding: "utf8",
    timeout: 180_000,
    env: { ...ambienteDosScripts(), ...mais },
  });
  return { status: saida.status, erro: saida.stderr, tudo: `${saida.stdout}\n${saida.stderr}` };
}

function certo(arvore: string, script: string) {
  const saida = rodar(arvore, script);
  expect(saida.status, saida.tudo.slice(-4000)).toBe(0);
  return saida.tudo;
}

const lerPlist = (arquivo: string, chave: string) =>
  execFileSync("/usr/bin/plutil", ["-extract", chave, "raw", "-o", "-", arquivo], {
    encoding: "utf8",
  }).trim();
const recibo = (chave: string) => lerPlist(join(dados, "recibo.plist"), chave);
const resumoDoApp = () =>
  createHash("sha256")
    .update(readFileSync(join(app, "Contents/MacOS", ARQUIVO)))
    .update(readFileSync(join(app, "Contents/Resources/recibo")))
    .digest("hex");

const sql = (consulta: string) =>
  execFileSync(
    "docker",
    [
      "exec",
      `${recibo("projeto")}-banco-1`,
      "psql",
      "-U",
      "postgres",
      "-d",
      "app",
      "-tAc",
      consulta,
    ],
    { encoding: "utf8" },
  ).trim();

const retrato = (): Retrato => ({
  tarefas: JSON.parse(sql("SELECT json_agg(to_jsonb(t) ORDER BY id) FROM tasks t")),
  contas: Number(sql('SELECT count(*) FROM identity."user"')),
  migracoes: sql(
    "SELECT name || ' ' || checksum || ' ' || applied_at FROM migrations.applied ORDER BY name",
  ).split("\n"),
});
const nomes = (migracoes: string[]) => migracoes.map((linha) => linha.split(" ")[0] ?? "");
const sessoes = () => Number(sql("SELECT count(*) FROM identity.session"));

const VERSOES = { "x-app-version": identidade.versao, "x-app-contract": "1" };

async function entrar(email: string) {
  const fazer = () =>
    fetch(`${ORIGEM}/api/entrar`, {
      method: "POST",
      headers: { ...VERSOES, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ email, senha: SENHA }),
    });
  // O serviço pode ter sido reiniciado: a conexão guardada da vez anterior cai na primeira.
  const resposta = await fazer().catch(fazer);
  expect(resposta.status).toBe(200);
  const corpo = (await resposta.json()) as { data: { conta: string } };
  const cookie = resposta.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { ...VERSOES, origin: ORIGEM, cookie, "x-app-account": corpo.data.conta };
}

const consultarHoje = (cabecalhos: Record<string, string>) =>
  fetch(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`, { headers: cabecalhos });

async function painel(cabecalhos: Record<string, string>) {
  const resposta = await consultarHoje(cabecalhos);
  expect(resposta.status).toBe(200);
  return ((await resposta.json()) as { data: { hoje: string; tarefas: unknown[] } }).data;
}

const relogio = { agora: () => instante(new Date().toISOString()) };
const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });

async function comandar(cabecalhos: Record<string, string>, comando: Record<string, unknown>) {
  const resposta = await fetch(`${ORIGEM}/api/v1/comandos`, {
    method: "POST",
    headers: { ...cabecalhos, "content-type": "application/json" },
    body: JSON.stringify({
      contract: "sync/v1",
      operation_id: ids.novo(),
      after: null,
      created_at: new Date().toISOString(),
      ...comando,
    }),
  });
  const texto = await resposta.text();
  const recebido = JSON.parse(texto).receipt as { result: string; version: number };
  // O serviço responde 200 também quando recusa: quem diz é o recibo.
  expect([resposta.status, recebido?.result], `${comando.command}: ${texto}`).toEqual([
    200,
    "applied",
  ]);
  return recebido;
}

async function criar(cabecalhos: Record<string, string>, titulo: string, prazo: string | null) {
  const id = ids.novo();
  const recebido = await comandar(cabecalhos, {
    command: "criarTarefa",
    entity_id: id,
    observed_version: null,
    changes: { title: { next: titulo }, description: { next: "" }, due_on: { next: prazo } },
  });
  return { id, versao: recebido.version };
}

/** Uma conta que não vem da semente da instalação, com o mesmo caminho do ensaio com janela. */
async function criarConta(email: string) {
  const banco = criarBanco({
    connectionString: `postgresql://app_service@127.0.0.1:${PORTA + 1}/app`,
  });
  const segredo = /SESSAO_SEGREDO=(\w+)/.exec(readFileSync(join(dados, "segredos"), "utf8"))?.[1];
  const acesso = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: segredo ?? "",
    origem: ORIGEM,
  });
  try {
    const titular = await acesso.criarAcesso({ email, senha: SENHA, nome: "Conta Criada" });
    await banco.comoPessoa(titular, (transacao) =>
      contaNoServidor.criar(
        transacao,
        { titular, fuso: fuso("America/Sao_Paulo") },
        instante(new Date().toISOString()),
      ),
    );
    // A versão antiga pode ser de antes do aceite: só há o que aceitar se a tabela existir.
    const aceite = "SELECT 1 FROM pg_tables WHERE tablename = 'policy_acceptances'";
    if ((await banco.conexoes.query(aceite)).rowCount) {
      await aceitar(banco, titular, textosAtuais());
    }
  } finally {
    await banco.fechar();
  }
}

/**
 * Conta que não veio da semente da instalação: depois de atualizar para a versão com aceite,
 * é recusada até a própria pessoa aceitar, pela rota da tela. Ninguém aceita por ela.
 */
async function aceitarNaTelaSeFaltar(email: string) {
  const sessao = await entrar(email);
  const antes = await consultarHoje(sessao);
  if (antes.status === 200) return;
  const recusa = (await antes.json()) as { error: { code: string } };
  expect([antes.status, recusa.error.code]).toEqual([403, "aceite_pendente"]);
  const campos = new URLSearchParams({ conta: sessao["x-app-account"], aceite: "on" });
  for (const [documento, versao] of Object.entries(textosAtuais())) {
    campos.set(documento, String(versao));
  }
  const resposta = await fetch(`${ORIGEM}/api/aceite`, {
    method: "POST",
    headers: sessao,
    body: campos,
    redirect: "manual",
  });
  expect([resposta.status, resposta.headers.get("location")]).toEqual([303, "/"]);
}

/** Nada do que existia mudou. Coluna nova de uma migração não conta como mudança. */
async function conferirTarefas(antes: Retrato, painelAntes: unknown) {
  const agora = retrato();
  expect(agora.contas).toBe(antes.contas);
  expect(agora.tarefas).toHaveLength(antes.tarefas.length);
  for (const [indice, tarefa] of antes.tarefas.entries()) {
    expect(agora.tarefas[indice]).toMatchObject(tarefa);
  }
  expect(await painel(await entrar("a@exemplo.invalid"))).toMatchObject(painelAntes as object);
  await aceitarNaTelaSeFaltar("c@exemplo.invalid");
  expect((await painel(await entrar("c@exemplo.invalid"))).tarefas).toHaveLength(1);
  return agora;
}

const processosDoApp = () =>
  spawnSync("/usr/bin/pgrep", ["-f", `${app}/Contents/MacOS/`], { encoding: "utf8" })
    .stdout.split("\n")
    .filter(Boolean)
    .map(Number);

async function fecharApp() {
  for (const pid of processosDoApp()) process.kill(pid);
  await vi.waitFor(() => expect(processosDoApp()).toEqual([]), { timeout: 10_000 });
}

/** Só a janela do app, achada pelo processo dele. */
function capturar(nome: string) {
  const fonte = join(PASTA, "janela.swift");
  writeFileSync(
    fonte,
    `import CoreGraphics
let pid = Int(CommandLine.arguments[1])!
let lista = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
for janela in lista where janela["kCGWindowOwnerPID"] as? Int == pid && janela["kCGWindowLayer"] as? Int == 0 {
  print(janela["kCGWindowNumber"] as! Int)
  break
}
`,
  );
  const janela = execFileSync("swift", [fonte, String(processosDoApp()[0])], {
    encoding: "utf8",
    env: { ...process.env, DEVELOPER_DIR: "/Applications/Xcode.app/Contents/Developer" },
  }).trim();
  mkdirSync(PROVAS, { recursive: true });
  const arquivo = join(PROVAS, `atualizacao-${nome}.png`);
  execFileSync("/usr/sbin/screencapture", ["-x", "-o", `-l${janela}`, arquivo]);
}

const pausa = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));
const noAr = () =>
  fetch(`${ORIGEM}/entrar`).then(
    (resposta) => resposta.ok,
    () => false,
  );

const registro = () => readFileSync(join(dados, "falha.log"), "utf8");
const copias = () => readdirSync(join(dados, "copias")).sort();

/** Três linhas, sem rastro: o que falhou, que nada se perdeu e que a anterior segue ou voltou. */
function falhaDita(erro: string, etapa: string, volta: RegExp) {
  const linhas = erro.trim().split("\n");
  expect(linhas, erro).toHaveLength(3);
  expect(linhas[0]).toContain(`A atualização falhou ao ${etapa}.`);
  expect(linhas[0]).toContain(join(dados, "falha.log"));
  expect(linhas[1]).toContain("Nada foi perdido");
  expect(linhas[2]).toMatch(volta);
}

/** Abre o app instalado, espera entrar no serviço, fotografa e fecha. */
async function abrirEVer(nome: string) {
  const antes = sessoes();
  execFileSync("/usr/bin/open", [app]);
  await vi.waitFor(() => expect(processosDoApp()).toHaveLength(1), { timeout: 15_000 });
  await vi.waitFor(() => expect(sessoes()).toBeGreaterThan(antes), { timeout: 15_000 });
  await pausa(2000);
  capturar(nome);
  await fecharApp();
}

const tarefasDaContaDoApp = async () => (await painel(await entrar("a@exemplo.invalid"))).tarefas;

describe.skipIf(!PASTA)("atualização de uma instalação com tarefas", { timeout: 200_000 }, () => {
  const esperadas = () => (guardado().painel as { tarefas: unknown[] }).tarefas;

  it("etapa 1: prepara a versão antiga, tirada do histórico", () => {
    mkdirSync(PASTA, { recursive: true });
    const { commit, faltam, tirar } = versaoAntiga();
    extrair(commit, antiga);
    if (tirar) for (const nome of faltam) rmSync(join(antiga, MIGRACOES, nome));
    guardar({ commit, faltam });
    anotar(
      `versão antiga: ${git("log", "-1", "--format=%h", commit)}${tirar ? " sem" : ", a que faltam"} ${faltam.join(", ")}`,
    );
  });

  it("etapa 2: prepara a versão seguinte, com uma migração boa e outra quebrada", () => {
    extrair("HEAD", seguinte);
    writeFileSync(join(seguinte, MIGRACOES, BOA), "CREATE TABLE ensaio_boa (id int);\n");
    writeFileSync(join(seguinte, MIGRACOES, QUEBRADA), "CREATE TABLE ensaio (id nao_existe);\n");
  });

  it("etapa 3: instala a versão antiga e cria conta e tarefas", async () => {
    certo(antiga, "instalar.sh");
    const sessao = await entrar("a@exemplo.invalid");
    const { hoje } = await painel(sessao);
    const ontem = new Date(Date.parse(`${hoje}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

    await criar(sessao, "Pagar o condomínio", hoje);
    const feita = await criar(sessao, "Enviar o relatório", hoje);
    await comandar(sessao, {
      command: "concluirTarefa",
      entity_id: feita.id,
      observed_version: feita.versao,
      changes: { status: { seen: "open", next: "done" } },
    });
    await criar(sessao, "Revisão da avaliação ☕️: não esquecer 👩‍👩‍👧", ontem);
    await criarConta("c@exemplo.invalid");
    await criar(await entrar("c@exemplo.invalid"), "Tarefa da conta criada", hoje);

    const antes = retrato();
    expect(antes.tarefas.length).toBeGreaterThanOrEqual(4);
    guardar({ antes, sessao, painel: await painel(sessao) });
    anotar(`antes: ${antes.tarefas.length} tarefas, ${antes.migracoes.length} migrações`);
  });

  it("etapa 4: atualiza para o commit de agora, com o que faltava aplicado uma vez", async () => {
    const { antes, sessao, painel: painelAntes, faltam } = guardado();
    const valor = recibo("valor");

    certo(RAIZ, "instalar.sh");

    const resposta = await consultarHoje(sessao).catch(() => consultarHoje(sessao));
    anotar(`a sessão aberta antes da atualização respondeu ${resposta.status}`);
    expect([200, 401]).toContain(resposta.status);
    const agora = await conferirTarefas(antes, painelAntes);
    // As antigas, com a mesma hora de aplicação: não rodaram de novo.
    expect(agora.migracoes.slice(0, antes.migracoes.length)).toEqual(antes.migracoes);
    expect(nomes(agora.migracoes.slice(antes.migracoes.length))).toEqual(faltam);
    expect(copias()).toHaveLength(1);
    expect(recibo("valor")).toBe(valor);
    guardar({ antes: agora });
  });

  it("etapa 5: repetir a atualização não muda nada", async () => {
    const { antes, painel: painelAntes } = guardado();
    const valor = recibo("valor");

    certo(RAIZ, "instalar.sh");

    expect((await conferirTarefas(antes, painelAntes)).migracoes).toEqual(antes.migracoes);
    expect(copias()).toHaveLength(1);
    expect(recibo("valor")).toBe(valor);
  });

  it("etapa 6: com migração quebrada, para, diz qual e religa a versão anterior", async () => {
    const { antes } = guardado();
    const resumo = resumoDoApp();
    const versao = recibo("versao");

    const saida = rodar(seguinte, "instalar.sh");

    expect(saida.status).not.toBe(0);
    falhaDita(saida.erro, `aplicar a migração ${QUEBRADA}`, /^A versão anterior voltou ao ar\.$/);
    expect(saida.tudo).not.toMatch(/node:internal|at async|captureStackTrace/);
    expect(registro()).toContain('type "nao_existe" does not exist');
    const agora = retrato();
    expect(agora.tarefas).toEqual(antes.tarefas);
    expect(nomes(agora.migracoes).slice(antes.migracoes.length)).toEqual([BOA]);
    expect(resumoDoApp()).toBe(resumo);
    expect(recibo("versao")).toBe(versao);
    expect(copias()).toHaveLength(2);
    // Sem rodar mais nada: o serviço anterior já responde, com as tarefas.
    expect(await tarefasDaContaDoApp()).toEqual(esperadas());
  });

  it("etapa 6b: tentar de novo sobre o mesmo banco não cria outra cópia", async () => {
    // A primeira repetição copia o banco como a falha o deixou; a seguinte o reconhece.
    expect(rodar(seguinte, "instalar.sh").status).not.toBe(0);
    const depois = copias();
    expect(rodar(seguinte, "instalar.sh").status).not.toBe(0);
    expect(copias()).toEqual(depois);
    expect(depois).toHaveLength(3);
  });

  it("etapa 6c: migração que quebra as versões: a nova não passa na prova, e o banco volta à cópia", async () => {
    const { antes } = guardado();
    const quebrada = join(seguinte, MIGRACOES, QUEBRADA);
    const texto = readFileSync(quebrada, "utf8");
    rmSync(quebrada);
    writeFileSync(join(seguinte, MIGRACOES, ROMPE), ROMPER);

    const saida = rodar(seguinte, "instalar.sh");

    rmSync(join(seguinte, MIGRACOES, ROMPE));
    writeFileSync(quebrada, texto);
    expect(saida.status).not.toBe(0);
    expect(saida.erro).toContain("voltou à cópia feita antes de migrar");
    expect(saida.erro).toContain("A versão anterior voltou ao ar.");
    const agora = retrato();
    expect(agora.tarefas).toEqual(antes.tarefas);
    expect(nomes(agora.migracoes)).not.toContain(ROMPE);
    expect(await tarefasDaContaDoApp()).toEqual(esperadas());
    // A conferência não deixa nada: nem tarefa, nem a base de prova.
    expect(sql("SELECT count(*) FROM pg_database WHERE datname IN ('app_prova','app_volta')")).toBe(
      "0",
    );
  });

  it("etapa 7: depois da falha, o app anterior abre com as tarefas", async () => {
    await abrirEVer("depois-da-falha");
  });

  it("etapa 8: erro de sintaxe na tela: o serviço nem para, e o app abre", async () => {
    const tela = join(seguinte, "apps/web/app/layout.tsx");
    const certa = readFileSync(tela, "utf8");
    writeFileSync(tela, `${certa}\nconst quebrada = ;\n`);
    const processo = recibo("processo");

    const saida = rodar(seguinte, "instalar.sh");

    writeFileSync(tela, certa);
    expect(saida.status).not.toBe(0);
    falhaDita(saida.erro, "compilar o serviço", /^A versão anterior continua no ar\.$/);
    expect(recibo("processo")).toBe(processo);
    await abrirEVer("erro-de-sintaxe");
    expect(await tarefasDaContaDoApp()).toEqual(esperadas());
  });

  it("etapa 9: Ctrl-C no meio da compilação: o serviço nem para, e o app abre", async () => {
    const processo = recibo("processo");
    rmSync(join(dados, "falha.log"), { force: true });
    // Grupo próprio, como o de um terminal: o sinal alcança o script e a compilação.
    const filho = spawn("/bin/bash", [join(seguinte, "apps/mac/scripts/instalar.sh")], {
      env: ambienteDosScripts(),
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let erro = "";
    filho.stderr?.on("data", (pedaco) => {
      erro += pedaco;
    });
    const fim = new Promise<number | null>((pronto) => filho.on("close", pronto));
    await vi.waitFor(() => expect(registro()).toContain("Creating an optimized production build"), {
      timeout: 60_000,
      interval: 50,
    });
    process.kill(-(filho.pid ?? 0), "SIGINT");

    expect(await fim).not.toBe(0);
    falhaDita(erro, "compilar o serviço", /^A versão anterior continua no ar\.$/);
    expect(recibo("processo")).toBe(processo);
    await abrirEVer("ctrl-c");
    expect(await tarefasDaContaDoApp()).toEqual(esperadas());
  });

  it("etapa 10: corrigida a migração, atualizar funciona", async () => {
    const { antes, painel: painelAntes } = guardado();
    writeFileSync(join(seguinte, MIGRACOES, QUEBRADA), "CREATE TABLE ensaio (id int);\n");

    certo(seguinte, "instalar.sh");

    const agora = await conferirTarefas(antes, painelAntes);
    expect(agora.migracoes.slice(0, antes.migracoes.length)).toEqual(antes.migracoes);
    expect(nomes(agora.migracoes.slice(antes.migracoes.length))).toEqual([BOA, QUEBRADA]);
    expect(copias()).toHaveLength(2);
    guardar({ antes: agora });
  });

  it("etapa 11: apagada a cópia que instalou, o serviço segue e o app abre depois de reiniciar", async () => {
    rmSync(seguinte, { recursive: true, force: true });

    expect(await tarefasDaContaDoApp()).toEqual(esperadas());
    // Como depois de reiniciar o Mac: serviço parado, e quem abre é outra cópia.
    process.kill(Number(recibo("processo")));
    await vi.waitFor(async () => expect(await noAr()).toBe(false), { timeout: 10_000 });
    const antes = sessoes();
    certo(RAIZ, "abrir.sh");
    await vi.waitFor(() => expect(sessoes()).toBeGreaterThan(antes), { timeout: 15_000 });
    await pausa(2000);
    capturar("sem-a-copia");
    await fecharApp();
    expect(await tarefasDaContaDoApp()).toEqual(esperadas());
  });

  it("etapa 12: uma cópia mais antiga é recusada antes de mudar qualquer coisa", async () => {
    const { antes } = guardado();
    const resumo = resumoDoApp();
    const processo = recibo("processo");

    for (const arvore of [RAIZ, antiga]) {
      const saida = rodar(arvore, "instalar.sh");

      expect(saida.status).not.toBe(0);
      expect(saida.erro).toContain("mais antiga que o app instalado");
      expect(saida.erro).toContain("Nada foi feito.");
    }
    expect(retrato()).toEqual(antes);
    expect(resumoDoApp()).toBe(resumo);
    expect(recibo("processo")).toBe(processo);
    expect(await noAr()).toBe(true);
  });

  it("etapa 13: volta à cópia do banco como o README diz, e instala por cima", async () => {
    const { antes, painel: painelAntes } = guardado();
    // A mais velha das duas: de antes das migrações do ensaio.
    const copia = join(dados, "copias", copias()[0] ?? "");
    process.kill(Number(recibo("processo")));
    await vi.waitFor(async () => expect(await noAr()).toBe(false), { timeout: 10_000 });

    execFileSync("/bin/sh", [
      "-c",
      'docker exec -i "$1-banco-1" pg_restore -U postgres --clean --create --exit-on-error -d postgres < "$2"',
      "sh",
      recibo("projeto"),
      copia,
    ]);
    certo(RAIZ, "instalar.sh");

    const agora = await conferirTarefas(antes, painelAntes);
    expect(nomes(agora.migracoes)).toEqual(migracoesDe("HEAD"));
    await criar(await entrar("a@exemplo.invalid"), "Criada depois de voltar", null);
  });

  /** Um comando de mentira na frente do PATH, para cortar ou atrapalhar num ponto certo. */
  function atravessar(nome: string, corpo: string) {
    const pasta = join(PASTA, `atravessado-${nome}`);
    mkdirSync(pasta, { recursive: true });
    writeFileSync(join(pasta, nome), `#!/bin/sh\n${corpo}\n`, { mode: 0o755 });
    return { PATH: `${pasta}:${process.env.PATH}` };
  }

  const bases = () =>
    execFileSync(
      "docker",
      [
        "exec",
        `${recibo("projeto")}-banco-1`,
        "psql",
        "-U",
        "postgres",
        "-tAc",
        "SELECT datname FROM pg_database WHERE datname LIKE 'app%' ORDER BY datname",
      ],
      { encoding: "utf8" },
    ).trim();

  /** App, serviço, recibo e banco da mesma versão, com as tarefas. */
  async function conferirVersao(versao: string, resumo: string, migracoes: string[]) {
    expect(recibo("versao")).toBe(versao);
    expect(resumoDoApp()).toBe(resumo);
    expect(nomes(retrato().migracoes)).toEqual(migracoes);
    const pid = recibo("processo");
    const pastaDoServico = execFileSync("/usr/sbin/lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], {
      encoding: "utf8",
    });
    expect(pastaDoServico).toContain(`/versoes/${versao}/`);
    expect((await tarefasDaContaDoApp()).length).toBeGreaterThanOrEqual(esperadas().length);
    expect(existsSync(join(dados, "troca.plist"))).toBe(false);
  }

  it("etapa 13b: cortado sem aviso ao trocar o app: abrir.sh não adivinha, instalar.sh termina", async () => {
    extrair("HEAD", cortada);
    writeFileSync(join(cortada, MIGRACOES, CORTE), "CREATE TABLE ensaio_corte (id int);\n");
    const antes = retrato();
    const versao = recibo("versao");
    const cortar = atravessar(
      "mv",
      'case "$1" in */.*.novo) kill -9 $PPID ;; esac\nexec /bin/mv "$@"',
    );

    expect(rodarCom(cortar, cortada, "instalar.sh").status).toBeNull();
    const aberto = rodar(cortada, "abrir.sh");

    expect(aberto.status).not.toBe(0);
    expect(aberto.erro).toContain("A atualização parou no meio");
    expect(await noAr()).toBe(false);
    certo(cortada, "instalar.sh");
    expect(recibo("versao")).not.toBe(versao);
    await conferirVersao(recibo("versao"), resumoDoApp(), [...nomes(antes.migracoes), CORTE]);
    expect(retrato().tarefas).toEqual(antes.tarefas);
  });

  it("etapa 13c: cortado durante a volta, entre apagar o banco e renomear a cópia", async () => {
    const antes = retrato();
    const [versao, resumo] = [recibo("versao"), resumoDoApp()];
    writeFileSync(join(cortada, MIGRACOES, ROMPE), ROMPER);
    // A restauração de verdade roda; depois o banco fica como no corte entre o DROP e o RENAME,
    // e o script morre.
    const cortar = atravessar(
      "node",
      `case "$*" in *"app-de-teste.ts restaurar "*)
  "${process.execPath}" "$@" || exit 1
  docker exec "${recibo("projeto")}-banco-1" psql -U postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'app'" -c "ALTER DATABASE app RENAME TO app_volta" >/dev/null
  kill -9 "$(cut -d' ' -f1 "${dados}.trava")"
  exit 1 ;;
esac
exec "${process.execPath}" "$@"`,
    );

    expect(rodarCom(cortar, cortada, "instalar.sh").status).toBeNull();
    expect(bases()).toBe("app_volta");
    const aberto = rodar(cortada, "abrir.sh");
    expect(aberto.status).not.toBe(0);
    expect(aberto.erro).toContain("A atualização parou no meio");

    // O comando impresso na falha vale com o banco ausente.
    execFileSync(
      "/bin/sh",
      [
        "-c",
        execFileSync(
          "/bin/bash",
          [
            "-c",
            '. "$1"; comando_para_restaurar "$(ler "$troca" copia)"',
            "_",
            join(cortada, "apps/mac/scripts/comum.sh"),
          ],
          { encoding: "utf8", env: ambienteDosScripts() },
        ),
      ],
      { stdio: "pipe" },
    );
    expect(nomes(retrato().migracoes)).toEqual(nomes(antes.migracoes));
    // E o estado do corte de novo, para instalar.sh terminar a troca sozinho.
    execFileSync("docker", [
      "exec",
      `${recibo("projeto")}-banco-1`,
      "psql",
      "-U",
      "postgres",
      "-c",
      "DROP DATABASE app_volta",
      "-c",
      "ALTER DATABASE app RENAME TO app_volta",
    ]);
    expect(bases()).toBe("app_volta");

    const saida = rodar(cortada, "instalar.sh");

    rmSync(join(cortada, MIGRACOES, ROMPE));
    expect(saida.status).not.toBe(0);
    expect(saida.erro).toContain("A versão anterior voltou ao ar.");
    expect(bases()).toBe("app");
    await conferirVersao(versao, resumo, nomes(antes.migracoes));
    expect(retrato().tarefas).toEqual(antes.tarefas);
  });

  it("etapa 13d: a porta real não sobe: fica a versão nova, com o motivo e o abrir.sh", async () => {
    const antes = retrato();
    const versao = recibo("versao");
    const registrado = join(PASTA, "ocupante.pid");
    // Alguém toma a porta entre a troca do app e o serviço subir.
    const ocupar = atravessar(
      "mv",
      `case "$1" in */.*.novo) /usr/bin/nc -lk 127.0.0.1 ${PORTA} </dev/null >/dev/null 2>&1 3>&- 9>&- & echo $! >"${registrado}" ;; esac
exec /bin/mv "$@"`,
    );

    const saida = rodarCom(ocupar, cortada, "instalar.sh");

    const ocupante = Number(readFileSync(registrado, "utf8"));
    const comando = execFileSync("/bin/ps", ["-o", "command=", "-p", String(ocupante)], {
      encoding: "utf8",
    });
    expect(comando).toContain("nc -lk");
    process.kill(ocupante);
    expect(saida.status).not.toBe(0);
    expect(saida.erro).toContain("A versão nova está instalada");
    expect(saida.erro).toContain(`A porta ${PORTA} está ocupada`);
    expect(saida.erro).toContain("abrir.sh");
    expect(recibo("versao")).not.toBe(versao);
    certo(cortada, "abrir.sh");
    await fecharApp();
    await conferirVersao(recibo("versao"), resumoDoApp(), nomes(antes.migracoes));
    expect(retrato().tarefas).toEqual(antes.tarefas);
  });

  it("etapa 13e: uma restauração órfã, solta depois de outra atualização, não apaga o banco em uso", async () => {
    const pausada = join(PASTA, "orfa-pausada");
    const solta = join(PASTA, "orfa-solta");
    const docker = execFileSync("/usr/bin/which", ["docker"], { encoding: "utf8" }).trim();
    for (const marca of [pausada, solta]) rmSync(marca, { force: true });
    // A órfã para com a cópia criada, antes de ler para ela e de trocar os nomes.
    const parar = atravessar(
      "docker",
      `case "$*" in *pg_restore*app_volta*) : >"${pausada}"; while [ ! -e "${solta}" ]; do sleep 0.2; done ;; esac
exec "${docker}" "$@"`,
    );
    // A restauração de uma execução que já morreu, com o que um script daria a ela.
    const antiga = "999999 Thu Jan  1 00:00:00 1970";
    writeFileSync(`${dados}.trava`, `${antiga}\n`);
    const orfa = spawn(
      process.execPath,
      ["infra/banco/app-de-teste.ts", "restaurar", join(dados, "copias", String(copias()[0]))],
      {
        cwd: RAIZ,
        env: {
          ...process.env,
          ...parar,
          BANCO_PROJETO: recibo("projeto"),
          BANCO_PORTA: recibo("portaDoBanco"),
          BANCO_RAIZ: dados,
          BANCO_OPERACAO: antiga,
          BANCO_TRAVA: `${dados}.trava`,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let dito = "";
    orfa.stderr.on("data", (pedaco) => {
      dito += String(pedaco);
    });
    const saiu = new Promise<number | null>((resolver) => orfa.on("close", resolver));
    await vi.waitFor(() => expect(existsSync(pausada)).toBe(true), { timeout: 60_000 });

    certo(RAIZ, "instalar.sh");
    const depois = "Escrita depois de a restauração antiga ter parado";
    const sessao = await entrar("a@exemplo.invalid");
    await criar(sessao, depois, (await painel(sessao)).hoje);
    writeFileSync(solta, "");

    expect(await saiu, dito).not.toBe(0);
    expect(dito).toContain("Outra execução assumiu");
    expect(retrato().tarefas.map((tarefa) => tarefa.title)).toContain(depois);
  });

  it("etapa 14: remove tudo o que o ensaio criou", async () => {
    await fecharApp();
    const projeto = recibo("projeto");

    const saida = rodar(RAIZ, "remover.sh", "--apagar-dados", "--sem-perguntar");
    expect(saida.status, saida.tudo).toBe(0);

    const docker = (...argumentos: string[]) =>
      execFileSync("docker", argumentos, { encoding: "utf8" });
    expect(docker("ps", "-a", "--format", "{{.Names}}")).not.toContain(projeto);
    expect(docker("volume", "ls", "--format", "{{.Name}}")).not.toContain(projeto);
    expect(readdirSync(destino)).toEqual([]);
    console.log(readFileSync(join(PASTA, "anotado.txt"), "utf8"));
    rmSync(PASTA, { recursive: true, force: true });
  });
});
