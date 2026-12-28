/**
 * O ensaio de ponta a ponta nesta máquina: dois Postgres em contêiner com senhas diferentes,
 * duas versões compiladas e os comandos de verdade. Só dados inventados, nada sai daqui. A
 * última etapa roda os passos do workflow contra a Vercel de mentira.
 *
 * `node infra/publicacao/ensaio.ts [--etapa <nome>] [--registro <arquivo>] [--fluxo <arquivo>]`
 *
 * Longo. Os passos pesados de cada publicação entram na fila de `PUBLICACAO_FILA`, se houver.
 * Para não prender a máquina, pode ser feito em chamadas separadas, uma por etapa, na ordem de
 * `ETAPAS`; entre elas ficam no ar os contêineres e os servidores. `--etapa fim` desliga tudo.
 * Para conferir só uma parte, cada etapa pede apenas as que `PRECISA` diz; o registro inteiro é
 * o do ensaio completo.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import pg from "pg";
import { parse } from "yaml";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { SENHA_SINTETICA, semear } from "../banco/sementes.ts";
import { impressaoDoBanco } from "./alvo.ts";
import { bancoDormindo } from "./dormindo.ts";
import { retratoDoEsquema } from "./lib/esquema.ts";
import { filaDoEnsaio } from "./lib/fila-do-ensaio.ts";
import { hospedagemLocal } from "./lib/hospedagem-local.ts";
import { portaLivre } from "./lib/processos.ts";
import { vercelFalso } from "./tests/vercel-falso.ts";

const RAIZ = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const COMPOSICAO = fileURLToPath(new URL("./compose.yaml", import.meta.url));
const NOMES = ["ensaio", "producao"] as const;
type Nome = (typeof NOMES)[number];

const { values } = parseArgs({
  options: {
    etapa: { type: "string" },
    registro: { type: "string" },
    fluxo: { type: "string" },
  },
});
/** O `publicar.yml` que a última etapa segue. Uma cópia sem `.github` o leva em outro caminho. */
const FLUXO = values.fluxo ?? ".github/workflows/publicar.yml";
if ((!values.etapa || values.etapa === "workflow") && !existsSync(resolve(RAIZ, FLUXO))) {
  throw new Error(`Não achei o fluxo de publicação em ${FLUXO}: aponte com --fluxo.`);
}
const resumo = createHash("sha256").update(RAIZ).digest("hex").slice(0, 8);
const projeto = `op01-ensaio-${resumo}`;
/** Sempre a mesma para esta cópia: é por ela que uma chamada continua a anterior. */
const pasta = join(realpathSync(tmpdir()), `ensaio-publicacao-${resumo}`);
const repositorio = join(pasta, "repositorio");
const ambientes = join(pasta, "ambientes");
const estado = join(pasta, "estado");
const pastaDasSaidas = join(pasta, "saidas");
const memoria = join(pasta, "memoria.json");

/** O que a tela de uma conta manda em todo pedido: a sessão e a conta para a qual foi montada. */
type Cabecalhos = Record<"cookie" | "x-app-account", string>;

interface Destino {
  origem: string;
  /** O endereço que o ambiente conhece é o do banco que dorme. */
  porta: number;
  portaDireta: number;
  variaveis: Record<string, string>;
}
type Senhas = Record<Nome, { admin: string; migrador: string; servico: string }>;

/** O que passa de uma etapa para a outra. Só valores inventados, fora do repositório. */
interface Memoria {
  feitas: string[];
  gastoMs: number;
  /** Tudo o que é segredo neste ensaio: no fim, nada disso pode estar em saída nenhuma. */
  segredos: string[];
  senhas: Senhas;
  destinos: Record<Nome, Destino>;
  versoes: { a: string; b: string; c: string };
  cabecalhos: Record<Nome, Cabecalhos>;
  esquemaInicial: string[];
  /** Quando a migração de B entrou na produção, lido logo depois da queda. */
  aplicadaEm: string[];
  registro: string[];
}

const sorteio = () => randomBytes(24).toString("hex");
const m: Memoria = existsSync(memoria)
  ? JSON.parse(readFileSync(memoria, "utf8"))
  : ({
      feitas: [],
      gastoMs: 0,
      segredos: [],
      destinos: {},
      cabecalhos: {},
      registro: [],
    } as unknown as Memoria);
const novoSegredo = () => {
  const valor = sorteio();
  m.segredos.push(valor);
  return valor;
};
m.senhas ??= Object.fromEntries(
  NOMES.map((nome) => [
    nome,
    { admin: novoSegredo(), migrador: novoSegredo(), servico: novoSegredo() },
  ]),
) as Senhas;
const { senhas, destinos } = m;
const gravarMemoria = () => writeFileSync(memoria, JSON.stringify(m), { mode: 0o600 });

/** Sem caminho desta máquina: o registro vai para o repositório. */
const limpar = (texto: string) =>
  texto.replaceAll(pasta, "<ensaio>").replaceAll(RAIZ, "<repositorio>");
function anotar(linha: string) {
  console.log(linha);
  m.registro.push(limpar(linha));
}
function provar(condicao: boolean, afirmacao: string) {
  anotar(`${condicao ? "PROVADO" : "FALHOU"}: ${afirmacao}`);
  if (!condicao) throw new Error(`Não se provou: ${afirmacao}`);
}

