/**
 * MC30-02: vinte e cinco pessoas com o perfil completo, primeiro com os fornecedores no ar e
 * depois com o Google e o ClickUp simulados mudos. Fala por HTTP com o serviço compilado do
 * ambiente de uso, o único que leva os simuladores, numa base descartável de `com-base.ts`.
 * O volume da conta extensa entra por SQL; o resto, pelo mesmo caminho das telas.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as esperar } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { textosAtuais } from "../../apps/web/legal/textos.ts";
import { exigirPortasLivres } from "../../packages/testes/portas.ts";
import { conteiner } from "../banco/conteiner.ts";
import { conectar } from "../banco/local.ts";
import {
  conferirGravacaoNaLista,
  conferirMarcas,
  type LinhaDaLista,
  percentil,
} from "./medidas.ts";

type Papel = "painel" | "tarefas" | "notas" | "agenda" | "busca" | "financas" | "mac";
type Fase = "preparo" | "no_ar" | "fora";
type Tipo = "tarefa" | "nota" | "habito" | "evento" | "lancamento" | "contaPaga";
type Registro = LinhaDaLista & { descricao?: string };
type Dados = {
  conta?: string;
  id?: string;
  title?: string;
  name?: string;
  endereco?: string;
  pagaEm?: string | null;
  definition?: { title?: string };
  tarefas?: Registro[];
  lancamentos?: Registro[];
  grupos?: unknown[];
  tarefa?: object | null;
  falhas?: { motivo: string }[];
};
type Resposta = {
  data?: Dados | null;
  receipt?: { result?: string; operation_id?: string; version?: number };
  status?: string;
  changes?: unknown[];
  cursor?: string;
  has_more?: boolean;
};
type Pessoa = {
  papel: Papel;
  extensa: boolean;
  marca: string;
  cookie: string;
  conta: string;
  banco: string;
  cursor: string | null;
  ciclos: number;
  gravados: { tipo: Tipo; id: string; texto: string }[];
};

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--prova")) throw new Error("Use --prova ou nenhum argumento.");
const prova = args.includes("--prova");
const PAPEIS: [Papel, number][] = [
  ["painel", 7],
  ["tarefas", 4],
  ["notas", 3],
  ["agenda", 3],
  ["busca", 3],
  ["financas", 3],
  ["mac", 2],
];
const perfis = PAPEIS.flatMap(([papel, quantos]) =>
  Array.from({ length: prova ? 1 : quantos }, () => papel),
);
const DURACAO = prova
  ? { subida: 3_000, estavel: 12_000, fora: 45_000, pausa: 1_000, agendador: 3_000 }
  : { subida: 300_000, estavel: 900_000, fora: 300_000, pausa: 5_000, agendador: 15_000 };
// O volume extenso é o da validação da v06; o da prova curta só confere o roteiro.
const VOLUME = {
  extensa: { tarefas: prova ? 300 : 10_000, lancamentos: prova ? 500 : 20_000 },
  pequena: { tarefas: 20, lancamentos: 30 },
  compromissos: prova ? 3 : 40,
};
const META_MS = 2_000;
/** Os 8 s que o produto dá a cada chamada ao ClickUp, mais a meta para o resto do pedido. */
const PRAZO_DE_FORA_MS = 8_000 + META_MS;

const origem = new URL(process.env.APP_ORIGEM ?? "");
const bancoUrl = new URL(process.env.BANCO_SERVICO_URL ?? "");
if (origem.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origem.hostname))
  throw new Error("A origem deve ser HTTP local.");
if (
  !["localhost", "127.0.0.1"].includes(bancoUrl.hostname) ||
  !/^\/roteiro_[a-f0-9]{12}$/.test(bancoUrl.pathname)
)
  throw new Error("Use apenas a base local descartável criada por infra/banco/com-base.ts.");
if (readdirSync("apps/web").some((nome) => nome === ".env" || nome.startsWith(".env.")))
  throw new Error("Retire arquivos de ambiente da pasta do serviço antes do ensaio.");

const pasta = await mkdtemp(join(tmpdir(), "carga-completa-"));
const silencio = join(pasta, "mudo");
const agendadorSegredo = randomBytes(32).toString("hex");
const marcas: string[] = [];
const pessoas: Pessoa[] = perfis.map((papel, indice) => {
  const marca = `mc30${randomUUID().replaceAll("-", "")}`;
  marcas.push(marca);
  return {
    papel,
    extensa: indice % 2 === 0,
    marca,
    cookie: "",
    conta: "",
    banco: "",
    cursor: null,
    ciclos: 0,
    gravados: [],
  };
});

