/**
 * "Conectar e trazer minhas tarefas" (ADR 0145): o clique que leva a chave é a escolha de todos
 * os espaços, e as tarefas atribuídas à pessoa chegam sem outra etapa. Só ClickUp simulado e
 * dados fictícios.
 */

import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import {
  criarClickupNoServidor,
  origemDeTarefasClickUp,
  trazerTarefasAoConectar,
} from "@app/clickup/servidor";
import {
  criarClickUpSimulado,
  type DadosSimuladosClickUp,
} from "@app/conectores/clickup/simulador";
import {
  conexoesParaIa,
  criarConexoes,
  type Provedor,
  provedorDoClickUp,
} from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Sessao } from "@app/servidor/identidade";
import type { Contexto } from "@app/servidor/modulo";
import { criarSegredos, lerChaves } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";
import { criarRotasDeConexao } from "../servidor/rotas-de-conexao.ts";

/** Cabe no formato da chave pessoal, e o miolo dela não pode aparecer em lugar nenhum. */
const MIOLO = "SINTETICA_FALSA";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let rotas: ReturnType<typeof criarRotasDeConexao>;
let semRede = false;
const registros: object[] = [];
const simulado = criarClickUpSimulado();
const transportar: typeof simulado.transportar = async (pedido) => {
  if (semRede) throw new TypeError("Sem rede.");
  return simulado.transportar(pedido);
};
const ids = { novo: () => ambiente.novoId() };
const autorizadas = async (contexto: Contexto) =>
  (await conexoesParaIa(contexto))
    .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
    .map((item) => item.id);
const portas = {
  servicoValido: async (contexto: Contexto, id: Id) => (await autorizadas(contexto)).includes(id),
  geracaoDoConteudo: (...args: Parameters<typeof conexoes.geracaoDoConteudo>) =>
    conexoes.geracaoDoConteudo(...args),
  publicarConteudo: (...args: Parameters<typeof conexoes.publicarConteudo>) =>
    conexoes.publicarConteudo(...args),
  comAcessoDoConector: (...args: Parameters<typeof conexoes.comAcessoDoConector>) =>
    conexoes.comAcessoDoConector(...args),
  informarRevogacao: (contexto: Contexto, id: Id, geracao: number) =>
    conexoes.informarOcorrencia(contexto, id, geracao, {
      tipo: "perdeu_autorizacao",
      motivo: "revogada",
    }),
};
const clickup = criarClickupNoServidor(autorizadas, { portas, ids, transportar });
const tarefas = criarTarefasNoServidor([origemDeTarefasClickUp(autorizadas)]);
const provedor: Provedor = {
  ...provedorDoClickUp(transportar),
  // Como a montagem liga.
  async aoAutorizar(contexto, alvo) {
    if (alvo.trazer) await trazerTarefasAoConectar(contexto, ids, alvo);
  },
};

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefas, clickup],
    conta: contaNoServidor,
  });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    aceitesExigidos: exigidos(),
    provedores: [provedor],
    segredos: criarSegredos(lerChaves(`1:${randomBytes(32).toString("base64")}`)),
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: (registro) => registros.push(registro),
  });
  rotas = criarRotasDeConexao({ ...ambiente.fontes, aceitesExigidos: exigidos(), conexoes });
});
afterAll(() => ambiente?.fechar());

/** Duas listas em dois espaços, uma delas dentro de uma pasta. */
function dados(atribuidas: number, deOutra = 5): DadosSimuladosClickUp {
  return {
    workspace: "sintetico",
    identidade: "minha",
    spaces: [
      { id: "a", name: "Espaço A" },
      { id: "b", name: "Espaço B" },
    ],
    folders: { b: [{ id: "pasta", name: "Pasta" }] },
    lists: {
      a: [{ id: "lista-a", name: "Lista A" }],
      pasta: [{ id: "lista-b", name: "Lista na pasta" }],
    },
    tasks: Array.from({ length: atribuidas + deOutra }, (_, i) => ({
      id: `tarefa-${i}`,
      name: `Tarefa ${i}`,
      space: { id: i % 2 ? "b" : "a" },
      list: { id: i % 2 ? "lista-b" : "lista-a" },
      status: { status: "Aberta", type: "open" },
      due_date: String(Date.parse("2026-03-16T15:00:00Z")),
      assignees: [{ id: i < atribuidas ? "minha" : "outra" }],
    })),
  };
}