function rodar(
  programa: string,
  argumentos: string[],
  opcoes: { cwd?: string; env?: object } = {},
) {
  const saida = spawnSync(programa, argumentos, {
    encoding: "utf8",
    cwd: opcoes.cwd,
    env: { ...process.env, ...opcoes.env },
  });
  if (saida.status !== 0) throw new Error(`${programa} ${argumentos[0]}: ${saida.stderr}`);
  return saida.stdout;
}

const composicao = (...argumentos: string[]) =>
  rodar(
    "docker",
    [
      ...["compose", "--env-file", "/dev/null", "--project-name", projeto, "-f", COMPOSICAO],
      ...argumentos,
    ],
    {
      env: {
        ENSAIO_PROJETO: projeto,
        ENSAIO_SENHA_ADMIN: senhas.ensaio.admin,
        PRODUCAO_SENHA_ADMIN: senhas.producao.admin,
      },
    },
  );

async function consultar<T>(endereco: string, trabalho: (conexao: pg.Client) => Promise<T>) {
  const conexao = new pg.Client({ connectionString: endereco, connectionTimeoutMillis: 20_000 });
  await conexao.connect();
  try {
    return await trabalho(conexao);
  } finally {
    await conexao.end();
  }
}

/** O código de erro do banco ao tentar entrar, ou "entrou". */
const entrar = (endereco: string) =>
  consultar(endereco, async () => "entrou").catch((erro) => String(erro.code ?? erro.message));

/** Uma versão do repositório em um commit novo, na cópia do ensaio. */
function novaVersao(base: string, arquivo: string, sql: string): string {
  const git = (...argumentos: string[]) => rodar("git", ["-C", repositorio, ...argumentos]).trim();
  git("checkout", "--quiet", "--detach", base);
  writeFileSync(join(repositorio, "infra/banco/migracoes", arquivo), sql);
  git("add", "--all");
  git(
    ...["-c", "user.name=Ensaio", "-c", "user.email=ensaio@exemplo.invalid"],
    ...["commit", "--quiet", "--message", `Ensaia ${arquivo}`],
  );
  const commit = git("rev-parse", "HEAD");
  // Fica alcançável, para as cópias das publicações o terem.
  git("branch", "--force", `ensaio-${commit.slice(0, 12)}`, commit);
  return commit;
}

const endereco = (usuario: string, senha: string, porta: number) =>
  `postgresql://${usuario}:${senha}@127.0.0.1:${porta}/app`;

/** O comando de verdade, como alguém o digitaria. */
function comando(
  script: "publicar" | "voltar" | "consertar",
  alvo: Nome,
  extras: string[] = [],
  {
    variaveis = destinos[alvo].variaveis,
    aoDizer = (_texto: string, _parar: () => void) => {},
  } = {},
) {
  const argumentos = [
    join(RAIZ, `infra/publicacao/${script}.ts`),
    ...["--alvo", alvo, "--confirmar", alvo, "--hospedagem", "local"],
    ...ondeEnsaia(),
    ...extras,
  ];
  return executarPublicacao(`${script}-${alvo}`, argumentos, variaveis, aoDizer);
}

/** O que troca o repositório, as fichas e o estado de verdade pelos do ensaio. */
const ondeEnsaia = () => [
  ...["--repositorio", repositorio, "--ambientes", ambientes, "--estado", estado, "--sem-rede"],
];

function executarPublicacao(
  rotulo: string,
  argumentos: string[],
  variaveis: Record<string, string>,
  aoDizer: (texto: string, parar: () => void) => void,
) {
  return new Promise<{ codigo: number | null; saida: string }>((pronto) => {
    const filho = spawn(process.execPath, argumentos, {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        ...fila(),
        ...variaveis,
      },
      detached: true,
    });
    let saida = "";
    const parar = () => process.kill(-(filho.pid as number), "SIGKILL");
    const receber = (pedaco: Buffer) => {
      const texto = pedaco.toString();
      saida += texto;
      for (const linha of texto
        .split("\n")
        .filter((l) => /^[▶✔✖]|PROVADO|a aplicar|nenhuma|voltou|Recusado|Falhou|: /.test(l))) {
        console.log(`  ${linha}`);
      }
      aoDizer(texto, parar);
    };
    filho.stdout.on("data", receber);
    filho.stderr.on("data", receber);
    filho.on("close", (codigo) => {
      const numero = readdirSync(pastaDasSaidas).length;
      writeFileSync(join(pastaDasSaidas, `${numero}-${rotulo}.log`), saida);
      pronto({ codigo, saida });
    });
  });
}
const fila = (): Record<string, string> => ({
  PUBLICACAO_FILA: filaDoEnsaio(pasta, process.env.PUBLICACAO_FILA),
});

/** Só as linhas dos passos, para o registro. */
const passos = (saida: string) =>
  saida
    .split("\n")
    .filter((linha) =>
      /^(✔|✖| {2}(a aplicar|nenhuma|voltou)|ensaio: |producao: |Falhou|Recusado)/.test(linha),
    );