let fase: Fase = "preparo";
const tempos = new Map<string, number[]>();
const falhas = new Map<string, number>();
const motivos = new Set<string>();
const preparo: Record<string, number | string> = {};
const registroDoServico: string[] = [];
const errosDoServico = new Map<string, { vezes: number; registro: object }>();
let pedidos = 0;
let bytes = 0;
let picoConexoes = 0;

const hoje = () => new Date().toISOString().slice(0, 10);
const documento = (texto: string): string =>
  JSON.stringify({ version: 1, blocks: [{ type: "paragraph", content: [{ text: texto }] }] });
const deOutraConta = (erro: unknown) => erro instanceof Error && erro.message.startsWith("Marca");

async function requisitar(
  pessoa: Pessoa,
  caminho: string,
  {
    corpo,
    formulario,
    semSessao = false,
    redireciona = false,
    prazo = 20_000,
  }: {
    corpo?: unknown;
    formulario?: string;
    semSessao?: boolean;
    redireciona?: boolean;
    prazo?: number;
  } = {},
) {
  const inicio = performance.now();
  const envia = formulario ?? (corpo === undefined ? undefined : JSON.stringify(corpo));
  const resposta = await fetch(new URL(caminho, origem), {
    method: envia === undefined ? "GET" : "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(prazo),
    headers: {
      origin: origem.origin,
      ...(envia !== undefined && {
        "content-type": formulario ? "application/x-www-form-urlencoded" : "application/json",
      }),
      ...(!semSessao && { cookie: pessoa.cookie, "x-app-account": pessoa.conta }),
    },
    ...(envia !== undefined && { body: envia }),
  });
  const texto = await resposta.text();
  const ms = performance.now() - inicio;
  pedidos++;
  bytes += Buffer.byteLength(texto);
  conferirMarcas(texto, pessoa.marca, marcas);
  conferirMarcas([...resposta.headers], pessoa.marca, marcas);
  const redirecionou = redireciona && resposta.status >= 300 && resposta.status < 400;
  const rota = new URL(caminho, origem).pathname;
  if (!resposta.ok && !redirecionou)
    throw new Error(`HTTP ${resposta.status} em ${rota}: ${texto.slice(0, 120)}`);
  const dados = (texto.startsWith("{") ? JSON.parse(texto) : {}) as Resposta;
  return { dados, resposta, ms };
}

/** Uma medida por pedido da tela. A falha é contada e a carga segue; dado alheio para tudo. */
async function medir<T extends { ms: number }>(
  nome: string,
  acao: () => Promise<T>,
): Promise<T | null> {
  const chave = `${fase} · ${nome}`;
  try {
    const feito = await acao();
    const lista = tempos.get(chave) ?? [];
    lista.push(feito.ms);
    tempos.set(chave, lista);
    return feito;
  } catch (erro) {
    if (deOutraConta(erro)) throw erro;
    falhas.set(chave, (falhas.get(chave) ?? 0) + 1);
    motivos.add(`${chave}: ${erro instanceof Error ? erro.message : "falha"}`);
    return null;
  }
}

const consultar = (pessoa: Pessoa, nome: string, parametros: Record<string, string> = {}) => {
  const query = new URLSearchParams(parametros);
  return requisitar(pessoa, `/api/v1/consultas/${nome}${query.size ? `?${query}` : ""}`);
};
/** As consultas que levam a entrada no corpo: a busca e o que pergunta ao fornecedor. */
const perguntar = (pessoa: Pessoa, nome: string, corpo: object) =>
  requisitar(pessoa, `/api/v1/consultas/${nome}`, { corpo });

/** No ar a tarefa chega; calado o ClickUp, sobra dizer que ele está indisponível, no prazo. */
async function tarefaAoVivo(pessoa: Pessoa) {
  const calado = fase === "fora";
  const corpo = { identificador: "tarefa-sintetica" };
  const feito = await perguntar(pessoa, "tarefaNoClickUp", corpo);
  const { tarefa, falhas: recusas = [] } = feito.dados.data ?? {};
  const motivos = recusas.map(({ motivo }) => motivo);
  const certa = calado
    ? !tarefa && motivos.length > 0 && motivos.every((motivo) => motivo === "indisponivel")
    : Boolean(tarefa) && motivos.length === 0;
  if (!certa)
    throw new Error(`Resposta inesperada: tarefa=${Boolean(tarefa)} falhas=${motivos.join(",")}`);
  if (calado && feito.ms > PRAZO_DE_FORA_MS)
    throw new Error(`Passou do prazo: ${Math.round(feito.ms)} ms`);
  return feito;
}