let contas = 0;
function novaChave(conteudo: DadosSimuladosClickUp) {
  const chave = `pk_${++contas}_${MIOLO}`;
  simulado.registrar(chave, conteudo);
  return chave;
}

async function pessoa() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, textosAtuais());
  return p;
}

async function colar(
  p: Pessoa,
  chave: string,
  extras: { trazer?: true; reconectar?: Id } = {},
  onde: { rotas?: typeof rotas; cabecalhos?: Record<string, string> } = {},
) {
  const resposta = await (onde.rotas ?? rotas).chave(
    new Request(`${ORIGEM}/api/conexoes/clickup/chave`, {
      method: "POST",
      headers: {
        ...(onde.cabecalhos ?? {
          cookie: p.cookie,
          origin: ORIGEM,
          "x-app-account": p.titular,
        }),
        "content-type": "application/json",
      },
      body: JSON.stringify({ chave, permissoes: ["consultar_tarefas"], ...extras }),
    }),
    "clickup",
  );
  const texto = await resposta.text();
  const corpo = JSON.parse(texto) as { conexao?: Id; error?: { code: string } };
  return {
    status: resposta.status,
    codigo: corpo.error?.code,
    conexao: corpo.conexao as Id,
    texto,
  };
}

/** A fila se esvazia sozinha; a repetição só cobre o trabalho que agenda o seguinte. */
async function executarFila() {
  const executor = criarExecutor({ ...ambiente.fontes, modulos: [clickup] });
  for (let volta = 0; volta < 4; volta++) await executor.executar();
}

const linhas = <T>(tabela: string, { titular }: Pessoa) =>
  ambiente.comoAdmin<T>(`SELECT * FROM ${tabela} WHERE owner_id = $1`, [titular]);
const recebidas = async (p: Pessoa) =>
  (await linhas<{ task_id: string }>("clickup_task_access", p)).map((linha) => linha.task_id);
const catalogo = async (p: Pessoa) =>
  (
    await linhas<{ kind: string; external_id: string; selected: boolean }>("clickup_catalog", p)
  ).filter((linha) => linha.kind !== "workspace");
const marcadas = async (p: Pessoa) =>
  (await catalogo(p))
    .filter((linha) => linha.selected)
    .map((linha) => linha.external_id)
    .sort();

async function comando(p: Pessoa, nome: string, envio: Record<string, unknown>) {
  const resposta = await p.comando(nome, envio);
  expect(resposta.corpo.receipt.result).toBe("applied");
}
const buscar = (p: Pessoa, conexao: Id, trazer?: true) =>
  comando(p, "descobrirClickUp", {
    changes: {
      connection_id: { next: conexao },
      ...(trazer && { trazer: { next: true } }),
    },
  });