function guardar(titulo: string, saida: string) {
  anotar(`\n### ${titulo}\n\n\`\`\``);
  for (const linha of passos(saida)) anotar(linha);
  anotar("```\n");
}

/** A sessão de uma conta inventada, assinada com o segredo daquele ambiente. */
async function sessao(nome: Nome) {
  const { variaveis, porta, origem } = destinos[nome];
  const banco = criarBanco({
    connectionString: endereco("app_service", senhas[nome].servico, porta),
  });
  try {
    const identidade = criarIdentidade({
      conexoes: banco.conexoes,
      segredo: variaveis.SESSAO_SEGREDO as string,
      origem,
    });
    const email = "a@exemplo.invalid";
    const cookie = await identidade.entrar({ email, senha: SENHA_SINTETICA });
    const conta = await consultar(migrador(nome), (conexao) =>
      conexao.query('SELECT id FROM identity."user" WHERE email = $1', [email]),
    );
    return { cookie, "x-app-account": conta.rows[0].id as string };
  } finally {
    await banco.fechar();
  }
}

/** O que o aplicativo publicado responde agora: versão, banco e a lista de uma pessoa. */
async function noAr(nome: Nome, cabecalhos: Cabecalhos) {
  const { origem, variaveis } = destinos[nome];
  const dePe = (await (await fetch(`${origem}/api/saude`)).json()) as { versao: string };
  const banco = await fetch(`${origem}/api/saude/banco`, {
    headers: { authorization: `Bearer ${variaveis.SAUDE_SEGREDO}` },
  });
  const lista = await fetch(`${origem}/api/v1/consultas/listaDeTarefas`, { headers: cabecalhos });
  return { versao: dePe.versao, banco: banco.status, lista: lista.status };
}

async function medir(pedido: () => Promise<Response>) {
  const inicio = Date.now();
  const resposta = await pedido();
  return { status: resposta.status, ms: Date.now() - inicio };
}

const migrador = (nome: Nome) =>
  endereco("app_migrator", senhas[nome].migrador, destinos[nome].portaDireta);
const esquema = (nome: Nome) => consultar(migrador(nome), retratoDoEsquema);

type Proxies = Record<Nome, Awaited<ReturnType<typeof bancoDormindo>>>;

/** Os bancos que dormem vivem só durante a chamada, sempre nas mesmas portas. */
async function acordarProxies(): Promise<Proxies> {
  const proxies = {} as Proxies;
  for (const nome of NOMES) {
    const destino = destinos[nome];
    if (!destino) continue;
    proxies[nome] = await bancoDormindo({ porta: destino.portaDireta, escutar: destino.porta });
  }
  return proxies;
}

/** A ficha do ambiente, como a de `infra/ambientes`. */
function anotarAmbiente(
  nome: Nome,
  impressoesDosSegredos: Record<string, string> | null,
  projetoNaVercel: string | null = null,
) {
  const { origem, variaveis } = destinos[nome];
  writeFileSync(
    join(ambientes, `${nome}.json`),
    JSON.stringify({
      nome,
      origem,
      regiao: "local",
      projetoNaVercel,
      impressaoDoBanco: impressaoDoBanco(variaveis.BANCO_SERVICO_URL as string),
      impressoesDosSegredos,
      ...(nome === "producao" ? { depoisDe: "ensaio" } : {}),
    }),
  );
}