function envelope(
  command: string,
  campos: Record<string, unknown>,
  { id = randomUUID() as string, versao = null as number | null, visto = {} } = {},
) {
  return {
    contract: "sync/v1",
    command,
    operation_id: randomUUID(),
    entity_id: id,
    observed_version: versao,
    after: null,
    changes: Object.fromEntries(
      Object.entries(campos).map(([nome, next]) => [
        nome,
        versao === null ? { next } : { seen: (visto as Record<string, unknown>)[nome], next },
      ]),
    ),
    created_at: new Date().toISOString(),
  };
}

async function comandar(pessoa: Pessoa, pedido: ReturnType<typeof envelope>) {
  const feito = await requisitar(pessoa, "/api/v1/comandos", { corpo: pedido });
  const resultado = feito.dados.receipt?.result;
  if (resultado !== "applied")
    throw new Error(`Comando ${pedido.command} não aplicado: ${resultado ?? "sem recibo"}`);
  return { ...feito, id: pedido.entity_id };
}

async function gravar(
  pessoa: Pessoa,
  nome: string,
  tipo: Tipo,
  texto: string,
  pedido: ReturnType<typeof envelope>,
) {
  const feito = await medir(nome, () => comandar(pessoa, pedido));
  if (feito) pessoa.gravados.push({ tipo, id: feito.id, texto });
  return feito;
}

const textoNovo = (pessoa: Pessoa, o_que: string) =>
  `${pessoa.marca} ${o_que} ${randomBytes(4).toString("hex")}`;

const novaTarefa = (texto: string) =>
  envelope("criarTarefa", { title: texto, description: texto, due_on: hoje() });
const novoCompromisso = (texto: string, semanal: boolean) =>
  envelope("criarEvento", {
    title: texto,
    location: "",
    description: "",
    category: "work",
    quando: {
      schedule: { date: hoje(), time_zone: "UTC", time: "09:00", duration_minutes: 30 },
      recurrence: semanal ? { frequency: "weekly", weekdays: [1, 3], until: null } : null,
    },
  });

async function paralelo<T>(
  itens: readonly T[],
  funcao: (item: T, indice: number) => Promise<void>,
) {
  const resultados = await Promise.allSettled(itens.map(funcao));
  const recusado = resultados.find((um) => um.status === "rejected");
  if (recusado) throw recusado.reason;
}