/** Todas as linhas de todas as tabelas do banco, como texto. */
async function bancoInteiro() {
  const tabelas = await ambiente.comoAdmin<{ esquema: string; tabela: string }>(
    `SELECT table_schema AS esquema, table_name AS tabela FROM information_schema.tables
     WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
  );
  const partes: string[] = [];
  for (const { esquema, tabela } of tabelas) {
    const achadas = await ambiente.comoAdmin<{ linha: string }>(
      `SELECT row_to_json(t)::text AS linha FROM "${esquema}"."${tabela}" t`,
    );
    partes.push(...achadas.map(({ linha }) => `${esquema}.${tabela} ${linha}`));
  }
  return partes.join("\n");
}

describe("conectar e trazer minhas tarefas", () => {
  it("traz só as atribuídas, de todos os espaços, sem outra etapa", async () => {
    const p = await pessoa();

    expect((await colar(p, novaChave(dados(6)), { trazer: true })).status).toBe(200);
    await executarFila();

    expect(await recebidas(p)).toHaveLength(6);
    expect((await p.consulta("listaDeTarefas")).corpo.data.tarefas).toHaveLength(6);
    expect(await marcadas(p)).toEqual(["a", "b", "lista-a", "lista-b"]);
    expect(await linhas("clickup_discoveries", p)).toEqual([]);
  });

  it("sem esse clique nada é buscado", async () => {
    const p = await pessoa();
    const chave = novaChave(dados(6));
    const antes = simulado.quantidadeDePedidos();

    await colar(p, chave);
    await executarFila();

    // Só a conferência de quem é o dono da chave.
    expect(simulado.quantidadeDePedidos() - antes).toBe(1);
    expect(await catalogo(p)).toEqual([]);
    expect(await recebidas(p)).toEqual([]);
  });

  it("com mais de uma página vem tudo, e atualizar não repete tarefa", async () => {
    const p = await pessoa();
    const { conexao } = await colar(p, novaChave(dados(230)), { trazer: true });
    await executarFila();

    expect(new Set(await recebidas(p)).size).toBe(230);
    expect(await recebidas(p)).toHaveLength(230);

    ambiente.relogio.avancar(60_000);
    await comando(p, "iniciarCargaClickUp", {
      changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
    });
    await executarFila();

    expect(await recebidas(p)).toHaveLength(230);
    expect(await linhas("clickup_task_links", p)).toHaveLength(230);
    expect((await p.consulta("catalogoClickUp", { conexao })).corpo.data).toMatchObject({
      tarefas: 230,
    });
  });

  it("zero tarefas atribuídas termina a busca sem falha e sem cópia", async () => {
    const p = await pessoa();
    const { conexao } = await colar(p, novaChave(dados(0)), { trazer: true });
    await executarFila();

    const lido = (await p.consulta("catalogoClickUp", { conexao })).corpo.data;
    expect(lido).toMatchObject({ descobrindo: false, falhou: false, cargas: [], tarefas: 0 });
    expect(await marcadas(p)).toEqual(["a", "b", "lista-a", "lista-b"]);
    expect(await recebidas(p)).toEqual([]);
  });

  it("chave errada não conecta nem agenda nada", async () => {
    const p = await pessoa();

    const fim = await colar(p, `pk_999_${MIOLO}_ERRADA`, { trazer: true });

    expect(fim).toMatchObject({ status: 422, codigo: "chave_recusada" });
    for (const tabela of ["connections", "clickup_discoveries", "jobs"])
      expect(await linhas(tabela, p)).toEqual([]);
  });

  it("sem internet não conecta nem agenda nada", async () => {
    const p = await pessoa();
    const chave = novaChave(dados(6));
    semRede = true;
    try {
      const fim = await colar(p, chave, { trazer: true });
      expect(fim).toMatchObject({ status: 503, codigo: "servico_indisponivel" });
    } finally {
      semRede = false;
    }
    for (const tabela of ["connections", "clickup_discoveries", "jobs"])
      expect(await linhas(tabela, p)).toEqual([]);
  });

  it("conta já conectada e sem escolha traz tudo com um pedido só", async () => {
    const p = await pessoa();
    const { conexao } = await colar(p, novaChave(dados(6)));

    await buscar(p, conexao, true);
    await executarFila();

    expect(await recebidas(p)).toHaveLength(6);
  });

  it("uma escolha já feita continua valendo: trazer não marca o resto", async () => {
    const p = await pessoa();
    const { conexao } = await colar(p, novaChave(dados(6)));
    await buscar(p, conexao);
    await executarFila();
    const lido = (await p.consulta("catalogoClickUp", { conexao })).corpo.data.itens as {
      id: Id;
      kind: string;
      name: string;
      version: number;
    }[];
    const lista = lido.find((item) => item.name === "Lista A");
    await comando(p, "escolherListaClickUp", {
      entity_id: lista?.id,
      observed_version: lista?.version,
      changes: { selected: { seen: false, next: true } },
    });

    await buscar(p, conexao, true);
    await executarFila();

    expect(await marcadas(p)).toEqual(["lista-a"]);
    expect(await recebidas(p)).toHaveLength(3);
  });

  it("a chave trocada no meio da busca não perde o pedido de trazer", async () => {
    const p = await pessoa();
    const conteudo = dados(6);
    await colar(p, novaChave(conteudo), { trazer: true });
    const outra = `${novaChave(conteudo)}_NOVA`;
    simulado.registrar(outra, conteudo);
    await colar(p, outra);

    await executarFila();

    expect(await recebidas(p)).toHaveLength(6);
  });

  it("a chave não aparece em fila, cópia local nem registro", async () => {
    const p = await pessoa();
    const fim = await colar(p, novaChave(dados(6)), { trazer: true });
    const comFilaCheia = await bancoInteiro();
    // A prova não é vazia: a busca está mesmo na fila.
    expect(comFilaCheia).toContain("descobrirClickUp");
    await executarFila();
    const depois = await bancoInteiro();
    expect(depois).toContain("Tarefa 0");

    for (const visto of [
      fim.texto,
      comFilaCheia,
      depois,
      JSON.stringify(registros),
      JSON.stringify(ambiente.diagnosticos),
    ]) {
      expect(visto).not.toContain(MIOLO);
      // Uma coluna binária sairia em hexadecimal.
      expect(visto).not.toContain(Buffer.from(MIOLO).toString("hex"));
    }
  });
});

describe("a chave que vem do aplicativo do Mac", () => {
  const doMac = (titular: Id, extras: Partial<Sessao> = {}): Sessao => ({
    titular,
    canal: "mac",
    cliente: "app-mac",
    capacidades: "todas",
    doAplicativo: true,
    aparelho: "aparelho-sintetico",
    sessao: "aplicativo-sintetico",
    ...extras,
  });
  const comSessao = (sessao: Sessao) =>
    criarRotasDeConexao({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: async (pedido) =>
          pedido.headers.get("authorization") === "Bearer acesso-sintetico" ? sessao : null,
      },
      aceitesExigidos: exigidos(),
      conexoes,
    });
  const cabecalhos = (p: Pessoa) => ({
    authorization: "Bearer acesso-sintetico",
    origin: ORIGEM,
    "x-app-account": p.titular as string,
  });

  it("o acesso do aparelho conecta, e a mudança fica marcada como do Mac", async () => {
    const p = await pessoa();

    const fim = await colar(
      p,
      novaChave(dados(6)),
      { trazer: true },
      { rotas: comSessao(doMac(p.titular)), cabecalhos: cabecalhos(p) },
    );
    expect(fim.status).toBe(200);
    // Antes da fila: depois da carga, quem marca a conexão é o trabalho.
    expect(await linhas("connections", p)).toMatchObject([{ changed_channel: "mac" }]);
    await executarFila();

    expect(await recebidas(p)).toHaveLength(6);
  });

  it.each([
    ["agente de fora", { canal: "agente", doAplicativo: false }],
    ["cliente delegado", { doAplicativo: false }],
    ["sem aparelho", { aparelho: undefined }],
    ["gravador", { canal: "timbro", cliente: "app-timbro" }],
  ] as const)("outro acesso não cola chave: %s", async (_nome, extras) => {
    const p = await pessoa();

    const fim = await colar(
      p,
      novaChave(dados(1)),
      {},
      {
        rotas: comSessao(doMac(p.titular, extras as Partial<Sessao>)),
        cabecalhos: cabecalhos(p),
      },
    );

    expect(fim).toMatchObject({ status: 401, codigo: "sem_sessao" });
    expect(await linhas("connections", p)).toEqual([]);
  });

  it("sem a origem fechada o pedido é recusado", async () => {
    const p = await pessoa();
    const { origin: _fora, ...semOrigem } = cabecalhos(p);

    const fim = await colar(
      p,
      novaChave(dados(1)),
      {},
      { rotas: comSessao(doMac(p.titular)), cabecalhos: semOrigem },
    );

    expect(fim.status).toBe(403);
    expect(await linhas("connections", p)).toEqual([]);
  });
});
