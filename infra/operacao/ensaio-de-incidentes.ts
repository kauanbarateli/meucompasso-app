/**
 * Ensaio cronometrado dos roteiros de `docs/operacao/incidentes.md` (OP-04), contra o serviço
 * compilado e uma base descartável, com o comando `interruptor` e o SQL que o roteiro manda:
 *
 * `node infra/banco/com-base.ts node infra/operacao/ensaio-de-incidentes.ts [--saida <arquivo>]`
 *
 * Só dado sintético, sem fornecedor externo. Os tempos são de máquina: não contam a pessoa
 * lendo o roteiro, decidindo, ou mexendo no painel de um fornecedor. Sai 1 se algo não conferir.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as esperar } from "node:timers/promises";
import { parseArgs } from "node:util";
import pg from "pg";
import { textosAtuais } from "../../apps/web/legal/textos.ts";
import { conteiner } from "../banco/conteiner.ts";
import { desativarProtecaoDaCopia } from "../recuperacao/comando.ts";
import { CONECTORES, modulosDoRepositorio } from "./interruptor.ts";

const origem = new URL(process.env.APP_ORIGEM ?? "");
const bancoUrl = new URL(process.env.BANCO_SERVICO_URL ?? "");
if (
  !["localhost", "127.0.0.1"].includes(origem.hostname) ||
  !["localhost", "127.0.0.1"].includes(bancoUrl.hostname) ||
  !/^\/roteiro_[a-f0-9]{12}$/.test(bancoUrl.pathname)
) {
  throw new Error("Rode por infra/banco/com-base.ts, que cria a base local descartável.");
}
const { values: argumentos } = parseArgs({ options: { saida: { type: "string" } } });
const base = bancoUrl.pathname.slice(1);
const endereco = conteiner().endereco();
if (!endereco) throw new Error("O banco local não está no ar.");
const administrador = {
  host: endereco.host,
  port: endereco.porta,
  user: "postgres",
  password: endereco.senha,
};
const saude = randomBytes(24).toString("hex");
const operador = `operacao_ensaio_${randomBytes(4).toString("hex")}`;
const senhaDoOperador = randomBytes(18).toString("hex");

const conferencias: { roteiro: string; confere: string; ok: boolean; ms?: number }[] = [];
let roteiro = "preparo";
const conferir = (confere: string, ok: boolean, ms?: number) =>
  void conferencias.push({ roteiro, confere, ok, ...(ms !== undefined && { ms }) });
const tempos: Record<string, number> = {};
const desde = (inicio: number) => Math.round(performance.now() - inicio);

// --- O serviço ---

let servidor: ChildProcess | undefined;
let segredoDaSessao = process.env.SESSAO_SEGREDO as string;

async function iniciar() {
  if ((await readdir("apps/web")).some((nome) => nome === ".env" || nome.startsWith(".env."))) {
    throw new Error("Retire arquivos de ambiente da pasta do serviço antes do ensaio");
  }
  servidor = spawn(
    process.execPath,
    [
      "apps/web/node_modules/next/dist/bin/next",
      "start",
      "apps/web",
      "-H",
      origem.hostname,
      "-p",
      origem.port,
    ],
    {
      stdio: "ignore",
      env: {
        ...process.env,
        NODE_ENV: "production",
        EMAIL_REMETENTE: "",
        SESSAO_SEGREDO: segredoDaSessao,
        SAUDE_SEGREDO: saude,
      },
    },
  );
  await ate(async () => (await pedir("/api/saude")).status === 200, "o serviço responder", 30_000);
}

async function parar() {
  const processo = servidor;
  if (!processo || processo.exitCode !== null) return;
  const saiu = new Promise<void>((pronto) => processo.once("exit", () => pronto()));
  processo.kill("SIGKILL");
  await saiu;
}

interface Resposta {
  status: number;
  texto: string;
  codigo: string | undefined;
  recibo: string | undefined;
  cookies: string;
  conta: string | undefined;
}

async function pedir(
  caminho: string,
  { corpo, cabecalhos = {} }: { corpo?: unknown; cabecalhos?: Record<string, string> } = {},
): Promise<Resposta> {
  try {
    const resposta = await fetch(new URL(caminho, origem), {
      method: corpo === undefined ? "GET" : "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: {
        origin: origem.origin,
        ...(corpo !== undefined && { "content-type": "application/json" }),
        ...cabecalhos,
      },
      ...(corpo !== undefined && { body: JSON.stringify(corpo) }),
    });
    const texto = await resposta.text();
    let dados: {
      error?: { code?: string };
      receipt?: { result?: string };
      data?: { conta?: string };
    } = {};
    try {
      dados = JSON.parse(texto);
    } catch {
      // As páginas respondem em HTML.
    }
    return {
      status: resposta.status,
      texto,
      codigo: dados.error?.code,
      recibo: dados.receipt?.result,
      cookies: resposta.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";", 1)[0])
        .join("; "),
      conta: dados.data?.conta,
    };
  } catch {
    return {
      status: 0,
      texto: "",
      codigo: undefined,
      recibo: undefined,
      cookies: "",
      conta: undefined,
    };
  }
}

/** Devolve quanto levou até a condição valer. */
async function ate(condicao: () => Promise<boolean>, oQue: string, limite = 90_000) {
  const inicio = performance.now();
  while (!(await condicao())) {
    if (performance.now() - inicio > limite) throw new Error(`Passou do prazo sem ${oQue}.`);
    await esperar(500);
  }
  return desde(inicio);
}