async function cadastrar(pessoa: Pessoa) {
  const email = `${pessoa.marca}@exemplo.invalid`;
  const senha = `trilha-sintetica-${pessoa.marca}`;
  const cadastro = await requisitar(pessoa, "/api/conta", {
    semSessao: true,
    corpo: { nome: pessoa.marca, email, senha, fuso: "UTC", aceite: textosAtuais() },
  });
  pessoa.conta = cadastro.dados.data?.conta ?? "";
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

/** O percurso da tela: pede o endereço, concede na página simulada e volta. */
async function conectarServico(pessoa: Pessoa, servico: "google" | "clickup") {
  const inicio = await requisitar(pessoa, `/api/conexoes/${servico}/autorizar`, { corpo: {} });
  const endereco = inicio.dados.data?.endereco;
  if (!endereco) throw new Error(`Autorização de ${servico} sem endereço`);
  const concedido = await requisitar(pessoa, endereco, {
    formulario: "conta=1&decisao=conceder",
    redireciona: true,
  });
  const volta = concedido.resposta.headers.get("location");
  if (!volta) throw new Error(`Consentimento de ${servico} sem volta`);
  const retorno = await requisitar(pessoa, volta, { redireciona: true });
  if (!retorno.resposta.headers.get("location")?.includes("resultado=conectado"))
    throw new Error(`Não conectou: ${servico}`);
}

async function copia(pessoa: Pessoa, prazo = 20_000) {
  const inicio = performance.now();
  let mudancas = 0;
  for (let pagina = 0; pagina < 10_000; pagina++) {
    const { dados } = await requisitar(pessoa, "/api/v1/sync/recebimento", {
      corpo: { contract: "sync/v1", request_id: randomUUID(), cursor: pessoa.cursor },
      prazo,
    });
    if (dados.status !== "ok" || !dados.changes || !dados.cursor) throw new Error("Cópia recusada");
    mudancas += dados.changes.length;
    pessoa.cursor = dados.cursor;
    if (!dados.has_more) return { ms: performance.now() - inicio, mudancas };
  }
  throw new Error("Cópia excedeu o limite de páginas");
}

async function painel(pessoa: Pessoa) {
  const inicio = performance.now();
  const resposta = await fetch(new URL("/", origem), {
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
    headers: { cookie: pessoa.cookie, "x-app-account": pessoa.conta, origin: origem.origin },
  });
  conferirMarcas([...resposta.headers], pessoa.marca, marcas);
  if (!resposta.ok || !resposta.body) throw new Error(`HTTP ${resposta.status} ao abrir o Painel`);
  let html = "";
  let primeiro: number | null = null;
  const decodificador = new TextDecoder();
  for await (const trecho of resposta.body) {
    bytes += trecho.byteLength;
    html += decodificador.decode(trecho, { stream: true });
    const titulo = primeiro === null ? html.indexOf("Tarefas de hoje") : -1;
    if (titulo >= 0 && html.indexOf(pessoa.marca, titulo) >= 0)
      primeiro = performance.now() - inicio;
  }
  html += decodificador.decode();
  conferirMarcas(html, pessoa.marca, marcas);
  pedidos++;
  if (primeiro === null) throw new Error("Primeiro bloco útil não apareceu no Painel");
  return { ms: primeiro };
}

const MENSAL = ["contasDoMes", "previsaoDoMes", "extratoDoMes", "gastosDoPeriodo"];

async function ciclo(pessoa: Pessoa): Promise<void> {
  const vez = pessoa.ciclos++;
  const par = vez % 2 === 0;
  if (pessoa.papel === "painel") await medir("painel: primeiro bloco", () => painel(pessoa));
  if (pessoa.papel === "tarefas") {
    await medir("tarefas: lista", () => consultar(pessoa, "listaDeTarefas"));
    const texto = textoNovo(pessoa, "tarefa");
    await gravar(pessoa, "tarefas: criar", "tarefa", texto, novaTarefa(texto));
  }
  if (pessoa.papel === "notas") {
    await medir("notas: lista", () => consultar(pessoa, "notas"));
    await medir("hábitos: rotina", () => consultar(pessoa, "rotinaDeHabitos"));
    const texto = textoNovo(pessoa, par ? "nota" : "habito");
    await (par
      ? gravar(
          pessoa,
          "notas: criar",
          "nota",
          texto,
          envelope("criarNota", { title: texto, content: documento(texto), notebook_id: null }),
        )
      : gravar(
          pessoa,
          "hábitos: criar",
          "habito",
          texto,
          envelope("criarHabito", { name: texto, weekly_target: 3, icon: "target" }),
        ));
  }
  if (pessoa.papel === "agenda") {
    await medir("agenda: semana", () => consultar(pessoa, "semanaDaAgenda"));
    await medir("agenda: no Painel", () => consultar(pessoa, "agendaDoPainel"));
    if (par) {
      const texto = textoNovo(pessoa, "compromisso");
      const pedido = novoCompromisso(texto, false);
      await gravar(pessoa, "agenda: criar compromisso", "evento", texto, pedido);
    }
  }
  if (pessoa.papel === "busca") {
    await medir("busca: no produto", async () => {
      const feito = await perguntar(pessoa, "buscar", { termo: par ? "relatorio" : "compra" });
      if (!feito.dados.data?.grupos?.length) throw new Error("A busca não achou o que existe");
      return feito;
    });
    // Sem espaços escolhidos, a busca por título responde sem chamar o ClickUp: entra na meta.
    await medir("busca: ClickUp por título, sem espaços", () =>
      perguntar(pessoa, "procurarNoClickUp", { termo: "exemplo" }),
    );
    await medir("externo: ClickUp por identificador", () => tarefaAoVivo(pessoa));
  }
  if (pessoa.papel === "financas") {
    await medir("finanças: ver o mês", async () => {
      const inicio = performance.now();
      await Promise.all(MENSAL.map((nome) => consultar(pessoa, nome)));
      return { ms: performance.now() - inicio };
    });
    const texto = textoNovo(pessoa, "gasto");
    if (par) {
      const lancamento = envelope("criarLancamento", {
        kind: "saida",
        amount_cents: 1_990,
        occurred_on: hoje(),
        description: texto,
        category: "alimentacao",
        account_id: pessoa.banco,
        destination_id: null,
      });
      await gravar(pessoa, "finanças: lançar", "lancamento", texto, lancamento);
    } else {
      const conta = envelope("criarContaAPagar", {
        name: texto,
        amount_cents: 4_200,
        due_on: hoje(),
        alert_time: null,
      });
      const criada = await medir("finanças: criar conta a pagar", () => comandar(pessoa, conta));
      if (criada) {
        const baixa = envelope(
          "pagarConta",
          { paid_on: hoje() },
          { id: criada.id, versao: 1, visto: { paid_on: null } },
        );
        await gravar(pessoa, "finanças: pagar conta", "contaPaga", texto, baixa);
      }
    }
  }
  if (pessoa.papel === "mac") {
    await medir("mac: receber o que mudou", () => copia(pessoa));
    const texto = textoNovo(pessoa, "tarefa");
    const pedido = novaTarefa(texto);
    const primeira = await gravar(pessoa, "mac: enviar", "tarefa", texto, pedido);
    // A resposta é descartada como se a rede tivesse caído, e o mesmo envelope volta.
    if (primeira)
      await medir("mac: reenviar", async () => {
        const repetida = await comandar(pessoa, pedido);
        if (repetida.dados.receipt?.version !== primeira.dados.receipt?.version)
          throw new Error("Reenvio não conservou o recibo");
        return repetida;
      });
  }
}

const admin = conteiner().usar();
const banco = await conectar(admin.banco, admin.banco.usuario, bancoUrl.pathname.slice(1));

/** A passagem do agendador, com o que estava marcado para depois trazido para agora. */
async function agendar() {
  await banco.query("UPDATE jobs SET run_at = now() WHERE status = 'pending'");
  const inicio = performance.now();
  const resposta = await fetch(new URL("/api/trabalhos", origem), {
    method: "POST",
    signal: AbortSignal.timeout(180_000),
    headers: { authorization: `Bearer ${agendadorSegredo}` },
  });
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status} em /api/trabalhos`);
  return { ms: performance.now() - inicio };
}

async function contar(sql: string): Promise<number> {
  const { rows } = await banco.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`);
  return rows[0]?.n ?? 0;
}