async function preparar(proxies: Proxies) {
  anotar("## Preparo");
  rmSync(pasta, { recursive: true, force: true });
  for (const nova of [pasta, ambientes, estado, pastaDasSaidas]) mkdirSync(nova, { mode: 0o700 });
  composicao("up", "--detach", "--wait");
  rodar("git", ["clone", "--quiet", "--local", RAIZ, repositorio]);

  for (const nome of NOMES) {
    const portaDireta = Number(composicao("port", nome, "5432").trim().split(":").at(-1));
    // Os dois ambientes ficam atrás de um banco que pode dormir.
    const proxy = await bancoDormindo({ porta: portaDireta });
    proxies[nome] = proxy;

    await consultar(
      endereco("postgres", senhas[nome].admin, portaDireta).replace(/app$/, "postgres"),
      async (c) => {
        // Como o provedor faz: um dono que migra. O papel do serviço, com a senha, é criado por
        // quem opera antes da primeira publicação.
        await c.query(
          `CREATE ROLE app_migrator LOGIN CREATEROLE BYPASSRLS PASSWORD '${senhas[nome].migrador}'`,
        );
        // Como no Neon: quem migra cria o papel do serviço. De outro dono, a migração que o ajusta é recusada.
        await c.query("SET ROLE app_migrator");
        await c.query(`CREATE ROLE app_service LOGIN NOINHERIT PASSWORD '${senhas[nome].servico}'`);
        await c.query("RESET ROLE");
        await c.query("CREATE DATABASE app OWNER app_migrator");
      },
    );

    const origem = `http://127.0.0.1:${await portaLivre()}`;
    destinos[nome] = {
      origem,
      porta: proxy.porta,
      portaDireta,
      variaveis: {
        BANCO_MIGRADOR_URL: endereco("app_migrator", senhas[nome].migrador, proxy.porta),
        BANCO_SERVICO_URL: endereco("app_service", senhas[nome].servico, proxy.porta),
        // Inventados. O fluxo de publicação os pede, e o ensaio segue o fluxo.
        RESPONSAVEL_PELOS_DADOS: "Quem responde no ensaio",
        CONTATO_PARA_DADOS: "contato@exemplo.invalid",
        CADASTRO_ABERTO: "nao",
        CADASTRO_SO_PARA: "0".repeat(64),
        CABECALHO_DE_REDE: "x-forwarded-for",
      },
    };
    anotarAmbiente(nome, null);
    // Os segredos saem do mesmo comando que se usa de verdade.
    const arquivo = join(pasta, `segredos-${nome}`);
    const saida = rodar(process.execPath, [
      join(RAIZ, "infra/publicacao/sortear.ts"),
      ...["--alvo", nome, "--saida", arquivo, "--ambientes", ambientes],
    ]);
    for (const linha of readFileSync(arquivo, "utf8").trim().split("\n")) {
      // O base64 das chaves das conexões termina em "=".
      const igual = linha.indexOf("=");
      const chave = linha.slice(0, igual);
      const valor = linha.slice(igual + 1);
      destinos[nome].variaveis[chave.slice(nome.length + 1)] = valor;
      m.segredos.push(valor);
      provar(!saida.includes(valor), `o comando não mostrou o ${chave}`);
    }
    anotarAmbiente(nome, JSON.parse(saida).impressoesDosSegredos);
  }
  anotar(`Dois contêineres (${NOMES.join(" e ")}), com senhas sorteadas e diferentes.`);
  const a = rodar("git", ["-C", repositorio, "rev-parse", "HEAD"]).trim();
  const b = novaVersao(
    a,
    "202701010000_cor_da_tarefa.sql",
    "ALTER TABLE tasks ADD COLUMN color text;\n",
  );
  // Passa na recusa e nos testes, que partem de banco vazio, e quebra onde há dado.
  const c = novaVersao(
    b,
    "202701020000_posicao_da_tarefa.sql",
    "ALTER TABLE tasks ADD COLUMN position integer;\nUPDATE tasks SET position = title::integer;\n",
  );
  const [va, vb, vc] = [a, b, c].map((commit) => commit.slice(0, 12));
  m.versoes = { a, b, c };
  anotar(`Versões: A ${va} (a atual), B ${vb} (coluna nova), C ${vc} (migração com defeito).`);
  anotar("\n## Publicação da versão A");
  const feito = await comando("publicar", "ensaio", ["--versao", a]);
  guardar("A no ensaio", feito.saida);
  provar(feito.codigo === 0, "a versão A foi publicada no ensaio");
  await dadosSinteticos("ensaio");
}

function dadosSinteticos(nome: Nome) {
  const banco: BancoLocal = {
    host: "127.0.0.1",
    porta: destinos[nome].porta,
    usuario: "app_service",
    senha: senhas[nome].servico,
    banco: "app",
  };
  return semear(banco);
}

/** Quando a migração de B foi aplicada na produção: uma linha, se uma vez só. */
const aplicada = () =>
  consultar(migrador("producao"), async (conexao) =>
    (
      await conexao.query(
        "SELECT applied_at FROM migrations.applied WHERE name LIKE '202701010000%'",
      )
    ).rows.map(({ applied_at }) => (applied_at as Date).toISOString()),
  );