// --- A pessoa sintética ---

const email = `ensaio-${randomBytes(6).toString("hex")}@exemplo.invalid`;
const senha = `frase-sintetica-${randomBytes(12).toString("hex")}`;
let sessao: Record<string, string> = {};

async function entrar() {
  const entrada = await pedir("/api/entrar", { corpo: { email, senha } });
  if (!entrada.conta || !entrada.cookies) return false;
  sessao = { cookie: entrada.cookies, "x-app-account": entrada.conta };
  return true;
}

async function comando(
  nome: string,
  { id = randomUUID() as string, versao = null as number | null, campos = {} } = {},
) {
  return pedir("/api/v1/comandos", {
    cabecalhos: sessao,
    corpo: {
      contract: "sync/v1",
      command: nome,
      operation_id: randomUUID(),
      entity_id: id,
      observed_version: versao,
      after: null,
      changes: campos,
      created_at: new Date().toISOString(),
    },
  });
}
const criarTarefa = (id?: string) =>
  comando("criarTarefa", {
    ...(id && { id }),
    campos: {
      title: { next: "Tarefa do ensaio" },
      description: { next: "" },
      due_on: { next: new Date().toISOString().slice(0, 10) },
    },
  });
const criarNota = () =>
  comando("criarNota", {
    campos: {
      title: { next: "Nota do ensaio" },
      content: {
        next: JSON.stringify({
          version: 1,
          blocks: [{ type: "paragraph", content: [{ text: "Sintética" }] }],
        }),
      },
      notebook_id: { next: null },
    },
  });
const consultar = (nome: string) => pedir(`/api/v1/consultas/${nome}`, { cabecalhos: sessao });

// --- Quem opera ---

/** O comando do roteiro, como a pessoa o digitaria, com o acesso de operação. */
function interruptor(...passos: string[]) {
  const url = `postgresql://${operador}:${senhaDoOperador}@${administrador.host}:${administrador.port}/${base}`;
  const saida = spawnSync(process.execPath, ["infra/operacao/interruptor.ts", ...passos], {
    encoding: "utf8",
    env: { ...process.env, BANCO_OPERACAO_URL: url },
  });
  if (saida.status !== 0) throw new Error(`O interruptor recusou: ${saida.stderr.trim()}`);
  return saida.stdout;
}
const desligar = (tipo: string, alvo: string, motivo: string) =>
  interruptor(
    "desligar",
    tipo,
    alvo,
    "--motivo",
    motivo,
    "--previsao",
    new Date(Date.now() + 3_600_000).toISOString(),
    "--quem",
    "ensaio",
    "--nota",
    "ensaio cronometrado",
  );
const ligar = (tipo: string, alvo: string) =>
  interruptor("ligar", tipo, alvo, "--quem", "ensaio", "--nota", "fim do ensaio");

async function comoAdmin(banco: string, texto: string) {
  const conexao = new pg.Client({ ...administrador, database: banco });
  await conexao.connect();
  try {
    return await conexao.query(texto);
  } finally {
    await conexao.end();
  }
}

