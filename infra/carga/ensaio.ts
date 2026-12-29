import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { setTimeout as esperar } from "node:timers/promises";
import pg from "pg";
import { textosAtuais } from "../../apps/web/legal/textos.ts";
import {
  type Amostra,
  conferirGravacaoNaLista,
  conferirMarcas,
  duranteAJanela,
  extratoSintetico,
  type LinhaDaLista,
  montarRelatorio,
  percentil,
  relatorioTexto,
} from "./medidas.ts";

type Papel = "painel" | "tarefas" | "notas" | "mac";
type Comando =
  "criarNota" | "criarHabito" | "criarTarefa" | "criarContaBancaria" | "importarExtrato";
type Valor = string | number | null | object;
type Operacao = {
  contract: "sync/v1";
  command: Comando;
  operation_id: string;
  entity_id: string;
  observed_version: null;
  after: null;
  changes: Record<string, { next: Valor }>;
  created_at: string;
};
type Pessoa = {
  papel: Papel;
  marca: string;
  confirmadas: Operacao[];
  cookie: string;
  conta: string;
  sequencia: number;
};
type Registro = LinhaDaLista & { version?: number; content?: string; description?: string };
type Dados = {
  conta?: string;
  id?: string;
  title?: string;
  name?: string;
  version?: number;
  content?: string;
  description?: string;
  tarefas?: Registro[];
  items?: Registro[];
  mais?: boolean;
  habitos?: Registro[];
  lotes?: { gravados: number }[];
};
type Resposta = {
  data?: Dados | null;
  receipt?: { result?: string; operation_id?: string; version?: number };
  status?: string;
  changes?: unknown[];
  cursor?: string;
  has_more?: boolean;
};
type Cota = { id: string; unidade: string; limite: number };

const args = process.argv.slice(2);
if (
  args.some((arg) => !["--prova", "--completa"].includes(arg)) ||
  new Set(args).size !== args.length ||
  args.length > 1
) {
  throw new Error("Use --prova, --completa ou nenhum argumento.");
}
const prova = args.includes("--prova");
const completa = args.includes("--completa");
const perfis: Papel[] = prova
  ? ["painel", "tarefas", "notas", "mac"]
  : [
      ...Array.from({ length: 10 }, (): Papel => "painel"),
      ...Array.from({ length: 8 }, (): Papel => "tarefas"),
      ...Array.from({ length: 5 }, (): Papel => "notas"),
      ...Array.from({ length: 2 }, (): Papel => "mac"),
    ];