async function naProducao(proxies: Proxies) {
  const { a } = m.versoes;
  let feito = await comando("publicar", "producao", ["--versao", a]);
  guardar("A na produção", feito.saida);
  provar(feito.codigo === 0, "a versão A foi publicada na produção");
  await dadosSinteticos("producao");
  m.cabecalhos = { ensaio: await sessao("ensaio"), producao: await sessao("producao") };
  anotar(`Endereço do ensaio: ${destinos.ensaio.origem} (só nesta máquina).`);

  anotar("\n## A credencial de um ambiente não abre o outro");
  for (const [quem, papel, senha] of [
    ["do serviço", "app_service", senhas.ensaio.servico],
    ["de quem migra", "app_migrator", senhas.ensaio.migrador],
    ["de administração", "postgres", senhas.ensaio.admin],
  ] as const) {
    const codigo = await entrar(endereco(papel, senha, destinos.producao.portaDireta));
    provar(codigo === "28P01", `a senha ${quem} do ensaio não entra na produção (erro ${codigo})`);
    const proprio = await entrar(
      endereco(papel, senha, destinos.ensaio.portaDireta).replace(/app$/, "postgres"),
    );
    provar(proprio === "entrou", `a mesma senha ${quem} entra no ensaio`);
  }
  m.esquemaInicial = await esquema("producao");

  anotar("\n## Os comandos de voltar e de consertar, com uma versão só no ar");
  const va = a.slice(0, 12);
  const semAnterior = await comando("voltar", "producao");
  guardar("Voltar sem versão anterior", semAnterior.saida);
  provar(
    semAnterior.codigo === 1 && semAnterior.saida.includes("Não há versão anterior"),
    "voltar é recusado, sem nada no ar antes desta",
  );
  const semAceitar = await comando("consertar", "producao");
  guardar("Consertar depois do retorno recusado", semAceitar.saida);
  provar(
    semAceitar.codigo === 1 && semAceitar.saida.includes(`--liberar-versao ${va}`),
    "quem mandou tirar a versão A tem de dizer que a quer: consertar sozinho não aprova",
  );
  const aceita = await comando("consertar", "producao", ["--liberar-versao", va]);
  guardar("Consertar confirmando a versão A pelo nome", aceita.saida);
  provar(
    aceita.codigo === 0 &&
      aceita.saida.includes("por confirmação explícita") &&
      aceita.saida.includes(`no ar: ${va}`) &&
      aceita.saida.includes("✔ saúde ("),
    "com o nome exato, a versão A volta a valer e a próxima publicação fica liberada",
  );
  feito = await comando("publicar", "producao", ["--versao", a], {
    variaveis: destinos.ensaio.variaveis,
  });
  guardar("Comando de produção com as variáveis do ensaio", feito.saida);
  provar(
    feito.codigo === 1 && feito.saida.includes("impressão não bate"),
    "o comando de produção recusa o endereço do ensaio",
  );
  const misturadas = {
    ...destinos.producao.variaveis,
    BANCO_MIGRADOR_URL: endereco("app_migrator", senhas.ensaio.migrador, destinos.producao.porta),
  };
  feito = await comando("publicar", "producao", ["--versao", a], { variaveis: misturadas });
  guardar("Endereço da produção com a senha do ensaio", feito.saida);
  provar(feito.codigo === 1, "com a senha do ensaio no endereço da produção, nada acontece");
  for (const [titulo, valor, motivo] of [
    [
      "o segredo de saúde do ensaio",
      destinos.ensaio.variaveis.SAUDE_SEGREDO as string,
      "é um segredo de ensaio",
    ],
    ["um segredo só de espaços", "   ", "nas pontas"],
  ] as const) {
    feito = await comando("publicar", "producao", ["--versao", a], {
      variaveis: { ...destinos.producao.variaveis, SAUDE_SEGREDO: valor },
    });
    guardar(`Produção com ${titulo}`, feito.saida);
    provar(
      feito.codigo === 1 && feito.saida.includes(motivo) && !feito.saida.includes("▶"),
      `a produção recusa ${titulo}, antes do primeiro passo`,
    );
  }

  anotar("\n## Banco dormindo");
  for (const [titulo, caminho, cabecalhos] of [
    [
      "saúde do banco",
      "/api/saude/banco",
      { authorization: `Bearer ${destinos.producao.variaveis.SAUDE_SEGREDO}` },
    ],
    ["lista de tarefas de uma pessoa", "/api/v1/consultas/listaDeTarefas", m.cabecalhos.producao],
  ] as const) {
    proxies.producao.adormecer();
    await new Promise((pronto) => setTimeout(pronto, 200));
    const { status, ms } = await medir(() =>
      fetch(`${destinos.producao.origem}${caminho}`, {
        headers: cabecalhos as Record<string, string>,
      }),
    );
    provar(
      status === 200 && ms >= 2200,
      `primeiro pedido (${titulo}) respondeu ${status} em ${ms} ms`,
    );
  }
  // Depois de responder a uma pessoa, o serviço ainda dispara a fila, que usa o banco.
  await new Promise((pronto) => setTimeout(pronto, 3_000));
  proxies.producao.adormecer();
  const dePe = await medir(() => fetch(`${destinos.producao.origem}/api/saude`));
  // Uma consulta disparada sem esperar resposta também acordaria: dá tempo de ela chegar.
  await new Promise((pronto) => setTimeout(pronto, 500));
  provar(
    dePe.status === 200 && proxies.producao.dorme(),
    `a saúde sem banco respondeu em ${dePe.ms} ms, e o banco continuou dormindo`,
  );
}

async function bNoEnsaio() {
  const { a, b } = m.versoes;
  const va = a.slice(0, 12);
  anotar("\n## Versão B no ensaio, com uma segunda publicação no meio");
  let segunda: Promise<{ codigo: number | null; saida: string }> | null = null;
  const feito = await comando("publicar", "ensaio", ["--versao", b], {
    aoDizer: (texto) => {
      if (!segunda && texto.includes("▶ verificar")) {
        segunda = comando("publicar", "ensaio", ["--versao", b]);
      }
    },
  });
  guardar("B no ensaio", feito.saida);
  const recusada = await (segunda as unknown as Promise<{ codigo: number | null; saida: string }>);
  guardar("A segunda publicação, pedida durante a primeira", recusada.saida);
  provar(
    recusada.codigo === 1 && recusada.saida.includes("outra publicação em curso"),
    "a segunda publicação ao mesmo tempo é recusada",
  );
  provar(
    feito.codigo === 0 && feito.saida.includes(`compatibilidade com ${va}`),
    "B passou no ensaio, com os testes de A rodando no esquema novo",
  );
}

async function queda() {
  const { a, b } = m.versoes;
  const va = a.slice(0, 12);
  const { cabecalhos } = m;
  anotar("\n## Queda entre migrar e publicar, na produção");
  let caiu = false;
  const feito = await comando("publicar", "producao", ["--versao", b], {
    aoDizer: (texto, parar) => {
      if (!caiu && texto.includes("▶ publicar")) {
        caiu = true;
        parar();
      }
    },
  });
  guardar("B na produção, morto ao começar a publicar", feito.saida);
  const resposta = await noAr("producao", cabecalhos.producao);
  const quando = await aplicada();
  provar(
    caiu &&
      quando.length === 1 &&
      resposta.versao === va &&
      resposta.banco === 200 &&
      resposta.lista === 200,
    `caiu com a migração aplicada, e a versão A segue respondendo (saúde ${resposta.banco}, lista ${resposta.lista})`,
  );
  m.aplicadaEm = quando;
}

