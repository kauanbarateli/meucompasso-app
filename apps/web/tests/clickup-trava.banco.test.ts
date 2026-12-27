/** O trabalho da fila cruzando com um pedido da pessoa: desligar no meio, e ler o catálogo no meio. */
import { setTimeout as pausar } from "node:timers/promises";
import type { Id } from "@app/base/identificadores";
import { criarClickupNoServidor, origemDeTarefasClickUp } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto, Ler } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { provedoresSimulados } from "../servidor/provedores-simulados.ts";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
const simulado = criarClickUpSimulado();
const tokens = new Map<Id, string>();
let foraDoAr = false;
const ids = { novo: () => ambiente.novoId() };
const autorizadas = async (contexto: Contexto) =>
  (await conexoesParaIa(contexto))
    .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
    .map((item) => item.id);
const clickup = criarClickupNoServidor(autorizadas, {
  ids,
  transportar: async (pedido) =>
    foraDoAr ? new Response(null, { status: 500 }) : simulado.transportar(pedido),
  portas: {
    servicoValido: async (contexto: Contexto, id: Id) => (await autorizadas(contexto)).includes(id),
    geracaoDoConteudo: (contexto, alvo) => conexoes.geracaoDoConteudo(contexto, alvo),
    publicarConteudo: (...args) => conexoes.publicarConteudo(...args),
    async comAcessoDoConector(ler: Ler, alvo, usar) {
      const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
      const token = tokens.get(alvo.conexao);
      if (geracao === null || !token) return false;
      await usar(token, geracao);
      return true;
    },
    informarRevogacao: async () => false,
  },
});

beforeAll(async () => {
  const provedor = provedoresSimulados("http://localhost:3000").find(
    (um) => um.servico === "clickup",
  );
  if (!provedor) throw new Error("Sem o ClickUp simulado.");
  conexoes = criarConexoes({
    banco: { comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho) },
    conta: contaNoServidor,
    provedores: [provedor],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-de-teste",
    relogio: { agora: () => ambiente.relogio.agora() },
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
  const tarefas = criarTarefasNoServidor([
    origemDeTarefasClickUp(autorizadas, (conta, consulta) =>
      ambiente.banco.lerComoPessoa(conta.titular, (banco) => consulta({ ...conta, banco })),
    ),
  ]);
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefas, conexoes.modulo, clickup],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());

const executarFila = () => criarExecutor({ ...ambiente.fontes, modulos: [clickup] }).executar();

/** Uma pessoa com o ClickUp ligado e nada ainda descoberto. */
async function pessoaComClickUp() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const conexao = ambiente.novoId() as Id;
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  simulado.registrar(token, {
    workspace: "sintetico",
    identidade: "minha",
    spaces: [{ id: "espaco", name: "Espaço" }],
    folders: {},
    lists: { espaco: [{ id: "lista", name: "Lista" }] },
    tasks: [
      {
        id: "tarefa-sintetica",
        name: "Tarefa sintética",
        space: { id: "espaco" },
        list: { id: "lista" },
        status: { status: "Aberta", type: "open" },
        assignees: [{ id: "minha" }],
      },
    ],
  });
  await ambiente.banco.comoPessoa(p.titular, async (banco) => {
    const agora = ambiente.relogio.agora();
    await banco
      .insertInto("connections")
      .values({
        owner_id: p.titular,
        id: conexao,
        version: 1,
        generation: 1,
        service: "clickup",
        external_id: conexao,
        label: "Conta sintética",
        status: "active",
        connected_at: agora,
        changed_at: agora,
        changed_channel: "web",
      })
      .execute();
    await banco
      .insertInto("connection_permissions")
      .values({
        owner_id: p.titular,
        connection_id: conexao,
        permission: "consultar_tarefas",
        version: 1,
      })
      .execute();
  });
  return { p, conexao };
}