const subida = prova ? 2_000 : completa ? 300_000 : 30_000;
const estavel = prova ? 3_000 : completa ? 900_000 : 60_000;
const origem = new URL(process.env.APP_ORIGEM ?? "");
if (
  origem.protocol !== "http:" ||
  !["localhost", "127.0.0.1", "[::1]"].includes(origem.hostname) ||
  !origem.port ||
  origem.origin !== origem.href.replace(/\/$/, "")
) {
  throw new Error("A origem deve ser HTTP local, com porta explícita e sem caminho.");
}
const bancoUrl = new URL(process.env.BANCO_SERVICO_URL ?? "");
if (
  !["postgres:", "postgresql:"].includes(bancoUrl.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(bancoUrl.hostname) ||
  bancoUrl.search ||
  bancoUrl.hash ||
  !/^\/roteiro_[a-f0-9]{12}$/.test(bancoUrl.pathname)
) {
  throw new Error("Use apenas a base local descartável criada por infra/banco/com-base.ts.");
}
const cliente = new pg.Client({
  host: bancoUrl.hostname === "[::1]" ? "::1" : bancoUrl.hostname,
  port: Number(bancoUrl.port || 5432),
  user: decodeURIComponent(bancoUrl.username),
  password: decodeURIComponent(bancoUrl.password),
  database: bancoUrl.pathname.slice(1),
  connectionTimeoutMillis: 5_000,
});
const pessoas: Pessoa[] = perfis.map((papel) => ({
  papel,
  marca: `mc29${randomUUID().replaceAll("-", "")}`,
  confirmadas: [],
  cookie: "",
  conta: "",
  sequencia: 0,
}));
const marcas = pessoas.map((pessoa) => pessoa.marca);
const duracoes: number[] = [];
/** Uma das contas importa um extrato grande enquanto as outras usam o produto. */
const LINHAS_DO_EXTRATO = 5_000;
const outros: Amostra[] = [];
let janelaDoExtrato: { inicio: number; fim: number } | null = null;
let erros = 0,
  pedidos = 0,
  bytes = 0;
let picoConexoes: number | null = null;
let tamanhoInicial: number | null = null;
let tamanhoFinal: number | null = null;
let servidor: ChildProcess | undefined;
let falha: string | null = null;
let monitor: ReturnType<typeof setInterval> | null = null;
let amostragem: Promise<void> = Promise.resolve();
const interrupcao = new AbortController();
const prazo = prova
  ? setTimeout(() => interrupcao.abort(new Error("A prova ultrapassou 50 segundos")), 50_000)
  : null;
let versao = "não informada";
const commitMedido = (): string =>
  execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim();
const tempoInicio = Date.now();
const novaOperacao = (command: Comando, changes: Record<string, Valor>): Operacao => ({
  contract: "sync/v1",
  command,
  operation_id: randomUUID(),
  entity_id: randomUUID(),
  observed_version: null,
  after: null,
  changes: Object.fromEntries(Object.entries(changes).map(([chave, next]) => [chave, { next }])),
  created_at: new Date().toISOString(),
});
const documento = (texto: string): string =>
  JSON.stringify({ version: 1, blocks: [{ type: "paragraph", content: [{ text: texto }] }] });

async function requisitar(
  pessoa: Pessoa,
  caminho: string,
  {
    corpo,
    semSessao = false,
    anuncia,
  }: { corpo?: unknown; semSessao?: boolean; anuncia?: string } = {},
) {
  const inicio = performance.now();
  try {
    const resposta = await fetch(new URL(caminho, origem), {
      method: corpo === undefined ? "GET" : "POST",
      redirect: "manual",
      signal: AbortSignal.any([interrupcao.signal, AbortSignal.timeout(20_000)]),
      headers: {
        origin: origem.origin,
        ...(corpo !== undefined && { "content-type": "application/json" }),
        ...(!semSessao && { cookie: pessoa.cookie, "x-app-account": pessoa.conta }),
        // O corpo grande só é aceito no pedido que diz o comando no cabeçalho.
        ...(anuncia && { "x-app-command": anuncia }),
      },
      ...(corpo !== undefined && { body: JSON.stringify(corpo) }),
    });
    const texto = await resposta.text();
    pedidos++;
    bytes += Buffer.byteLength(texto);
    conferirMarcas(texto, pessoa.marca, marcas);
    conferirMarcas([...resposta.headers], pessoa.marca, marcas);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status} em ${caminho.split("?")[0]}`);
    let dados: Resposta;
    try {
      dados = JSON.parse(texto) as Resposta;
    } catch {
      throw new Error("Resposta não é JSON");
    }
    const duracao = performance.now() - inicio;
    if (!anuncia) outros.push({ inicio, ms: duracao });
    return { dados, resposta, duracao };
  } catch (erro) {
    erros++;
    throw erro;
  }
}

async function paralelo<T>(
  itens: readonly T[],
  funcao: (item: T, indice: number) => Promise<void>,
): Promise<void> {
  let primeiraFalha: unknown;
  const resultados = await Promise.allSettled(
    itens.map(async (item, indice) => {
      try {
        return await funcao(item, indice);
      } catch (erro) {
        primeiraFalha ??= interrupcao.signal.reason ?? erro;
        interrupcao.abort(primeiraFalha);
        throw erro;
      }
    }),
  );
  if (resultados.some((resultado) => resultado.status === "rejected")) throw primeiraFalha;
}
async function cadastrar(pessoa: Pessoa): Promise<void> {
  const email = `${pessoa.marca}@exemplo.invalid`;
  const senha = `trilha-sintetica-${pessoa.marca}`;
  const cadastro = await requisitar(pessoa, "/api/conta", {
    semSessao: true,
    corpo: { nome: pessoa.marca, email, senha, fuso: "UTC", aceite: textosAtuais() },
  });
  const conta = cadastro.dados.data?.conta;
  if (!conta) throw new Error("Cadastro sem conta");
  pessoa.conta = conta;
  const entrada = await requisitar(pessoa, "/api/entrar", {
    semSessao: true,
    corpo: { email, senha },
  });
  if (entrada.dados.data?.conta !== pessoa.conta) throw new Error("Entrada devolveu outra conta");
  pessoa.cookie = entrada.resposta.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
  if (!pessoa.cookie) throw new Error("Entrada sem cookie");
}
async function comando(pessoa: Pessoa, operacao: Operacao, reenviar = false): Promise<void> {
  const enviar = () => requisitar(pessoa, "/api/v1/comandos", { corpo: operacao });
  if (reenviar) await esperar(100, undefined, { signal: interrupcao.signal });
  const primeira = await enviar();
  if (primeira.dados.receipt?.result !== "applied")
    throw new Error(`Comando ${operacao.command} não aplicado`);
  if (reenviar) {
    // A resposta chegou ao transporte, mas é descartada como se a rede tivesse caído.
    const repetida = await enviar();
    if (
      repetida.dados.receipt?.result !== "applied" ||
      repetida.dados.receipt?.operation_id !== operacao.operation_id ||
      repetida.dados.receipt?.version !== primeira.dados.receipt.version
    )
      throw new Error("Reenvio não conservou o recibo");
  }
  pessoa.confirmadas.push(operacao);
}
async function criar(
  pessoa: Pessoa,
  tipo: "nota" | "habito" | "tarefa",
  reenviar = false,
): Promise<void> {
  const texto = `${pessoa.marca} registro ${++pessoa.sequencia}`;
  const operacao =
    tipo === "nota"
      ? novaOperacao("criarNota", { title: texto, content: documento(texto), notebook_id: null })
      : tipo === "habito"
        ? novaOperacao("criarHabito", { name: texto, weekly_target: 3, icon: "target" })
        : novaOperacao("criarTarefa", {
            title: texto,
            description: texto,
            due_on: new Date().toISOString().slice(0, 10),
          });
  await comando(pessoa, operacao, reenviar);
}
async function consultar(pessoa: Pessoa, nome: string, parametros: Record<string, string> = {}) {
  const query = new URLSearchParams(parametros);
  return requisitar(pessoa, `/api/v1/consultas/${nome}${query.size ? `?${query}` : ""}`);
}
async function painel(pessoa: Pessoa): Promise<void> {
  const inicio = performance.now();
  try {
    const resposta = await fetch(new URL("/", origem), {
      redirect: "manual",
      signal: AbortSignal.any([interrupcao.signal, AbortSignal.timeout(20_000)]),
      headers: { cookie: pessoa.cookie, "x-app-account": pessoa.conta, origin: origem.origin },
    });
    conferirMarcas([...resposta.headers], pessoa.marca, marcas);
    if (!resposta.ok || !resposta.body)
      throw new Error(`HTTP ${resposta.status} ao abrir o Painel`);
    let html = "",
      primeiro = null;
    const decodificador = new TextDecoder();
    for await (const trecho of resposta.body) {
      bytes += trecho.byteLength;
      html += decodificador.decode(trecho, { stream: true });
      conferirMarcas(html, pessoa.marca, marcas);
      const titulo = html.indexOf("Tarefas de hoje");
      if (primeiro === null && titulo >= 0 && html.indexOf(pessoa.marca, titulo) >= 0)
        primeiro = performance.now() - inicio;
    }
    html += decodificador.decode();
    conferirMarcas(html, pessoa.marca, marcas);
    pedidos++;
    if (primeiro === null) throw new Error("Primeiro bloco útil não apareceu no HTML do Painel");
    duracoes.push(primeiro);
    outros.push({ inicio, ms: performance.now() - inicio });
  } catch (erro) {
    erros++;
    throw erro;
  }
}
async function copia(pessoa: Pessoa): Promise<void> {
  let cursor: string | null = null;
  for (let pagina = 0; pagina < 10_000; pagina++) {
    const { dados } = await requisitar(pessoa, "/api/v1/sync/recebimento", {
      corpo: { contract: "sync/v1", request_id: randomUUID(), cursor },
    });
    if (dados.status !== "ok" || !Array.isArray(dados.changes)) throw new Error("Cópia recusada");
    if (!dados.cursor) throw new Error("Cópia sem cursor");
    cursor = dados.cursor;
    if (!dados.has_more) return;
  }
  throw new Error("Cópia excedeu o limite de páginas");
}
async function ciclo(pessoa: Pessoa): Promise<void> {
  if (pessoa.papel === "painel") await painel(pessoa);
  if (pessoa.papel === "tarefas") {
    await consultar(pessoa, "listaDeTarefas");
    await criar(pessoa, "tarefa");
  }
  if (pessoa.papel === "notas") {
    await consultar(pessoa, "notas");
    await consultar(pessoa, "rotinaDeHabitos");
    await criar(pessoa, pessoa.sequencia % 2 ? "habito" : "nota");
  }
  if (pessoa.papel === "mac") {
    await copia(pessoa);
    await criar(pessoa, "tarefa", true);
  }
}
/** Cria a conta bancária, importa o extrato e confere o lote gravado. */
async function importarExtratoGrande(pessoa: Pessoa): Promise<{ inicio: number; fim: number }> {
  const contaBancaria = novaOperacao("criarContaBancaria", {
    name: `${pessoa.marca} banco`,
    kind: "corrente",
    initial_cents: 0,
  });
  await comando(pessoa, contaBancaria);
  pessoa.confirmadas.pop();
  const arquivo = extratoSintetico(pessoa.marca, LINHAS_DO_EXTRATO, new Date());
  const pedido = novaOperacao("importarExtrato", {
    account_id: contaBancaria.entity_id,
    format: "csv",
    content: Buffer.from(arquivo).toString("base64"),
    mapping: {
      colunas: { dia: 0, descricao: 1, valor: 2 },
      data: "dia_mes_ano",
      decimal: ",",
      sinalPositivo: "entrada",
      primeiraLinha: "cabecalho",
      separador: ";",
    },
    choices: [],
  });
  const inicio = performance.now();
  const { dados } = await requisitar(pessoa, "/api/v1/comandos", {
    corpo: pedido,
    anuncia: "importarExtrato",
  });
  const janela = { inicio, fim: performance.now() };
  if (dados.receipt?.result !== "applied") throw new Error("Extrato não aplicado");
  const lidos = await consultar(pessoa, "importacoesDeExtrato", { id: contaBancaria.entity_id });
  if (lidos.dados.data?.lotes?.[0]?.gravados !== LINHAS_DO_EXTRATO)
    throw new Error("O lote do extrato não gravou todas as linhas");
  return janela;
}
function textoDaOperacao(op: Operacao): string {
  const valor = op.changes.title?.next ?? op.changes.name?.next;
  if (typeof valor !== "string") throw new Error("Operação sem texto sintético");
  return valor;
}
async function verificar(pessoa: Pessoa): Promise<void> {
  for (const op of pessoa.confirmadas) {
    const nome =
      op.command === "criarNota"
        ? "nota"
        : op.command === "criarHabito"
          ? "detalheDoHabito"
          : "detalheDaTarefa";
    const { dados } = await consultar(pessoa, nome, { id: op.entity_id });
    const esperado = textoDaOperacao(op);
    if (
      dados.data?.id !== op.entity_id ||
      (dados.data?.title ?? dados.data?.name) !== esperado ||
      dados.data?.version !== 1 ||
      (op.command === "criarNota" && dados.data?.content !== op.changes.content?.next) ||
      (op.command === "criarTarefa" && dados.data?.description !== op.changes.description?.next)
    )
      throw new Error("Gravação confirmada ausente ou alterada");
  }
  const tarefas = (await consultar(pessoa, "listaDeTarefas")).dados.data?.tarefas;
  const notas = (await consultar(pessoa, "notas")).dados.data;
  const habitos = (await consultar(pessoa, "listaDeHabitos")).dados.data?.habitos;
  const listaNotas = notas?.items;
  if (
    !Array.isArray(tarefas) ||
    !Array.isArray(listaNotas) ||
    notas?.mais ||
    !Array.isArray(habitos)
  )
    throw new Error("Listas incompletas para conferir duplicação");
  for (const op of pessoa.confirmadas) {
    const lista =
      op.command === "criarTarefa" ? tarefas : op.command === "criarNota" ? listaNotas : habitos;
    const valor = textoDaOperacao(op);
    conferirGravacaoNaLista(lista, op.entity_id, valor);
  }
}
async function amostraBanco() {
  const { rows } = await cliente.query<{ bytes: number; conexoes: number }>(
    "SELECT pg_database_size(current_database())::float8 AS bytes, (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS conexoes",
  );
  const amostra = rows[0];
  if (!amostra) throw new Error("Banco sem amostra");
  picoConexoes = Math.max(picoConexoes ?? 0, amostra.conexoes);
  return amostra.bytes;
}
function ocupada(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port: Number(origem.port) });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
async function iniciar() {
  if ((await Promise.all([ocupada("127.0.0.1"), ocupada("::1")])).some(Boolean))
    throw new Error("Porta da aplicação já ocupada");
  if ((await readdir("apps/web")).some((nome) => nome === ".env" || nome.startsWith(".env.")))
    throw new Error("Retire arquivos de ambiente da pasta do serviço antes do ensaio");
  servidor = spawn(
    process.execPath,
    [
      "apps/web/node_modules/next/dist/bin/next",
      "start",
      "apps/web",
      "-H",
      origem.hostname === "[::1]" ? "::1" : origem.hostname,
      "-p",
      origem.port,
    ],
    {
      stdio: "ignore",
      env: {
        ...process.env,
        NODE_ENV: "production",
        EMAIL_REMETENTE: "",
        // O relatório diz que commit foi medido: o serviço só conta a versão que lhe dão.
        APP_VERSAO: process.env.APP_VERSAO || commitMedido(),
      },
    },
  );
  let saiu = false;
  servidor.once("exit", () => {
    saiu = true;
  });
  for (let i = 0; i < 100; i++) {
    if (saiu) throw new Error("Serviço compilado não iniciou");
    try {
      const r = await fetch(new URL("/api/saude", origem), {
        redirect: "manual",
        signal: AbortSignal.any([interrupcao.signal, AbortSignal.timeout(500)]),
      });
      const texto = await r.text();
      for (const marca of marcas)
        if (texto.includes(marca)) throw new Error("Marca inesperada na saúde");
      if (r.ok) {
        versao = (JSON.parse(texto) as { versao?: string }).versao ?? "não informada";
        return;
      }
    } catch (erro) {
      if (
        interrupcao.signal.aborted ||
        (erro instanceof Error && erro.message === "Marca inesperada na saúde")
      )
        throw erro;
    }
    await esperar(200);
  }
  throw new Error("Serviço não ficou pronto");
}
try {
  await cliente.connect();
  tamanhoInicial = await amostraBanco();
  await iniciar();
  monitor = setInterval(() => {
    amostragem = amostragem
      .then(async () => {
        await amostraBanco();
      })
      .catch((erro: unknown) => interrupcao.abort(erro));
  }, 1_000);
  await paralelo(pessoas, cadastrar);
  // Metade com volume novo, metade com volume extenso; tudo gravado pela API.
  await paralelo(pessoas, async (p, i) => {
    for (let n = 0; n < (prova ? 1 : i % 2 ? 20 : 1); n++) await criar(p, "tarefa");
  });
  const inicio = performance.now();
  const importadora = pessoas.find((p) => p.papel === "painel") as Pessoa;
  const extrato = esperar(subida + estavel / 3, undefined, { signal: interrupcao.signal }).then(
    () => importarExtratoGrande(importadora),
  );
  extrato.catch((erro: unknown) => interrupcao.abort(erro));
  await paralelo(pessoas, async (p, i) => {
    await esperar(Math.round((subida * i) / Math.max(1, pessoas.length - 1)), undefined, {
      signal: interrupcao.signal,
    });
    await ciclo(p);
    while (!interrupcao.signal.aborted && performance.now() - inicio < subida + estavel) {
      await esperar(prova ? 500 : 5_000, undefined, { signal: interrupcao.signal });
      if (performance.now() - inicio < subida + estavel) await ciclo(p);
    }
    if (interrupcao.signal.aborted) throw interrupcao.signal.reason;
  });
  // Atribuída aqui, e não dentro da função: ali o compilador não a vê e a dá por sempre nula.
  janelaDoExtrato = await extrato;
  // As 25 reaberturas partem da mesma barreira, depois da carga estável.
  await paralelo(pessoas, painel);
  await paralelo(pessoas, verificar);
  const p95 = percentil(duracoes, 0.95);
  if (!prova && p95 !== null && p95 > 2_000)
    throw new Error("O percentil 95 do HTML excedeu dois segundos");
  if (interrupcao.signal.aborted) throw interrupcao.signal.reason;
  tamanhoFinal = await amostraBanco();
} catch (erro) {
  interrupcao.abort();
  falha = erro instanceof Error ? erro.message : "Falha desconhecida";
  if (!erros) erros++;
  process.exitCode = 1;
} finally {
  if (prazo) clearTimeout(prazo);
  if (monitor) clearInterval(monitor);
  await amostragem;
  if (servidor && servidor.exitCode === null) {
    servidor.kill("SIGTERM");
    const processo = servidor;
    await Promise.race([
      new Promise<void>((resolve) => processo.once("exit", () => resolve())),
      esperar(2_000),
    ]);
    if (servidor.exitCode === null) servidor.kill("SIGKILL");
  }
  await cliente.end().catch(() => {});
  const cotas = JSON.parse(
    await readFile(new URL("../operacao/cotas.json", import.meta.url), "utf8"),
  ) as { cotas: Cota[] };
  const consumo = cotas.cotas.map((cota) => ({
    id: cota.id,
    unidade: cota.unidade,
    limite: cota.limite,
    medido: cota.id === "neon_armazenamento" && tamanhoFinal !== null ? tamanhoFinal / 1e9 : null,
    percentual:
      cota.id === "neon_armazenamento" && tamanhoFinal !== null
        ? (tamanhoFinal / 1e9 / cota.limite) * 100
        : null,
    natureza:
      cota.id === "neon_armazenamento" && tamanhoFinal !== null
        ? "tamanho local, não uso do fornecedor"
        : "não medido",
  }));
  const relatorio = {
    ...montarRelatorio({
      ambiente: {
        tipo: "postgres local descartável",
        node: process.version,
        modo: prova ? "prova" : completa ? "completa" : "curta",
        duracao_total_ms: Date.now() - tempoInicio,
      },
      versao,
      volume: {
        pessoas: pessoas.length,
        papeis: perfis,
        confirmadas: pessoas.reduce((n, p) => n + p.confirmadas.length, 0),
        pedidos,
        bytes_resposta: bytes,
        banco_inicial_bytes: tamanhoInicial,
        banco_final_bytes: tamanhoFinal,
      },
      duracoes,
      erros,
      conexoes: { pico_amostrado: picoConexoes },
      cotas: consumo,
    }),
    falha,
    extrato_grande: janelaDoExtrato && {
      linhas: LINHAS_DO_EXTRATO,
      confirmar_ms: Math.round(janelaDoExtrato.fim - janelaDoExtrato.inicio),
      outros_pedidos_ao_mesmo_tempo: duranteAJanela(
        outros,
        janelaDoExtrato.inicio,
        janelaDoExtrato.fim,
      ),
    },
    medida_primeiro_bloco:
      "tempo até o HTML conter o título Tarefas de hoje e uma tarefa sintética; não mede pintura no navegador",
  };
  await writeFile(
    new URL("./relatorio-carga.json", import.meta.url),
    `${JSON.stringify(relatorio, null, 2)}\n`,
  );
  await writeFile(new URL("./relatorio-carga.txt", import.meta.url), relatorioTexto(relatorio));
  process.stdout.write(relatorioTexto(relatorio));
}