async function repetir() {
  const { b } = m.versoes;
  const vb = b.slice(0, 12);
  const { cabecalhos } = m;
  const recusada = await comando("publicar", "producao", ["--versao", b]);
  guardar("O mesmo comando logo depois da queda", recusada.saida);
  provar(
    recusada.codigo === 1 && recusada.saida.includes("indeterminada"),
    "a queda deixou pendência, e publicar recusa sem mexer em nada",
  );
  const conserto = await comando("consertar", "producao");
  guardar("Consertar depois da queda", conserto.saida);
  provar(
    conserto.codigo === 0 && conserto.saida.includes("A próxima publicação está liberada"),
    "consertar prova o que está no ar e libera, sem esperar prazo nenhum",
  );
  const feito = await comando("publicar", "producao", ["--versao", b]);
  guardar("O mesmo comando de novo", feito.saida);
  provar(
    feito.codigo === 0 &&
      feito.saida.includes("nenhuma migração pendente") &&
      JSON.stringify(await aplicada()) === JSON.stringify(m.aplicadaEm),
    "repetir o comando termina a publicação sem aplicar a migração de novo",
  );
  provar(
    (await noAr("producao", cabecalhos.producao)).versao === vb,
    "a produção atende a versão B",
  );

  anotar("\n## O serviço sobe sem a credencial de quem migra");
  const hospedagem = hospedagemLocal({
    pasta: join(estado, "producao"),
    origem: destinos.producao.origem,
  });
  const processo = rodar("ps", ["eww", "-p", `${hospedagem.pid(vb)}`, "-o", "command="]);
  if (processo.includes("APP_VERSAO=")) {
    provar(
      !processo.includes("BANCO_MIGRADOR_URL") && !processo.includes(senhas.producao.migrador),
      "o ambiente do processo publicado não tem o endereço nem a senha de quem migra",
    );
  } else {
    anotar(
      "NÃO MEDIDO aqui: o Next troca o nome do processo e o sistema não mostra o ambiente dele. " +
        "Quem mede é `tests/hospedagem-local.test.ts`, no processo que a mesma hospedagem liga.",
    );
  }
}

async function defeito() {
  const { c } = m.versoes;
  anotar("\n## Migração com defeito");
  const antes = { ensaio: await esquema("ensaio"), producao: await esquema("producao") };
  let feito = await comando("publicar", "ensaio", ["--versao", c]);
  guardar("C no ensaio", feito.saida);
  provar(
    feito.codigo === 1 && feito.saida.includes("Falhou no passo migrar"),
    "C parou no passo de migrar do ensaio",
  );
  provar(!feito.saida.includes("Enviar proposta"), "a saída não cita o dado em que ela quebrou");
  provar(
    JSON.stringify(await esquema("ensaio")) === JSON.stringify(antes.ensaio),
    "o esquema do ensaio ficou igual: o arquivo com defeito não deixou metade",
  );
  feito = await comando("publicar", "producao", ["--versao", c]);
  guardar("C na produção", feito.saida);
  provar(feito.codigo === 1 && feito.saida.includes("passou em ensaio"), "a produção recusa C");
  const depois = await esquema("producao");
  provar(
    JSON.stringify(depois) === JSON.stringify(antes.producao),
    `o esquema da produção é o mesmo antes e depois (${depois.length} linhas comparadas)`,
  );
  provar(
    depois.length > m.esquemaInicial.length,
    "a comparação enxerga mudança: a de B aparece nela",
  );
}