async function voltouAoNormal(passos: string) {
  conferir(`${passos}: /api/saude responde`, (await pedir("/api/saude")).status === 200);
  const comBanco = await ate(
    async () =>
      (await pedir("/api/saude/banco", { cabecalhos: { authorization: `Bearer ${saude}` } }))
        .status === 200,
    "o banco responder",
  );
  conferir(`${passos}: /api/saude/banco responde`, true, comBanco);
  conferir(`${passos}: a conta de teste entra`, await entrar());
  const id = randomUUID();
  const criada = await criarTarefa(id);
  const apagada = await comando("excluirTarefa", { id, versao: 1 });
  conferir(
    `${passos}: cria e apaga uma tarefa`,
    criada.recibo === "applied" && apagada.recibo === "applied",
  );
  conferir(`${passos}: nada ficou desligado`, interruptor("listar").includes("Nada desligado."));
}

// --- Os roteiros ---

async function moduloDesligado() {
  roteiro = "módulo desligado";
  const inicio = performance.now();
  conferir("antes, Tarefas grava", (await criarTarefa()).recibo === "applied");
  desligar("module", "tarefas", "defeito");
  const ms = await ate(
    async () =>
      (await criarTarefa()).codigo === "modulo_desligado" &&
      (await consultar("listaDeTarefas")).codigo === "modulo_desligado",
    "a API recusar Tarefas",
  );
  conferir("a API recusa comando e consulta do módulo em menos de um minuto", ms < 60_000, ms);
  conferir("o Painel abre", (await pedir("/", { cabecalhos: sessao })).status === 200);
  conferir("Notas continua gravando", (await criarNota()).recibo === "applied");
  conferir("Notas continua lendo", (await consultar("notas")).status === 200);
  conferir(
    "a página de situação abre sem entrar",
    (await pedir("/situacao")).texto.includes("Tarefas"),
  );
  ligar("module", "tarefas");
  const volta = await ate(async () => (await criarTarefa()).recibo === "applied", "Tarefas voltar");
  conferir("religado, volta em menos de um minuto", volta < 60_000, volta);
  tempos.moduloDesligado = desde(inicio);
}

async function siteForaDoAr() {
  roteiro = "site fora do ar";
  const inicio = performance.now();
  await parar();
  conferir("a queda aparece em /api/saude", (await pedir("/api/saude")).status !== 200);
  await iniciar();
  await voltouAoNormal("na volta");
  tempos.siteForaDoAr = desde(inicio);
}

async function vazamentoSuspeito() {
  roteiro = "vazamento suspeito";
  const inicio = performance.now();
  const modulos = modulosDoRepositorio();
  for (const modulo of modulos) desligar("module", modulo, "seguranca");
  for (const conector of CONECTORES) desligar("connector", conector, "seguranca");
  conferir(
    `${modulos.length} módulos e ${CONECTORES.length} conectores desligados, um comando cada`,
    true,
    desde(inicio),
  );
  const ms = await ate(
    async () => (await criarTarefa()).codigo === "modulo_desligado",
    "a API recusar",
  );
  conferir("a API recusa em menos de um minuto", ms < 60_000, ms);
  const sessaoAntiga = sessao;
  // Trocar o segredo e publicar de novo: aqui, reiniciar o serviço com outro.
  await parar();
  segredoDaSessao = randomBytes(32).toString("hex");
  await iniciar();
  const manual = await readFile("docs/operacao/incidentes.md", "utf8");
  const sql = /```sql\n\s*(BEGIN;[\s\S]*?COMMIT;)\s*```/.exec(manual)?.[1];
  if (!sql) throw new Error("O roteiro não tem o SQL que derruba os acessos.");
  await comoAdmin(base, sql);
  conferir("o SQL do roteiro roda como está escrito", true);
  const antiga = await pedir("/api/v1/consultas/notas", { cabecalhos: sessaoAntiga });
  conferir("a sessão de antes não vale mais", antiga.codigo === "sem_sessao");
  conferir("com tudo desligado, a pessoa ainda entra", await entrar());
  for (const modulo of modulos) ligar("module", modulo);
  for (const conector of CONECTORES) ligar("connector", conector);
  await ate(async () => (await criarTarefa()).recibo === "applied", "religar");
  conferir("religado, grava de novo", true);
  tempos.vazamentoSuspeito = desde(inicio);
}

