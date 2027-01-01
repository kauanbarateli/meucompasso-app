/**
 * Sonda da primeira leitura do MC13-03 (para copiar em apps/web/tests/). Escrita sem ser executada.
 * [defeito]: deve cair em junta/mc13-03 e passar com o conserto. [guarda]: já deve passar.
 */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import {
  apagarCopiaDaConexao,
  apagarParticipantesDasTarefas,
  consultaDoHistorico,
  criarClickupNoServidor,
  origemDeTarefasClickUp,
} from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import type { Contexto, Ler, ModuloDeclarado } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarRegistroDeOrigens, criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";

const PRAZO = String(Date.parse("2026-03-20T18:30:00Z"));
const FORMATADA = "Conferir **cada linha**\n\n- orçamento\n- gasto";
const TAREFA = "tarefa-sintetica";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloDeclarado;
let modulos: ModuloDeclarado[];
const simulado = criarClickUpSimulado();
let falhaDaIdentidade: "mudo" | "500" | "429" | null = null;
const transporteDaOperacao = (pedido: Request) => {
  if (falhaDaIdentidade && new URL(pedido.url).pathname.endsWith("/user")) {
    if (falhaDaIdentidade !== "mudo")
      return Promise.resolve(new Response(null, { status: Number(falhaDaIdentidade) }));
    return new Promise<Response>((_resolver, rejeitar) => {
      if (pedido.signal.aborted) rejeitar(pedido.signal.reason);
      else
        pedido.signal.addEventListener("abort", () => rejeitar(pedido.signal.reason), {
          once: true,
        });
    });
  }
  return simulado.transportar(pedido);
};
const tokens = new Map<Id, string>();
const autorizadas = async (contexto: Contexto) =>
  (await conexoesParaIa(contexto))
    .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
    .map((item) => item.id);
const portas = {
  servicoValido: async (contexto: Contexto, id: Id) => (await autorizadas(contexto)).includes(id),
  geracaoDoConteudo: (contexto: Contexto, alvo: { conexao: Id; permissao: string }) =>
    conexoes.geracaoDoConteudo(contexto, alvo),
  publicarConteudo: (...args: Parameters<typeof conexoes.publicarConteudo>) =>
    conexoes.publicarConteudo(...args),
  async comAcessoDoConector(
    ler: Ler,
    alvo: { conexao: Id; permissao: string },
    usar: (token: string, geracao: number) => Promise<void>,
  ) {
    const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
    const token = tokens.get(alvo.conexao);
    if (geracao === null || !token) return false;
    await usar(token, geracao);
    return true;
  },
  informarRevogacao: async () => false,
};
const ids = { novo: () => ambiente.novoId() };

beforeAll(async () => {
  const ligacao = ligarAlteracaoDoClickUp({
    banco: {
      comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho),
      lerComoPessoa: (titular, trabalho) => ambiente.banco.lerComoPessoa(titular, trabalho),
    },
    conexoes: portas,
    portasDaCarga: portas,
    transportar: transporteDaOperacao,
    chave: "chave-de-teste",
    ids,
    agora: () => ambiente.relogio.agora(),
    relogio: async () => ambiente.relogio.agora(),
    area: () => clickup,
  });
  clickup = criarClickupNoServidor(autorizadas, {
    portas,
    ids,
    transportar: simulado.transportar,
    alteracao: { operacoes: ligacao.operacoes, contaQueAltera: ligacao.contaQueAltera },
  });
  const origem = origemDeTarefasClickUp(autorizadas, ligacao.operacoes);

  const projetos = criarProjetosNoServidor({
    modulos: () => modulos,
    apagarParticipantesExternos: apagarParticipantesDasTarefas,
    historicoDeDelegacoes: consultaDoHistorico({ portas, transportar: simulado.transportar }),
    tarefasExternas: async (contexto) =>
      (await origem.listar(contexto, AbortSignal.timeout(2000))).map(({ tarefa }) => ({
        id: tarefa.id,
        version: tarefa.version,
        title: tarefa.title,
        status: tarefa.status,
        due_on: tarefa.due_on,
        due_time: null,
        externa: true,
      })),
  });
  modulos = [clickup, ligacao.operacoes.modulo, projetos];

  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, criarTarefasNoServidor([origem]), ...modulos],
    conta: contaNoServidor,
  });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