/** A mesma pessoa, com a lista escolhida e a carga na fila. */
async function cargaNaFila() {
  const { p, conexao } = await pessoaComClickUp();
  await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
  await executarFila();
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  const espaco = catalogo.corpo.data.itens.find((item: { kind: string }) => item.kind === "space");
  await p.comando("escolherListaClickUp", {
    entity_id: espaco.id,
    observed_version: espaco.version,
    changes: { selected: { seen: false, next: true } },
  });
  const carga = await p.comando("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  expect(carga.corpo.receipt.result).toBe("applied");
  return { p, conexao };
}

/** Para a desconexão antes de cancelar os trabalhos, já com o contador da pessoa. */
function segurarCancelamento(titular: string) {
  let chegar = () => {};
  let soltar = () => {};
  const chegou = new Promise<void>((pronto) => {
    chegar = pronto;
  });
  const solto = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  const original = pg.Client.prototype.query;
  const restaurar = () => {
    pg.Client.prototype.query = original;
  };
  pg.Client.prototype.query = function (this: pg.Client, ...argumentos: unknown[]) {
    const consulta = argumentos[0] as string | { text: string };
    const texto = typeof consulta === "string" ? consulta : consulta.text;
    const enviar = () => (original as (...a: unknown[]) => unknown).apply(this, argumentos);
    const daConta = JSON.stringify(argumentos[1] ?? []).includes(titular);
    if (!daConta || !texto.startsWith('update "jobs"') || !texto.includes('"connection_id"')) {
      return enviar();
    }
    restaurar();
    chegar();
    return solto.then(enviar);
  } as typeof original;
  return { chegou, soltar: () => soltar(), restaurar };
}

/** A leitura do catálogo, com a resposta dos itens segurada enquanto a fila faz o trabalho. */
async function consultarEnquantoAFilaRoda(p: Awaited<ReturnType<Ambiente["pessoa"]>>, conexao: Id) {
  let chegar = () => {};
  let soltar = () => {};
  const chegou = new Promise<void>((pronto) => {
    chegar = pronto;
  });
  const solto = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  const original = pg.Client.prototype.query;
  pg.Client.prototype.query = function (this: pg.Client, ...argumentos: unknown[]) {
    const consulta = argumentos[0] as string | { text: string };
    const texto = typeof consulta === "string" ? consulta : consulta.text;
    const resposta = (original as (...a: unknown[]) => unknown).apply(this, argumentos);
    if (!texto.includes('"loaded_at"') || !texto.includes('from "clickup_catalog"'))
      return resposta;
    pg.Client.prototype.query = original;
    return (resposta as Promise<unknown>).then(async (linhas) => {
      chegar();
      await solto;
      return linhas;
    });
  } as typeof original;
  try {
    const resposta = p.consulta("catalogoClickUp", { conexao });
    await chegou;
    await executarFila();
    soltar();
    return (await resposta).corpo.data;
  } finally {
    pg.Client.prototype.query = original;
    soltar();
  }
}

it("a descoberta que termina no meio da leitura não vira lista vazia e parada", async () => {
  const { p, conexao } = await pessoaComClickUp();
  await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
  const catalogo = await consultarEnquantoAFilaRoda(p, conexao);
  // Sem itens e sem busca em andamento, a janela não pergunta de novo.
  expect(catalogo.descobrindo || catalogo.itens.length > 0).toBe(true);
});

const catalogoDe = async (p: Awaited<ReturnType<Ambiente["pessoa"]>>, conexao: Id) =>
  (await p.consulta("catalogoClickUp", { conexao })).corpo.data;

it("a busca que a fila abandona depois das tentativas diz que falhou, e não que não há espaço", async () => {
  const { p, conexao } = await pessoaComClickUp();
  foraDoAr = true;
  try {
    await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
    // As esperas entre as oito tentativas, em minutos; a última volta é a que desiste.
    for (const minutos of [1, 5, 15, 30, 60, 180, 360, 0]) {
      await executarFila();
      ambiente.relogio.avancar(minutos * 60_000 + 1000);
    }
  } finally {
    foraDoAr = false;
  }
  expect(await catalogoDe(p, conexao)).toMatchObject({
    itens: [],
    descobrindo: false,
    falhou: true,
  });
});

it("buscar de novo depois de uma falha não deixa o aviso do trabalho antigo na janela", async () => {
  const { p, conexao } = await pessoaComClickUp();
  foraDoAr = true;
  try {
    await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
    await executarFila();
  } finally {
    foraDoAr = false;
  }
  expect(await catalogoDe(p, conexao)).toMatchObject({ descobrindo: true, semResposta: true });

  await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
  await executarFila();
  const catalogo = await catalogoDe(p, conexao);
  expect(catalogo).toMatchObject({ descobrindo: false, semResposta: false, falhou: false });
  expect(catalogo.itens.length).toBeGreaterThan(0);
});

it("a carga que termina no meio da leitura não deixa a tela parada no estado antigo", async () => {
  const { p, conexao } = await cargaNaFila();
  const catalogo = await consultarEnquantoAFilaRoda(p, conexao);
  const workspace = catalogo.itens.find((item: { kind: string }) => item.kind === "workspace");
  expect(catalogo.cargas.length > 0 || Boolean(workspace.loaded_at)).toBe(true);
});

it("desligar durante a gravação de uma página não dá impasse, e nenhuma tarefa sobra", async () => {
  const { p, conexao } = await cargaNaFila();
  const [linha] = await ambiente.comoAdmin<{ version: number }>(
    "SELECT version FROM connections WHERE owner_id = $1 AND id = $2",
    [p.titular, conexao],
  );
  const parada = segurarCancelamento(p.titular);
  let desligar: ReturnType<typeof p.comando> | undefined;
  let fila: Promise<void> | undefined;
  try {
    desligar = p.comando("desconectarServico", {
      entity_id: conexao,
      observed_version: linha?.version ?? 0,
      changes: { connected: { seen: true, next: false } },
    });
    await parada.chegou;
    fila = executarFila();
    await expect
      .poll(async () => {
        const [estado] = await ambiente.comoAdmin<{ paradas: number }>(
          `SELECT count(*)::int AS paradas FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        return estado?.paradas;
      })
      .toBeGreaterThan(0);
    // Passado o tempo de procurar impasse, quem cairia é a desconexão, que o teste vê.
    await pausar(1_500);
    parada.soltar();

    const resposta = await desligar;
    expect(resposta.corpo.receipt?.result).toBe("applied");
    await fila;
  } finally {
    parada.restaurar();
    parada.soltar();
    await Promise.allSettled([desligar, fila]);
  }
  const [sobra] = await ambiente.comoAdmin<{ tarefas: number }>(
    "SELECT count(*)::int AS tarefas FROM clickup_task_links WHERE owner_id = $1",
    [p.titular],
  );
  expect(sobra?.tarefas).toBe(0);
  const lista = await p.consulta("listaDeTarefas");
  expect(lista.corpo.data.tarefas).toEqual([]);
});