async function cotaEsgotada() {
  roteiro = "cota esgotada";
  const inicio = performance.now();
  // O provedor suspende o banco: aqui, a base deixa de aceitar conexão.
  await comoAdmin("postgres", `ALTER DATABASE ${base} ALLOW_CONNECTIONS false`);
  await comoAdmin(
    "postgres",
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${base}'`,
  );
  conferir("com o banco parado, o site abre", (await pedir("/api/saude")).status === 200);
  const parado = await pedir("/api/saude/banco", {
    cabecalhos: { authorization: `Bearer ${saude}` },
  });
  conferir("e a saúde do banco acusa", parado.status === 503);
  conferir("nada grava", (await criarTarefa()).recibo !== "applied");
  await comoAdmin("postgres", `ALTER DATABASE ${base} ALLOW_CONNECTIONS true`);
  const retorno = performance.now();
  await voltouAoNormal("passo de retorno");
  conferir("passo de retorno inteiro", true, desde(retorno));
  tempos.cotaEsgotada = desde(inicio);
}

async function conectorRevogado() {
  roteiro = "conector revogado";
  const inicio = performance.now();
  const autorizar = () =>
    pedir("/api/conexoes/google/autorizar", { cabecalhos: sessao, corpo: {} });
  desligar("connector", "google", "fornecedor");
  const ms = await ate(
    async () => (await autorizar()).codigo === "modulo_desligado",
    "o conector recusar",
  );
  conferir("nenhuma autorização nova sai, em menos de um minuto", ms < 60_000, ms);
  conferir("o resto continua", (await criarTarefa()).recibo === "applied");
  ligar("connector", "google");
  await ate(async () => (await autorizar()).codigo !== "modulo_desligado", "o conector voltar");
  conferir("religado, o aviso some", true);
  tempos.conectorRevogado = desde(inicio);
}

async function copiaAtrasada() {
  roteiro = "cópia atrasada";
  const inicio = performance.now();
  await comoAdmin(
    base,
    `UPDATE recovery.copy_control SET configured = true, protection_enabled = true;
     INSERT INTO recovery.changes (schema_name, table_name, key, recorded_at)
       VALUES ('sintetico', 'ensaio', NULL, clock_timestamp() - interval '55 minutes')`,
  );
  const ms = await ate(async () => (await criarTarefa()).status === 503, "as gravações pausarem");
  conferir("com a cópia 55 minutos atrasada, as gravações pausam", true, ms);
  conferir("a leitura continua", (await consultar("listaDeTarefas")).status === 200);
  await desativarProtecaoDaCopia({
    captura: {
      origem: {
        async conectar() {
          const conexao = new pg.Client({ ...administrador, database: base });
          await conexao.connect();
          return conexao;
        },
      },
    },
  } as unknown as Parameters<typeof desativarProtecaoDaCopia>[0]);
  const volta = await ate(async () => (await criarTarefa()).recibo === "applied", "gravar de novo");
  conferir("com a proteção desativada, grava de novo", true, volta);
  await comoAdmin(
    base,
    `DELETE FROM recovery.changes WHERE schema_name = 'sintetico';
     UPDATE recovery.copy_control SET configured = false, protection_enabled = false`,
  );
  tempos.copiaAtrasada = desde(inicio);
}

let falha: string | null = null;
try {
  await comoAdmin(
    "postgres",
    `CREATE ROLE ${operador} LOGIN PASSWORD '${senhaDoOperador}' IN ROLE app_operator`,
  );
  await iniciar();
  const nova = await pedir("/api/conta", {
    corpo: {
      nome: "Pessoa do ensaio",
      email,
      senha,
      fuso: "UTC",
      aceite: textosAtuais(),
    },
  });
  if (!nova.conta || !(await entrar())) throw new Error("A conta do ensaio não foi criada.");
  for (const passo of [
    moduloDesligado,
    siteForaDoAr,
    vazamentoSuspeito,
    cotaEsgotada,
    conectorRevogado,
    copiaAtrasada,
  ]) {
    await passo();
  }
} catch (erro) {
  falha = `${roteiro}: ${erro instanceof Error ? erro.message : "falha desconhecida"}`;
} finally {
  await parar();
  await comoAdmin("postgres", `DROP ROLE IF EXISTS ${operador}`);
}

const aprovado = falha === null && conferencias.every((c) => c.ok);
const texto = `${JSON.stringify(
  { feitoEm: new Date().toISOString(), aprovado, falha, temposMs: tempos, conferencias },
  null,
  2,
)}\n`;
if (argumentos.saida) await writeFile(argumentos.saida, texto);
process.stdout.write(texto);
process.exitCode = aprovado ? 0 : 1;