async function retorno() {
  const va = m.versoes.a.slice(0, 12);
  const { cabecalhos } = m;
  anotar("\n## Retorno");
  const inicio = Date.now();
  const feito = await comando("voltar", "producao");
  const total = Date.now() - inicio;
  guardar("Retorno de B para A", feito.saida);
  const resposta = await noAr("producao", cabecalhos.producao);
  provar(
    feito.codigo === 0 &&
      resposta.versao === va &&
      resposta.banco === 200 &&
      resposta.lista === 200,
    `o código antigo responde com o banco no esquema novo; comando inteiro em ${total} ms`,
  );
  const escrita = await fetch(`${destinos.producao.origem}/api/v1/comandos`, {
    method: "POST",
    headers: {
      ...cabecalhos.producao,
      origin: destinos.producao.origem,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      contract: "sync/v1",
      command: "criarTarefa",
      operation_id: uuid(),
      entity_id: uuid(),
      observed_version: null,
      after: null,
      changes: { title: { next: "Depois do retorno" } },
      created_at: new Date().toISOString(),
    }),
  });
  provar(escrita.status === 200, `e grava: criar tarefa respondeu ${escrita.status}`);

  const vb = m.versoes.b.slice(0, 12);
  const deNovo = await comando("publicar", "producao", ["--versao", m.versoes.b]);
  guardar("Publicar de novo a versão que o retorno tirou", deNovo.saida);
  provar(
    deNovo.codigo === 1 && deNovo.saida.includes("foi tirada do ar por um voltar"),
    "a versão B, tirada pelo retorno, não entra de novo sem confirmação",
  );
  // Confirmada aqui para o workflow, adiante, publicá-la.
  const querida = await comando("consertar", "producao", ["--liberar-versao", vb]);
  guardar("Confirmar a versão B pelo nome", querida.saida);
  provar(
    querida.codigo === 0 && querida.saida.includes("por confirmação explícita"),
    "confirmada pelo nome, a versão B sai da lista",
  );

  anotar("\n## Segredos na saída");
  const registrosDosServidores = NOMES.flatMap((nome) =>
    rodar("find", [join(estado, nome), "-name", "*.log"])
      .split("\n")
      .filter(Boolean),
  );
  const saidas = readdirSync(pastaDasSaidas).map((nome) => join(pastaDasSaidas, nome));
  const tudo = [
    ...m.registro,
    ...[...saidas, ...registrosDosServidores].map((arquivo) => readFileSync(arquivo, "utf8")),
  ].join("\n");
  provar(
    !m.segredos.some((valor) => tudo.includes(valor)),
    `nenhum dos ${m.segredos.length} segredos aparece na saída dos comandos nem nos registros dos servidores`,
  );
}

interface Fluxo {
  jobs: Record<string, { steps: { run?: string; env?: Record<string, string> }[] }>;
}

/**
 * O passo de publicar de cada trabalho, como está no arquivo: o mesmo comando e o mesmo mapa de
 * segredos, com valores inventados no lugar dos do GitHub.
 */
async function workflow() {
  const { b } = m.versoes;
  const vb = b.slice(0, 12);
  anotar("\n## Os passos do workflow, contra a Vercel de mentira");
  const fluxo = parse(readFileSync(resolve(RAIZ, FLUXO), "utf8")) as Fluxo;
  const [token, desvio, organizacao] = [novoSegredo(), novoSegredo(), "team_exemplo"];
  const projeto = (nome: Nome) => `prj_exemplo_${nome}`;
  const segredos: Record<string, string> = {};

  for (const nome of NOMES) {
    // Endereço novo: o anterior é do roteador da hospedagem local, que continua ligado.
    destinos[nome].origem = `http://127.0.0.1:${await portaLivre()}`;
    const ficha = join(ambientes, `${nome}.json`);
    const { impressoesDosSegredos } = JSON.parse(readFileSync(ficha, "utf8"));
    anotarAmbiente(nome, impressoesDosSegredos, projeto(nome));
    const prefixo = nome.toUpperCase();
    for (const [chave, valor] of Object.entries({
      ...destinos[nome].variaveis,
      VERCEL_TOKEN: token,
      VERCEL_ORG_ID: organizacao,
      VERCEL_PROJECT_ID: projeto(nome),
      VERCEL_AUTOMATION_BYPASS_SECRET: desvio,
    })) {
      segredos[`${prefixo}_${chave}`] = valor;
    }
  }

  const vercel = await vercelFalso({
    pasta: join(pasta, "vercel"),
    projetos: NOMES.map((nome) => ({ id: projeto(nome), origem: destinos[nome].origem })),
    token,
    organizacao,
    desvio,
  });
  /** Roda o passo do trabalho que chama o programa, com os segredos que ele pede. */
  const doFluxo = async (trabalho: string, chama: string, extras: string[]) => {
    const passo = fluxo.jobs[trabalho]?.steps.find(({ run }) => run?.includes(chama));
    const [programa, script = "", ...argumentos] = passo?.run?.split(" ") ?? [];
    provar(programa === "node", `o trabalho ${trabalho} tem o passo que chama ${chama}`);
    const variaveis = Object.fromEntries(
      Object.entries(passo?.env ?? {}).map(([chave, expressao]) => {
        const segredo = /^\$\{\{ secrets\.(\w+) \}\}$/.exec(expressao)?.[1] ?? "";
        const valor = segredos[segredo];
        if (valor === undefined) throw new Error(`O ensaio não tem o segredo ${segredo}.`);
        return [chave, valor];
      }),
    );
    const feito = await executarPublicacao(
      `workflow-${trabalho}`,
      [join(RAIZ, script), ...argumentos, ...extras],
      {
        ...variaveis,
        PATH: `${vercel.bin}:${process.env.PATH}`,
        PUBLICACAO_API_DA_VERCEL: vercel.api,
      },
      () => {},
    );
    return { ...feito, run: passo?.run };
  };

  try {
    for (const nome of NOMES) {
      if (nome === "producao") {
        const extras = ["--ambientes", ambientes];
        const antes = await doFluxo("ensaio-sem-pendencia", "conferir-pendencia.ts", extras);
        anotar(
          `\n### Trabalho ensaio-sem-pendencia: ${antes.run}\n\n\`\`\`\n${antes.saida.trim()}\n\`\`\`\n`,
        );
        provar(
          antes.codigo === 0 && antes.saida.includes("ensaio: sem pendência"),
          "antes da produção, o passo confere no banco do ensaio que lá não há pendência",
        );
      }
      const feito = await doFluxo(nome, "publicar.ts", [...ondeEnsaia(), "--versao", b]);
      guardar(`Trabalho ${nome}: ${feito.run}`, feito.saida);
      provar(
        feito.codigo === 0 &&
          ["publicar", "conferir a candidata", "promover", "saúde"].every((etapa) =>
            feito.saida.includes(`✔ ${etapa} (`),
          ),
        `o passo do trabalho ${nome} instalou, conferiu, promoveu e conferiu de novo`,
      );
      const atende = (await (await fetch(`${destinos[nome].origem}/api/saude`)).json()) as {
        versao: string;
      };
      provar(atende.versao === vb, `o domínio de ${nome} atende a versão B`);
      provar(
        feito.saida.includes("✔ aprovar ("),
        `a versão B ficou aprovada no projeto de ${nome}`,
      );
      const gravadas = Object.keys(vercel.variaveis(projeto(nome)));
      provar(
        !gravadas.includes("BANCO_MIGRADOR_URL") && gravadas.includes("BANCO_SERVICO_URL"),
        `o projeto de ${nome} recebeu o banco do serviço, e não o de quem migra`,
      );
    }
    const escrito = vercel.chamadas.flatMap(({ argumentos }) => argumentos).join(" ");
    const saidas = readdirSync(pastaDasSaidas)
      .map((arquivo) => readFileSync(join(pastaDasSaidas, arquivo), "utf8"))
      .join("\n");
    provar(
      !m.segredos.some((valor) => escrito.includes(valor) || saidas.includes(valor)),
      `nenhum segredo foi por argumento ao programa (${vercel.chamadas.length} chamadas) nem apareceu na saída`,
    );
    anotar("A instalação do programa da hospedagem, que o workflow faz antes, não roda aqui.");
  } finally {
    await vercel.fechar();
  }
}