async function atenderAte(pronto: () => Promise<boolean>, o_que: string) {
  const limite = performance.now() + (prova ? 120_000 : 900_000);
  while (!(await pronto())) {
    if (performance.now() > limite) throw new Error(`Passou do prazo: ${o_que}`);
    await agendar();
    await esperar(500);
  }
}

async function semear(pessoa: Pessoa) {
  const volume = pessoa.extensa ? VOLUME.extensa : VOLUME.pequena;
  const conta = envelope("criarContaBancaria", {
    name: `${pessoa.marca} banco`,
    kind: "corrente",
    initial_cents: 0,
  });
  pessoa.banco = (await comandar(pessoa, conta)).id;
  await banco.query(
    `INSERT INTO tasks (owner_id, id, title, description, due_on, created_at, changed_at,
                        changed_channel, status, completed_at)
     SELECT $1, gen_random_uuid(), $2 || ' relatorio ' || n, 'Tarefa sintetica ' || n,
            CASE WHEN faixa < 90 THEN current_date - (1 + n % 720)
                 WHEN faixa < 92 THEN current_date - (1 + n % 30)
                 WHEN faixa < 96 THEN current_date + (n % 30)
            END,
            now(), now(), 'web',
            CASE WHEN faixa < 90 THEN 'done' ELSE 'open' END,
            CASE WHEN faixa < 90 THEN now() - make_interval(days => 1 + n % 720) END
       FROM (SELECT n, (n * 37) % 100 AS faixa FROM generate_series(1, $3::int) AS n) AS s`,
    [pessoa.conta, pessoa.marca, volume.tarefas],
  );
  await banco.query(
    `INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description,
                                 category, account_id, origin, created_at, changed_at,
                                 changed_channel)
     SELECT $1, gen_random_uuid(), CASE WHEN n % 10 = 0 THEN 'entrada' ELSE 'saida' END,
            100 + n % 90000, current_date - (n % 720), $2 || ' compra ' || n,
            CASE WHEN n % 10 = 0 THEN NULL ELSE 'alimentacao' END, $3, 'manual',
            now(), now(), 'web'
       FROM generate_series(1, $4::int) AS n`,
    [pessoa.conta, pessoa.marca, pessoa.banco, volume.lancamentos],
  );
  for (let n = 0; n < VOLUME.compromissos; n++)
    await comandar(pessoa, novoCompromisso(textoNovo(pessoa, "compromisso"), n % 4 === 0));
  // A de hoje entra pela tela: é ela que o primeiro bloco do Painel tem de mostrar.
  await comandar(pessoa, novaTarefa(textoNovo(pessoa, "tarefa")));
  await banco.query(
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES ($1, gen_random_uuid(), 'busca', 'indice', $1, now())`,
    [pessoa.conta],
  );
}

async function preparar() {
  let marco = performance.now();
  const passo = (nome: string) => {
    preparo[nome] = Math.round((performance.now() - marco) / 100) / 10;
    marco = performance.now();
  };
  await paralelo(pessoas, cadastrar);
  passo("cadastro_s");
  await paralelo(pessoas, async (pessoa) => {
    await conectarServico(pessoa, "google");
    await conectarServico(pessoa, "clickup");
  });
  await banco.query(
    `INSERT INTO connection_permissions (owner_id, connection_id, permission)
     SELECT owner_id, id, 'consultar_tarefas' FROM connections WHERE service = 'clickup'
     ON CONFLICT DO NOTHING`,
  );
  await atenderAte(
    async () =>
      (await contar("(SELECT DISTINCT owner_id FROM google_calendars) AS c")) === pessoas.length,
    "os calendários do Google",
  );
  const { rows } = await banco.query<{ owner_id: string; id: string; version: number }>(
    "SELECT DISTINCT ON (owner_id) owner_id, id, version FROM google_calendars ORDER BY owner_id, id",
  );
  await paralelo(pessoas, async (pessoa) => {
    const calendario = rows.find((linha) => linha.owner_id === pessoa.conta);
    if (!calendario) throw new Error("Conta sem calendário");
    await comandar(
      pessoa,
      envelope(
        "escolherCalendarioDoGoogle",
        { visible: true },
        { id: calendario.id, versao: calendario.version, visto: { visible: false } },
      ),
    );
  });
  passo("conexoes_s");
  // Uma de cada vez: o volume entra por uma conexão só.
  for (const pessoa of pessoas) await semear(pessoa);
  passo("volume_s");
  await atenderAte(
    async () =>
      (await contar("jobs WHERE kind = 'busca' AND status IN ('pending', 'running')")) === 0,
    "o índice da busca",
  );
  if (await contar("jobs WHERE kind = 'busca' AND status = 'failed'"))
    throw new Error("A montagem do índice da busca falhou");
  passo("indice_da_busca_s");
  for (const pessoa of pessoas.filter((um) => um.papel === "mac")) {
    const inicial = await copia(pessoa, 120_000);
    preparo[`copia_inicial_${pessoa.extensa ? "extensa" : "pequena"}`] =
      `${inicial.mudancas} mudanças em ${Math.round(inicial.ms)} ms`;
  }
}

async function verificar(pessoa: Pessoa) {
  const lista = (await consultar(pessoa, "listaDeTarefas")).dados.data?.tarefas ?? [];
  const lancamentos = (await consultar(pessoa, "extratoDoMes")).dados.data?.lancamentos ?? [];
  const CONSULTA = {
    tarefa: "detalheDaTarefa",
    nota: "nota",
    habito: "detalheDoHabito",
    evento: "detalheDoEvento",
    contaPaga: "detalheDaConta",
  } as const;
  for (const { tipo, id, texto } of pessoa.gravados) {
    if (tipo === "lancamento") {
      if (lancamentos.filter((um) => um.descricao === texto && um.id === id).length !== 1)
        throw new Error("Lançamento confirmado ausente ou duplicado");
      continue;
    }
    const { data } = (await consultar(pessoa, CONSULTA[tipo], { id })).dados;
    // O detalhe do compromisso não repete o identificador pedido; o título basta.
    const achada =
      tipo === "contaPaga"
        ? Boolean(data?.pagaEm)
        : (data?.definition?.title ?? data?.title ?? data?.name) === texto;
    if (!achada) throw new Error(`Gravação confirmada ausente: ${tipo}`);
    if (tipo === "tarefa") conferirGravacaoNaLista(lista, id, texto);
  }
}

async function iniciar(): Promise<ChildProcess> {
  // Um serviço que sobrou responderia no lugar deste, com a base da rodada anterior.
  await exigirPortasLivres(Number(origem.port));
  const preCarga = pathToFileURL(fileURLToPath(new URL("./provedor-mudo.ts", import.meta.url)));
  const servidor = spawn(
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
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        NODE_OPTIONS: `--import ${preCarga.href}`,
        USO_LOCAL: "1",
        USO_DIST: ".next-uso",
        USO_PASTA: join(pasta, "uso"),
        CONEXOES_CHAVES: `1:${randomBytes(32).toString("base64")}`,
        CRON_SECRET: agendadorSegredo,
        CARGA_MUDO: silencio,
        EMAIL_REMETENTE: "",
        APP_VERSAO: execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
          encoding: "utf8",
        }).trim(),
      },
    },
  );
  // Depois de pronto, só os erros do registro estruturado, que não leva conteúdo. Antes disso
  // não há conta nenhuma, e o motivo de não subir vem em texto comum.
  let pronto = false;
  for (const saida of [servidor.stdout, servidor.stderr])
    createInterface({ input: saida as NodeJS.ReadableStream }).on("line", (linha) => {
      if (pronto) return anotarErro(linha);
      if (linha.trim()) registroDoServico.push(linha);
      registroDoServico.splice(0, registroDoServico.length - 20);
    });
  for (let i = 0; i < 150; i++) {
    if (servidor.exitCode !== null) break;
    try {
      const saude = await fetch(new URL("/api/saude", origem), {
        signal: AbortSignal.timeout(1_000),
      });
      if (saude.ok) {
        pronto = true;
        registroDoServico.length = 0;
        return servidor;
      }
    } catch {}
    await esperar(200);
  }
  servidor.kill("SIGKILL");
  throw new Error("Serviço compilado não iniciou");
}

/** Um de cada espécie, com a contagem: a repetição não empurra o motivo para fora. */
function anotarErro(linha: string) {
  // Só a linha inteira do registro: um objeto de erro impresso em várias linhas não é uma.
  if (!linha.startsWith('{"') || !linha.endsWith("}")) return;
  let registro: Record<string, unknown>;
  try {
    registro = JSON.parse(linha);
  } catch {
    return;
  }
  const { evento, nome, codigo, falha } = registro;
  // O evento de conexão que deu certo leva o nome da operação no código.
  const certo = evento === "conexao" || codigo === "ok" || codigo === "cancelado";
  if (!evento || (!falha && certo)) return;
  const especie = JSON.stringify([evento, nome, codigo, falha]);
  const visto = errosDoServico.get(especie);
  if (visto) visto.vezes++;
  else errosDoServico.set(especie, { vezes: 1, registro });
}

async function encerrar(servico: ChildProcess | undefined) {
  if (!servico || servico.exitCode !== null) return;
  const saiu = new Promise((resolve) => servico.once("exit", resolve));
  servico.kill("SIGTERM");
  await Promise.race([saiu, esperar(3_000, undefined, { ref: false })]);
  if (servico.exitCode === null) servico.kill("SIGKILL");
}

function relatorio(falha: string | null, chamadasMudas: Record<string, number>) {
  const chaves = [...new Set([...tempos.keys(), ...falhas.keys()])].sort();
  const medidas = chaves.map((chave) => {
    const amostras = tempos.get(chave) ?? [];
    const arredondado = (p: number) => {
      const valor = percentil(amostras, p);
      return valor === null ? null : Math.round(valor);
    };
    return {
      medida: chave,
      n: amostras.length,
      p50_ms: arredondado(0.5),
      p95_ms: arredondado(0.95),
      maximo_ms: arredondado(1),
      falhas: falhas.get(chave) ?? 0,
    };
  });
  // O que depende do fornecedor responder fica de fora da meta, e aparece à parte.
  const acima = medidas.filter(
    (m) =>
      !m.medida.includes("externo:") &&
      !m.medida.includes("agendador") &&
      (m.p95_ms ?? 0) > META_MS,
  );
  const problemas = [
    ...(falha ? [`a carga parou: ${falha}`] : []),
    ...(falhas.size ? [`${[...falhas.values()].reduce((a, b) => a + b, 0)} pedidos falharam`] : []),
    ...(!prova ? acima.map((m) => `p95 acima de ${META_MS} ms: ${m.medida} (${m.p95_ms} ms)`) : []),
    ...["google", "clickup"]
      .filter((servico) => !chamadasMudas[servico])
      .map((servico) => `nenhuma chamada ao ${servico} ficou muda: a fase "fora" não vale`),
  ];
  const ambiente = {
    modo: prova ? "prova curta" : "completa",
    commit: execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim(),
    node: process.version,
    nucleos: cpus().length,
    memoria_gb: Math.round(totalmem() / 1e9),
  };
  const volume = {
    pessoas: pessoas.length,
    contas_extensas: pessoas.filter((um) => um.extensa).length,
    ...VOLUME,
    gravacoes_confirmadas: pessoas.reduce((n, um) => n + um.gravados.length, 0),
    pedidos,
    resposta_mb: Math.round(bytes / 1e6),
    pico_de_conexoes: picoConexoes,
  };
  const linhas = [
    `carga completa MC30-02: ${problemas.length ? "NÃO PASSOU" : "PASSOU"}`,
    `motivo: ${[...problemas, ...motivos].join(" | ") || "nenhum"}`,
    `ambiente: ${JSON.stringify(ambiente)}`,
    `volume: ${JSON.stringify(volume)}`,
    `preparo: ${JSON.stringify(preparo)}`,
    `chamadas sem resposta: ${JSON.stringify(chamadasMudas)}`,
    ...medidas.map(
      (m) =>
        `${m.medida} · n=${m.n} p50=${m.p50_ms} p95=${m.p95_ms} max=${m.maximo_ms} falhas=${m.falhas}`,
    ),
    ...problemas.map((problema) => `problema: ${problema}`),
    ...[...motivos].slice(0, 30).map((motivo) => `falha: ${motivo}`),
    ...(problemas.length
      ? [
          ...registroDoServico,
          ...[...errosDoServico.values()].map(
            ({ vezes, registro }) => `${vezes}x ${JSON.stringify(registro)}`,
          ),
        ]
          .slice(0, 20)
          .map((linha) => `serviço: ${linha}`)
      : []),
  ].map((linha) => linha.slice(0, 300));
  const aqui = (nome: string) => new URL(`./${nome}`, import.meta.url);
  writeFileSync(aqui("relatorio-completo.txt"), `${linhas.join("\n")}\n`);
  writeFileSync(
    aqui("relatorio-completo.json"),
    `${JSON.stringify({ ambiente, volume, preparo, chamadasMudas, medidas, problemas }, null, 2)}\n`,
  );
  process.stdout.write(`${linhas.join("\n")}\n`);
  return problemas.length === 0;
}

let servidor: ChildProcess | undefined;
let falha: string | null = null;
const relogios: ReturnType<typeof setInterval>[] = [];
const emCurso = new Set<Promise<unknown>>();
try {
  servidor = await iniciar();
  await preparar();
  let passando = false;
  relogios.push(
    setInterval(() => {
      if (passando) return;
      passando = true;
      const uma = medir("agendador: uma passagem", agendar).finally(() => {
        passando = false;
        emCurso.delete(uma);
      });
      emCurso.add(uma);
    }, DURACAO.agendador),
    setInterval(() => {
      const uma = contar("pg_stat_activity WHERE datname = current_database()")
        .then((n) => {
          picoConexoes = Math.max(picoConexoes, n);
        })
        // Uma amostra perdida não derruba a carga.
        .catch(() => {})
        .finally(() => emCurso.delete(uma));
      emCurso.add(uma);
    }, 1_000),
  );
  fase = "no_ar";
  const inicio = performance.now();
  const fim = DURACAO.subida + DURACAO.estavel + DURACAO.fora;
  const mudaEm = setTimeout(() => {
    writeFileSync(silencio, "");
    fase = "fora";
  }, DURACAO.subida + DURACAO.estavel);
  try {
    await paralelo(pessoas, async (pessoa, indice) => {
      await esperar(Math.round((DURACAO.subida * indice) / Math.max(1, pessoas.length - 1)));
      while (performance.now() - inicio < fim) {
        await ciclo(pessoa);
        await esperar(DURACAO.pausa);
      }
    });
    // As 25 reaberturas partem juntas, ainda com os fornecedores mudos.
    await paralelo(pessoas, async (pessoa) => {
      await medir("reabrir: 25 painéis juntos", () => painel(pessoa));
    });
  } finally {
    clearTimeout(mudaEm);
  }
  for (const relogio of relogios) clearInterval(relogio);
  await Promise.all(emCurso);
  rmSync(silencio, { force: true });
  fase = "preparo";
  await paralelo(pessoas, verificar);
} catch (erro) {
  falha = erro instanceof Error ? erro.message : "falha desconhecida";
} finally {
  for (const relogio of relogios) clearInterval(relogio);
  await encerrar(servidor);
  await banco.end().catch(() => {});
  admin.desligar?.();
  const anotadas = existsSync(`${silencio}.chamadas`)
    ? readFileSync(`${silencio}.chamadas`, "utf8").split("\n").filter(Boolean)
    : [];
  const chamadasMudas = Object.fromEntries(
    ["google", "clickup"].map((servico) => [
      servico,
      anotadas.filter((um) => um === servico).length,
    ]),
  );
  process.exitCode = relatorio(falha, chamadasMudas) ? 0 : 1;
  rmSync(pasta, { recursive: true, force: true });
  // O relatório já foi gravado: nada que sobre aberto segura o trabalho do GitHub.
  process.exit();
}
