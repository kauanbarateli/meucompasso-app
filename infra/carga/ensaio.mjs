import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { setTimeout as esperar } from "node:timers/promises";
import pg from "pg";
import {
  conferirGravacaoNaLista,
  conferirMarcas,
  montarRelatorio,
  percentil,
  relatorioTexto,
} from "./medidas.mjs";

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
const perfis = prova
  ? ["painel", "tarefas", "notas", "mac"]
  : [
      ...Array(10).fill("painel"),
      ...Array(8).fill("tarefas"),
      ...Array(5).fill("notas"),
      ...Array(2).fill("mac"),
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
const marcas = perfis.map(() => `mc29${randomUUID().replaceAll("-", "")}`);
const pessoas = perfis.map((papel, i) => ({
  papel,
  marca: marcas[i],
  confirmadas: [],
  cookie: "",
  conta: "",
  sequencia: 0,
}));
const duracoes = [];
let erros = 0,
  pedidos = 0,
  bytes = 0,
  picoConexoes = null,
  tamanhoInicial = null,
  tamanhoFinal = null;
let servidor,
  falha = null,
  monitor = null,
  amostragem = Promise.resolve();
const interrupcao = new AbortController();
const prazo = prova
  ? setTimeout(() => interrupcao.abort(new Error("A prova ultrapassou 50 segundos")), 50_000)
  : null;
let versao = "não informada";
const tempoInicio = Date.now();
const novaOperacao = (command, changes) => ({
  contract: "sync/v1",
  command,
  operation_id: randomUUID(),
  entity_id: randomUUID(),
  observed_version: null,
  after: null,
  changes: Object.fromEntries(Object.entries(changes).map(([chave, next]) => [chave, { next }])),
  created_at: new Date().toISOString(),
});
const documento = (texto) =>
  JSON.stringify({ version: 1, blocks: [{ type: "paragraph", content: [{ text: texto }] }] });

async function requisitar(pessoa, caminho, { corpo, semSessao = false } = {}) {
  const inicio = performance.now();
  let resposta;
  try {
    resposta = await fetch(new URL(caminho, origem), {
      method: corpo === undefined ? "GET" : "POST",
      redirect: "manual",
      signal: AbortSignal.any([interrupcao.signal, AbortSignal.timeout(20_000)]),
      headers: {
        origin: origem.origin,
        ...(corpo !== undefined && { "content-type": "application/json" }),
        ...(!semSessao && { cookie: pessoa.cookie, "x-app-account": pessoa.conta }),
      },
      ...(corpo !== undefined && { body: JSON.stringify(corpo) }),
    });
    const texto = await resposta.text();
    pedidos++;
    bytes += Buffer.byteLength(texto);
    conferirMarcas(texto, pessoa.marca, marcas);
    conferirMarcas([...resposta.headers], pessoa.marca, marcas);
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status} em ${caminho.split("?")[0]}`);
    let dados;
    try {
      dados = JSON.parse(texto);
    } catch {
      throw new Error("Resposta não é JSON");
    }
    return { dados, resposta, duracao: performance.now() - inicio };
  } catch (erro) {
    erros++;
    throw erro;
  }
}

async function paralelo(itens, funcao) {
  let primeiraFalha;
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
async function cadastrar(pessoa) {
  const email = `${pessoa.marca}@exemplo.invalid`;
  const senha = `trilha-sintetica-${pessoa.marca}`;
  const cadastro = await requisitar(pessoa, "/api/conta", {
    semSessao: true,
    corpo: { nome: pessoa.marca, email, senha, fuso: "UTC", aceite: { privacidade: 1, termos: 1 } },
  });
  pessoa.conta = cadastro.dados.data?.conta;
  if (!pessoa.conta) throw new Error("Cadastro sem conta");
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
async function comando(pessoa, operacao, reenviar = false) {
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
async function criar(pessoa, tipo, reenviar = false) {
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
async function consultar(pessoa, nome, parametros = {}) {
  const query = new URLSearchParams(parametros);
  return requisitar(pessoa, `/api/v1/consultas/${nome}${query.size ? `?${query}` : ""}`);
}
async function painel(pessoa) {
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
  } catch (erro) {
    erros++;
    throw erro;
  }
}
async function copia(pessoa) {
  let cursor = null;
  for (let pagina = 0; pagina < 10_000; pagina++) {
    const { dados } = await requisitar(pessoa, "/api/v1/sync/recebimento", {
      corpo: { contract: "sync/v1", request_id: randomUUID(), cursor },
    });
    if (dados.status !== "ok" || !Array.isArray(dados.changes)) throw new Error("Cópia recusada");
    cursor = dados.cursor;
    if (!dados.has_more) return;
  }
  throw new Error("Cópia excedeu o limite de páginas");
}
async function ciclo(pessoa) {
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
async function verificar(pessoa) {
  for (const op of pessoa.confirmadas) {
    const nome =
      op.command === "criarNota"
        ? "nota"
        : op.command === "criarHabito"
          ? "detalheDoHabito"
          : "detalheDaTarefa";
    const { dados } = await consultar(pessoa, nome, { id: op.entity_id });
    const esperado = op.changes.title?.next ?? op.changes.name.next;
    if (
      dados.data?.id !== op.entity_id ||
      (dados.data?.title ?? dados.data?.name) !== esperado ||
      dados.data?.version !== 1 ||
      (op.command === "criarNota" && dados.data?.content !== op.changes.content.next) ||
      (op.command === "criarTarefa" && dados.data?.description !== op.changes.description.next)
    )
      throw new Error("Gravação confirmada ausente ou alterada");
  }
  const tarefas = (await consultar(pessoa, "listaDeTarefas")).dados.data?.tarefas;
  const notas = (await consultar(pessoa, "notas")).dados.data;
  const habitos = (await consultar(pessoa, "listaDeHabitos")).dados.data?.habitos;
  if (
    !Array.isArray(tarefas) ||
    !Array.isArray(notas?.items) ||
    notas.mais ||
    !Array.isArray(habitos)
  )
    throw new Error("Listas incompletas para conferir duplicação");
  for (const op of pessoa.confirmadas) {
    const lista =
      op.command === "criarTarefa" ? tarefas : op.command === "criarNota" ? notas.items : habitos;
    const valor = op.changes.title?.next ?? op.changes.name.next;
    conferirGravacaoNaLista(lista, op.entity_id, valor);
  }
}
async function amostraBanco() {
  const { rows } = await cliente.query(
    "SELECT pg_database_size(current_database())::float8 AS bytes, (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS conexoes",
  );
  picoConexoes = Math.max(picoConexoes ?? 0, rows[0].conexoes);
  return rows[0].bytes;
}
function ocupada(host) {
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
    { stdio: "ignore", env: { ...process.env, NODE_ENV: "production", EMAIL_REMETENTE: "" } },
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
        versao = JSON.parse(texto).versao ?? "não informada";
        return;
      }
    } catch (erro) {
      if (interrupcao.signal.aborted || erro.message === "Marca inesperada na saúde") throw erro;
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
    amostragem = amostragem.then(() => amostraBanco()).catch((erro) => interrupcao.abort(erro));
  }, 1_000);
  await paralelo(pessoas, cadastrar);
  // Metade com volume novo, metade com volume extenso; tudo gravado pela API.
  await paralelo(pessoas, async (p, i) => {
    for (let n = 0; n < (prova ? 1 : i % 2 ? 20 : 1); n++) await criar(p, "tarefa");
  });
  const inicio = performance.now();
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
  // As 25 reaberturas partem da mesma barreira, depois da carga estável.
  await paralelo(pessoas, painel);
  await paralelo(pessoas, verificar);
  if (!prova && percentil(duracoes, 0.95) > 2_000)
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
    await Promise.race([new Promise((resolve) => servidor.once("exit", resolve)), esperar(2_000)]);
    if (servidor.exitCode === null) servidor.kill("SIGKILL");
  }
  await cliente.end().catch(() => {});
  const cotas = JSON.parse(
    await readFile(new URL("../operacao/cotas.json", import.meta.url), "utf8"),
  );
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
  const relatorio = montarRelatorio({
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
  });
  relatorio.falha = falha;
  relatorio.medida_primeiro_bloco =
    "tempo até o HTML conter o título Tarefas de hoje e uma tarefa sintética; não mede pintura no navegador";
  await writeFile(
    new URL("./relatorio-carga.json", import.meta.url),
    `${JSON.stringify(relatorio, null, 2)}\n`,
  );
  await writeFile(new URL("./relatorio-carga.txt", import.meta.url), relatorioTexto(relatorio));
  process.stdout.write(relatorioTexto(relatorio));
}