/** UUIDv7, o formato que o contrato pede. */
function uuid() {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = 0x70 | ((bytes[6] as number) & 0x0f);
  bytes[8] = 0x80 | ((bytes[8] as number) & 0x3f);
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

/** Só o que este ensaio ligou: os servidores anotados, os dois contêineres e a pasta dele. */
function desligarTudo() {
  for (const nome of NOMES) {
    const destino = destinos[nome];
    if (destino) {
      hospedagemLocal({ pasta: join(estado, nome), origem: destino.origem }).desligar();
    }
  }
  composicao("down", "--volumes");
  if (process.env.ENSAIO_GUARDAR !== "1") rmSync(pasta, { recursive: true, force: true });
}

const ETAPAS: Record<string, (proxies: Proxies) => Promise<void>> = {
  preparar,
  producao: naProducao,
  "b-no-ensaio": bNoEnsaio,
  queda,
  repetir,
  defeito,
  retorno,
  workflow,
};
const NOMES_DAS_ETAPAS = Object.keys(ETAPAS);
/** O que cada uma usa do que as outras deixaram. */
const PRECISA: Record<string, string[]> = {
  preparar: [],
  producao: ["preparar"],
  "b-no-ensaio": ["producao"],
  queda: ["b-no-ensaio"],
  repetir: ["queda"],
  defeito: ["repetir"],
  retorno: ["repetir"],
  workflow: ["producao"],
};

async function etapa(nome: string) {
  const falta = PRECISA[nome]?.filter((antes) => !m.feitas.includes(antes));
  if (!falta || falta.length || m.feitas.includes(nome)) {
    throw new Error(`Etapas, nesta ordem: ${NOMES_DAS_ETAPAS.join(", ")}. E fim, para desligar.`);
  }
  const inicio = Date.now();
  const proxies = nome === "preparar" ? ({} as Proxies) : await acordarProxies();
  try {
    await (ETAPAS[nome] as (proxies: Proxies) => Promise<void>)(proxies);
    m.feitas.push(nome);
  } finally {
    m.gastoMs += Date.now() - inicio;
    for (const proxy of Object.values(proxies)) await proxy.fechar();
    if (existsSync(pasta)) gravarMemoria();
  }
}

function concluir() {
  const inteiro = m.feitas.length === NOMES_DAS_ETAPAS.length;
  const quanto = inteiro ? "completo" : `em parte (${m.feitas.join(", ")})`;
  anotar(`\nEnsaio ${quanto}: ${Math.round(m.gastoMs / 1000)} s nas etapas.`);
  const verificadas = join(pasta, "verificadas");
  const versoes = existsSync(verificadas) ? readdirSync(verificadas).length : 0;
  anotar(`A verificação inteira rodou uma vez para cada uma de ${versoes} versões.`);
  if (values.registro) writeFileSync(values.registro, `${m.registro.join("\n")}\n`);
}

if (values.etapa === "fim") desligarTudo();
else if (values.etapa) {
  await etapa(values.etapa);
  if (values.etapa === NOMES_DAS_ETAPAS.at(-1)) {
    concluir();
    desligarTudo();
  }
} else {
  if (m.feitas.length) throw new Error("Há um ensaio pela metade: rode --etapa fim.");
  try {
    for (const nome of NOMES_DAS_ETAPAS) await etapa(nome);
    concluir();
  } finally {
    desligarTudo();
  }
}