afterAll(() => ambiente?.fechar());

const executarFila = () => criarExecutor({ ...ambiente.fontes, modulos }).executar();

async function permitir(p: Pessoa, conexao: Id, permissao: string) {
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    banco
      .insertInto("connection_permissions")
      .values({ owner_id: p.titular, connection_id: conexao, permission: permissao, version: 1 })
      .execute(),
  );
}

/** Uma pessoa com a conta conectada e uma tarefa carregada. */
async function cena(
  opcoes: Pick<Parameters<typeof simulado.registrar>[1], "camposObrigatorios"> = {},
) {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const conexao = ambiente.novoId();
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  simulado.registrar(token, {
    workspace: "sintetico",

    identidade: "1",
    membrosDoEspaco: [
      { id: 1, username: "Pessoa Um" },
      { id: 2, username: "Pessoa Dois" },
      { id: 3, username: "Pessoa Três" },
    ],
    ...opcoes,

    spaces: [{ id: "espaco", name: "Aurora" }],
    folders: {},
    lists: { espaco: [{ id: "lista", name: "Campanha" }] },
    tasks: [
      {
        id: TAREFA,
        name: "Revisar os custos da campanha",
        description: "Conferir cada linha",
        markdown_description: FORMATADA,
        space: { id: "espaco" },
        list: { id: "lista" },
        status: { status: "in progress", type: "custom" },
        due_date: PRAZO,
        date_updated: "100",
        url: "https://app.clickup.com/t/tarefa-sintetica",
        assignees: [{ id: 1, username: "Pessoa Um" }],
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
  });
  await permitir(p, conexao, "consultar_tarefas");
  await permitir(p, conexao, "alterar_tarefas");

  await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
  await executarFila();
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  const espaco = catalogo.corpo.data.itens.find((item: { kind: string }) => item.kind === "space");
  await p.comando("escolherListaClickUp", {
    entity_id: espaco.id,
    observed_version: espaco.version,
    changes: { selected: { seen: false, next: true } },
  });
  await p.comando("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  await executarFila();
  const tarefa = (await listar(p))[0].id as string;

  const ver = async () =>
    (await p.consulta("alteracaoClickUp", { tarefa })).corpo.data as {
      version: number;
      situacao: string;
      prazo: string;
      descricao: string;
      lida: boolean;
      podeAlterar: boolean;
      situacoes: { nome: string }[];
      operacao: { id: string; situacao: string } | null;
    };
  async function conferir() {
    const { version } = await ver();
    const resposta = await p.comando("conferirTarefaClickUp", {
      entity_id: tarefa,
      observed_version: version,
      changes: { check: { seen: null, next: { requested: true } } },
    });
    expect(resposta.corpo.receipt.result).toBe("applied");
    await executarFila();
  }
  async function propor(mudanca: Record<string, unknown>) {
    const id = ambiente.novoId();
    const resposta = await p.comando("proporAlteracaoClickUp", {
      entity_id: id,
      changes: {
        task_id: { next: tarefa },
        ...Object.fromEntries(Object.entries(mudanca).map(([c, next]) => [c, { next }])),
      },
    });
    return { id, recibo: resposta.corpo.receipt };
  }
  return { p, conexao, token, tarefa, ver, conferir, propor };
}
const listar = async (p: Pessoa) => (await p.consulta("listaDeTarefas")).corpo.data.tarefas;
const detalhe = async (p: Pessoa, id: string) =>
  (await p.consulta("detalheDaOperacao", { id })).corpo.data;

async function confirmar(p: Pessoa, id: string) {
  const { version, seal } = await detalhe(p, id);
  const resposta = await p.comando("confirmarOperacao", {
    entity_id: id,
    observed_version: version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: seal, next: seal },
      expired: { seen: false, next: false },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
}

async function criarProjeto(p: Pessoa) {
  const id = ambiente.novoId();
  const resposta = await p.comando("criarProjeto", {
    entity_id: id,
    changes: { name: { next: "Aurora" } },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

async function ligar(p: Pessoa, tarefa: string, projeto: string) {
  const resposta = await p.comando("vincularTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { project: { seen: null, next: projeto } },
  });
  return resposta.corpo.receipt?.result;
}

const nomesGuardados = async (p: Pessoa) =>
  JSON.stringify(
    await ambiente.comoAdmin("SELECT recipients FROM project_delegations WHERE owner_id = $1", [
      p.titular,
    ]),
  );

it("[defeito] quem entrou na tarefa depois da proposta não é retirado por ela", async () => {
  const { p, token, conferir, propor } = await cena();
  await conferir();
  const antes = simulado.escritas.length;
  const { id, recibo } = await propor({ responsaveis: ["2"] });
  expect(recibo.result).toBe("applied");
  // Outra pessoa entra na origem entre a leitura e o envio.
  simulado.mudar(token, TAREFA, { assignees: { add: [3], rem: [] } });
  await confirmar(p, id);
  await executarFila();
  const volta = await detalhe(p, id);
  expect(volta.status).toBe("proposed");
  // A pessoa confirma o que a janela passou a mostrar.
  if (volta.seal) await confirmar(p, id);
  await executarFila();
  const retirados = simulado.escritas
    .slice(antes)
    .flatMap(({ corpo }) => (corpo.assignees as { rem?: number[] } | undefined)?.rem ?? []);
  expect(retirados).not.toContain(3);
});

it("[defeito] quem entrou depois que a pessoa olhou não é retirado pela proposta dela", async () => {
  const { p, token, conferir, propor } = await cena();
  await conferir();
  // A janela da pessoa mostra só ela. Alguém entra na origem, e outra aba relê a tarefa.
  simulado.mudar(token, TAREFA, { assignees: { add: [3], rem: [] } });
  await conferir();
  const { id, recibo } = await propor({
    responsaveis: ["1", "2"],
    responsaveis_vistos: ["1"],
  });
  expect(recibo.result).toBe("applied");
  expect((await detalhe(p, id)).content.changes).toMatchObject([
    { field: "responsaveis", before: '["1","3"]', after: '{"add":["2"],"rem":[]}' },
  ]);
});

it("[defeito] uma cópia ilegível do ClickUp não derruba os projetos nem a tarefa própria", async () => {
  const { p, tarefa } = await cena();
  const projeto = await criarProjeto(p);
  const propria = ambiente.novoId();
  await p.comando("criarTarefa", {
    entity_id: propria,
    changes: {
      title: { next: "Tarefa própria sintética" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  await ambiente.comoAdmin(
    `UPDATE clickup_task_access SET content = jsonb_set(content, '{prazo}', '"fora"')
      WHERE owner_id = $1 AND task_id = $2`,
    [p.titular, tarefa],
  );
  expect((await p.consulta("listaDeTarefas")).status).toBe(200);
  expect((await p.consulta("projetos")).status).toBe(200);
  expect((await p.consulta("detalheDoProjeto", { id: projeto })).status).toBe(200);
  expect(await ligar(p, propria, projeto)).toBe("applied");
});

it("[defeito] a cópia da pessoa não leva a lista inteira de membros do espaço", async () => {
  const { p, conferir } = await cena();
  await conferir();
  const { dadosDaConta } = clickup;
  if (!dadosDaConta || !("exportar" in dadosDaConta) || !dadosDaConta.exportar)
    throw new Error("ClickUp sem exportação.");
  const exportado = await ambiente.banco.comoPessoa(p.titular, (banco) =>
    dadosDaConta.exportar({
      banco,
      titular: p.titular,
      fuso: fuso("UTC"),
      agora: ambiente.relogio.agora(),
    }),
  );
  expect(JSON.stringify(exportado)).not.toContain("Pessoa Três");
});

it("[defeito] desconectar tira os nomes de uma delegação que não foi confirmada", async () => {
  const { p, conexao, tarefa, conferir, propor } = await cena();
  expect(await ligar(p, tarefa, await criarProjeto(p))).toBe("applied");
  await conferir();
  await propor({ responsaveis: ["2"] });
  expect(await nomesGuardados(p)).toContain("Pessoa Dois");
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    apagarCopiaDaConexao({ banco, titular: p.titular }, conexao),
  );
  expect(await nomesGuardados(p)).not.toContain("Pessoa Dois");
});

it("[guarda] duas propostas da mesma tarefa: a segunda não delega por cima da primeira", async () => {
  const { p, token, conferir, propor } = await cena();
  await conferir();
  const antes = simulado.escritas.length;
  const primeira = await propor({ responsaveis: ["2"] });
  const segunda = await propor({ responsaveis: ["3"] });
  await confirmar(p, primeira.id);
  await confirmar(p, segunda.id);
  await executarFila();
  await executarFila();
  expect(simulado.escritas).toHaveLength(antes + 1);
  expect(simulado.ler(token, TAREFA)?.assignees).toHaveLength(1);
});

it("[volta] propõe acrescentar só a própria pessoa e exige confirmação", async () => {
  const { p, conexao, token, tarefa, conferir, propor } = await cena();
  const projeto = await criarProjeto(p);
  expect(await ligar(p, tarefa, projeto)).toBe("applied");
  await conferir();
  const saida = await propor({ responsaveis: ["2"] });
  await confirmar(p, saida.id);
  await executarFila();
  const pedidosAntes = simulado.quantidadeDePedidos();
  simulado.limitarProxima(token, 60);
  const limitada = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/historicoDeDelegacoesDoProjeto`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ id: projeto }),
    }),
  );
  expect((await limitada.json()).data.itens[0].naoConferido).toBe(true);
  expect(simulado.quantidadeDePedidos() - pedidosAntes).toBe(1);
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/historicoDeDelegacoesDoProjeto`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ id: projeto }),
    }),
  );
  const historico = await resposta.json();
  const retorno = historico.data.itens[0].retorno;
  expect(retorno).toMatchObject({ tarefa, identidade: "1", anteriores: ["2"] });
  const id = ambiente.novoId();
  const proposta = await p.comando("proporAlteracaoClickUp", {
    entity_id: id,
    changes: {
      task_id: { next: tarefa },
      retorno: {
        next: {
          delegacao: retorno.delegacao,
          identidade: retorno.identidade,
          anteriores: retorno.anteriores,
          titulo: retorno.titulo,
          atualizadaEm: retorno.atualizadaEm,
        },
      },
    },
  });
  expect(proposta.corpo.receipt.result).toBe("applied");
  expect(simulado.ler(token, TAREFA)?.assignees.map((pessoa) => String(pessoa.id))).toEqual(["2"]);
  const conteudo = (await detalhe(p, id)).content;
  expect(JSON.parse(conteudo.changes[0].after)).toMatchObject({ add: ["1"], rem: [] });
  await confirmar(p, id);
  await executarFila();
  expect(
    simulado
      .ler(token, TAREFA)
      ?.assignees.map((pessoa) => String(pessoa.id))
      .sort(),
  ).toEqual(["1", "2"]);
  const [carga] = await ambiente.comoAdmin<{ run_at: Date }>(
    `SELECT j.run_at FROM jobs j JOIN clickup_loads l ON l.owner_id=j.owner_id AND l.id=j.entity_id
      WHERE j.owner_id=$1 AND j.entity_type='carregarTarefasClickUp' AND j.status='pending'`,
    [p.titular],
  );
  if (!carga) throw new Error("A carga sintética pendente não foi encontrada.");
  expect(new Date(carga.run_at).getTime()).toBeGreaterThanOrEqual(
    Date.parse(ambiente.relogio.agora()) + 60_000,
  );
  // A releitura que marcamos para depois não é o ClickUp pedindo para esperar.
  const catalogo = async () => (await p.consulta("catalogoClickUp", { conexao })).corpo.data;
  expect(await catalogo()).toMatchObject({
    esperando: false,
    semResposta: false,
    cargas: [{ adiada: true }],
  });
  ambiente.relogio.avancar(60_001);
  try {
    await executarFila();
    expect((await catalogo()).cargas).toEqual([]);
    expect((await listar(p)).some((item: { id: string }) => item.id === tarefa)).toBe(true);
  } finally {
    ambiente.relogio.avancar(-60_001);
  }
  simulado.revogar(token);
  const semAcesso = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/historicoDeDelegacoesDoProjeto`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ id: projeto }),
    }),
  );
  const historicoSemAcesso = await semAcesso.json();
  expect(historicoSemAcesso.data.itens[0].retorno).toBeNull();
});

it.each([
  ["mudo", "no_response"],
  ["500", "no_response"],
  ["429", "rate_limited"],
] as const)(
  "[volta] /user %s volta à proposta sem escrever",
  { timeout: 25_000 },
  async (falha, motivo) => {
    const { p, token, tarefa, conferir, propor } = await cena();
    const projeto = await criarProjeto(p);
    expect(await ligar(p, tarefa, projeto)).toBe("applied");
    await conferir();
    const saida = await propor({ responsaveis: ["2"] });
    await confirmar(p, saida.id);
    await executarFila();
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/historicoDeDelegacoesDoProjeto`, {
        method: "POST",
        headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ id: projeto }),
      }),
    );
    const retorno = (await resposta.json()).data.itens[0].retorno;
    const id = ambiente.novoId();
    const proposta = await p.comando("proporAlteracaoClickUp", {
      entity_id: id,
      changes: {
        task_id: { next: tarefa },
        retorno: {
          next: {
            delegacao: retorno.delegacao,
            identidade: retorno.identidade,
            anteriores: retorno.anteriores,
            titulo: retorno.titulo,
            atualizadaEm: retorno.atualizadaEm,
          },
        },
      },
    });
    expect(proposta.corpo.receipt.result).toBe("applied");
    await confirmar(p, id);
    const escritas = simulado.escritas.length;
    falhaDaIdentidade = falha;
    try {
      await executarFila();
    } finally {
      falhaDaIdentidade = null;
    }
    expect(await detalhe(p, id)).toMatchObject({ status: "proposed", reason: motivo });
    expect(simulado.escritas).toHaveLength(escritas);
    expect(simulado.ler(token, TAREFA)?.assignees.map((pessoa) => String(pessoa.id))).toEqual([
      "2",
    ]);
  },
);

it("a falha do banco na origem transacional é propagada e desfaz a transação", async () => {
  const p = await ambiente.pessoa();
  const registro = criarRegistroDeOrigens([
    {
      id: "clickup",
      nome: "ClickUp",
      naTransacao: true,
      async listar(conta) {
        if (!conta.banco) throw new Error("Falta transação.");
        await sql`SELECT 1 / 0`.execute(conta.banco);
        return [];
      },
    },
  ]);
  await expect(
    ambiente.banco.comoPessoa(p.titular, (banco) =>
      registro.listar({
        banco,
        titular: p.titular,
        fuso: fuso("UTC"),
        agora: ambiente.relogio.agora(),
      }),
    ),
  ).rejects.toMatchObject({ code: "22012" });
});
