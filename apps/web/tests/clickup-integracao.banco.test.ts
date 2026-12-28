import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import {
  apagarCopiaDaConexao,
  criarClickupNoServidor,
  origemDeTarefasClickUp,
  registrarAvisoClickUp,
} from "@app/clickup/servidor";
import {
  criarClickUpSimulado,
  type DadosSimuladosClickUp,
} from "@app/conectores/clickup/simulador";
import { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { agendar, type Contexto, type Ler } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { ordenarColunaDoQuadro } from "@app/tarefas/dominio";
import { criarRegistroDeOrigens, criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
const simulado = criarClickUpSimulado();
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
  informarRevogacao: (contexto: Contexto, id: Id, geracao: number) =>
    conexoes.informarOcorrencia(contexto, id, geracao, {
      tipo: "perdeu_autorizacao",
      motivo: "revogada",
    }),
};
const ids = { novo: () => ambiente.novoId() };
const clickup = criarClickupNoServidor(autorizadas, {
  portas,
  ids,
  transportar: simulado.transportar,
});
const origem = origemDeTarefasClickUp(autorizadas);
const tarefas = criarTarefasNoServidor([origem]);

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefas, clickup],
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

async function pessoa() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  return p;
}
function dados(quantidade: number, atribuidas: number): DadosSimuladosClickUp {
  return {
    workspace: "sintetico",
    identidade: "minha",
    spaces: [{ id: "espaco", name: "Espaço" }],
    folders: {},
    lists: { espaco: [{ id: "lista", name: "Lista" }] },
    tasks: Array.from({ length: quantidade }, (_, i) => ({
      id: `tarefa-${i}`,
      name: `Tarefa ${i}`,
      space: { id: "espaco" },
      list: { id: "lista" },
      status: { status: "Aberta", type: "open" },
      due_date: String(Date.parse("2026-03-16T15:00:00Z")),
      assignees: [{ id: i < atribuidas ? "minha" : "outra" }],
    })),
  };
}
async function conectar(p: Pessoa, conteudo: DadosSimuladosClickUp) {
  const id = ambiente.novoId();
  const token = `token-sintetico-${id}`;
  tokens.set(id, token);
  simulado.registrar(token, conteudo);
  await ambiente.banco.comoPessoa(p.titular, async (banco) => {
    const agora = ambiente.relogio.agora();
    await banco
      .insertInto("connections")
      .values({
        owner_id: p.titular,
        id,
        version: 1,
        generation: 1,
        service: "clickup",
        external_id: id,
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
        connection_id: id,
        permission: "consultar_tarefas",
        version: 1,
      })
      .execute();
  });
  return id;
}
async function executarFila() {
  await criarExecutor({ ...ambiente.fontes, modulos: [clickup] }).executar();
}
async function preparar(p: Pessoa, conexao: Id) {
  const descoberta = await p.comando("descobrirClickUp", {
    changes: { connection_id: { next: conexao } },
  });
  expect(descoberta.corpo.receipt.result).toBe("applied");
  await executarFila();
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  expect(catalogo.status).toBe(200);
  const espaco = catalogo.corpo.data.itens.find((item: { kind: string }) => item.kind === "space");
  expect(espaco).toBeDefined();
  const escolha = await p.comando("escolherListaClickUp", {
    entity_id: espaco.id,
    observed_version: espaco.version,
    changes: { selected: { seen: false, next: true } },
  });
  expect(escolha.corpo.receipt.result).toBe("applied");
}
async function carregar(p: Pessoa, conexao: Id) {
  const resposta = await p.comando("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  await executarFila();
}
async function lista(p: Pessoa) {
  const resposta = await p.consulta("listaDeTarefas");
  expect(resposta.status).toBe(200);
  return resposta.corpo.data.tarefas;
}

it("com dez leituras ao mesmo tempo, o ClickUp continua no Painel e na lista", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(6, 6));
  await preparar(p, conexao);
  await carregar(p, conexao);
  // O pool da suíte tem dez conexões, como o dos pedidos em produção.
  for (const consulta of ["tarefasDeHoje", "listaDeTarefas"] as const) {
    const respostas = await Promise.all(Array.from({ length: 10 }, () => p.consulta(consulta)));
    expect(respostas.map(({ corpo }) => corpo.data.tarefas.length)).toEqual(Array(10).fill(6));
  }
});

it("de 80 acessíveis só traz as seis atribuídas, sem entregá-las a outra conta ou a cliente delegado", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const conexao = await conectar(a, dados(80, 6));
  await preparar(a, conexao);
  await carregar(a, conexao);
  expect(await lista(a)).toHaveLength(6);
  const hoje = await a.consulta("tarefasDeHoje");
  expect(hoje.corpo.data.abertas).toBe(6);
  expect(await lista(b)).toHaveLength(0);
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        cliente: "sintetico",
        doAplicativo: false,
        capacidades: new Set(["tarefas.ler"]),
      }),
    },
  });
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/listaDeTarefas`, { headers: a.cabecalhos }),
  );
  expect((await resposta.json()).data.tarefas).toEqual([]);
});

it("mantém uma tarefa compartilhada quando uma das duas conexões é removida", async () => {
  const p = await pessoa();
  const primeira = await conectar(p, dados(1, 1));
  const segunda = await conectar(p, dados(1, 1));
  await preparar(p, primeira);
  await preparar(p, segunda);
  await carregar(p, primeira);
  await carregar(p, segunda);
  const antes = await lista(p);
  expect(antes).toHaveLength(1);
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    apagarCopiaDaConexao({ banco, titular: p.titular }, primeira),
  );
  expect(await lista(p)).toMatchObject([{ id: antes[0].id }]);
});

it("carrega 201 tarefas em páginas sem repetir e retira as que deixaram de ser atribuídas", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(201, 201));
  await preparar(p, conexao);
  await carregar(p, conexao);
  const antes = await lista(p);
  expect(antes).toHaveLength(201);
  const retirada = antes.find((item: { title: string }) => item.title === "Tarefa 200");
  await carregar(p, conexao);
  expect(await lista(p)).toHaveLength(201);
  const token = tokens.get(conexao);
  if (!token) throw new Error("Token sintético ausente.");
  simulado.registrar(token, dados(201, 200));
  await carregar(p, conexao);
  expect(await lista(p)).toHaveLength(200);
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  expect(catalogo.corpo.data.perdas).toBe(1);
  const vinculo = await ambiente.banco.comoPessoa(p.titular, (banco) =>
    banco
      .selectFrom("clickup_task_links")
      .select("id")
      .where("owner_id", "=", p.titular)
      .where("id", "=", retirada.id)
      .executeTakeFirst(),
  );
  expect(vinculo).toBeDefined();
});

it("espera o limite do provedor e continua sozinho sem marcar falha", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(6, 6));
  await preparar(p, conexao);
  const token = tokens.get(conexao);
  if (!token) throw new Error("Token sintético ausente.");
  simulado.limitarProxima(token, 30);
  await carregar(p, conexao);
  const aguardando = await p.consulta("catalogoClickUp", { conexao });
  expect(aguardando.corpo.data.esperando).toBe(true);
  expect(await lista(p)).toHaveLength(0);
  ambiente.relogio.avancar(30_000);
  await executarFila();
  expect(await lista(p)).toHaveLength(6);
});

it("agrupa a situação encontrada sem alterar o provedor e conserva o texto original", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(1, 1));
  await preparar(p, conexao);
  await carregar(p, conexao);
  const catalogo = await p.consulta("catalogoClickUp", { conexao });
  const situacao = catalogo.corpo.data.situacoes[0];
  expect(situacao).toMatchObject({ original_status: "Aberta", local_group: "open" });
  const recibo = await p.comando("agruparSituacaoClickUp", {
    entity_id: situacao.id,
    observed_version: situacao.version,
    changes: { local_group: { seen: "open", next: "in_progress" } },
  });
  expect(recibo.corpo.receipt.result).toBe("applied");
  expect(await lista(p)).toMatchObject([
    { status: "in_progress", source: { original_status: "Aberta" } },
  ]);
  await carregar(p, conexao);
  expect(await lista(p)).toMatchObject([
    { status: "in_progress", source: { original_status: "Aberta" } },
  ]);
});

it("guarda a ordem externa entre tarefas próprias, exporta e isola a preferência", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const conexao = await conectar(a, dados(2, 2));
  await preparar(a, conexao);
  await carregar(a, conexao);
  const criada = await a.comando("criarTarefa", {
    changes: { title: { next: "Própria" }, description: { next: "" }, due_on: { next: null } },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  const pessoal = criada.corpo.receipt.entity_id as Id;
  const externa = (await lista(a)).find((t: { source?: unknown }) => t.source);
  const movimento = await a.comando("moverTarefaClickUp", {
    entity_id: externa.id,
    observed_version: externa.version,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: pessoal },
      },
    },
  });
  expect(movimento.corpo.receipt.result).toBe("applied");
  const depois = await lista(a);
  const ordem = ordenarColunaDoQuadro(depois, "open").map((t) => t.id);
  expect(ordem.indexOf(externa.id)).toBeLessThan(ordem.indexOf(pessoal));
  const recusada = await a.comando("moverTarefaClickUp", {
    entity_id: externa.id,
    observed_version: movimento.corpo.receipt.version,
    changes: {
      board_move: { seen: null, next: { source_column: "open", column: "done", before_id: null } },
    },
  });
  expect(recusada.corpo.receipt.result).toBe("rejected");
  const tentativaDeOutraConta = await b.comando("moverTarefaClickUp", {
    entity_id: externa.id,
    observed_version: movimento.corpo.receipt.version,
    changes: {
      board_move: { seen: null, next: { source_column: "open", column: "open", before_id: null } },
    },
  });
  expect(tentativaDeOutraConta.corpo.receipt.result).toBe("rejected");
  const moverPessoal = await a.comando("moverTarefa", {
    entity_id: pessoal,
    observed_version: 1,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: externa.id },
      },
    },
  });
  expect(moverPessoal.corpo.receipt.result).toBe("applied");
  const ordemFinal = ordenarColunaDoQuadro(await lista(a), "open").map((t) => t.id);
  expect(ordemFinal.indexOf(pessoal)).toBeLessThan(ordemFinal.indexOf(externa.id));
  expect(await lista(b)).toEqual([]);
  const { dadosDaConta } = clickup;
  if (!dadosDaConta || !("exportar" in dadosDaConta) || !dadosDaConta.exportar)
    throw new Error("ClickUp sem exportação.");
  const exportado = (await ambiente.banco.comoPessoa(a.titular, (banco) =>
    dadosDaConta.exportar({
      banco,
      titular: a.titular,
      fuso: fuso("UTC"),
      agora: ambiente.relogio.agora(),
    }),
  )) as { posicoes: unknown };
  expect(exportado.posicoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ task_id: externa.id, order: expect.any(Number) }),
    ]),
  );
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    dadosDaConta.excluirDoTitular({
      banco,
      titular: a.titular,
      fuso: fuso("UTC"),
      agora: ambiente.relogio.agora(),
    }),
  );
  const restantes = await ambiente.comoAdmin(
    "SELECT task_id FROM clickup_task_positions WHERE owner_id = $1",
    [a.titular],
  );
  expect(restantes).toEqual([]);
});

it("entrega espaço, lista e endereço seguro no detalhe de leitura", async () => {
  const p = await pessoa();
  const conteudo = dados(1, 1);
  const tarefa = conteudo.tasks[0];
  if (!tarefa) throw new Error("Falta tarefa sintética.");
  const conexao = await conectar(p, {
    ...conteudo,
    tasks: [{ ...tarefa, url: "https://app.clickup.com/t/sintetica" }],
  });
  await preparar(p, conexao);
  await carregar(p, conexao);
  expect(await lista(p)).toMatchObject([
    { source: { space: "Espaço", list: "Lista", url: "https://app.clickup.com/t/sintetica" } },
  ]);
});

it("desativar o ClickUp bloqueia comandos e conserva a leitura da cópia", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(1, 1));
  await preparar(p, conexao);
  await carregar(p, conexao);
  await ambiente.comoAdmin(
    "INSERT INTO module_settings (owner_id,id,version,module,hidden,disabled,created_at,changed_at,changed_channel) VALUES ($1,$2,1,'clickup',false,true,$3,$3,'web')",
    [p.titular, ambiente.novoId(), ambiente.relogio.agora()],
  );
  const comando = await p.comando("descobrirClickUp", {
    changes: { connection_id: { next: conexao } },
  });
  expect(comando.corpo.error?.code).toBe("modulo_desativado");
  expect(await lista(p)).toMatchObject([{ source: { id: "clickup" } }]);
});

it("aviso repetido relê uma vez; aviso antigo não substitui o estado atual", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(1, 1));
  await preparar(p, conexao);
  await carregar(p, conexao);
  // A releitura pedida por aviso respeita o intervalo mínimo desde a última carga.
  ambiente.relogio.avancar(60_000);
  const canal = ambiente.novoId();
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    banco
      .insertInto("clickup_notice_channels")
      .values({
        owner_id: p.titular,
        id: canal,
        connection_id: conexao,
        workspace_id: "sintetico",
        generation: 1,
        health: "active",
        checked_at: ambiente.relogio.agora(),
      })
      .execute(),
  );
  const token = tokens.get(conexao);
  if (!token) throw new Error("Token sintético ausente.");
  const atualizados = dados(1, 1);
  simulado.registrar(token, {
    ...atualizados,
    tasks: atualizados.tasks.map((item) => ({
      ...item,
      status: { status: "Concluída", type: "closed" },
      date_closed: String(Date.parse(ambiente.relogio.agora())),
    })),
  });
  const registrar = (evento: string, sequencia: number) =>
    ambiente.banco.comoPessoa(p.titular, (banco) =>
      registrarAvisoClickUp(
        { banco, titular: p.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
        ids,
        portas,
        canal,
        { evento, tarefa: "tarefa-0", sequencia },
      ),
    );
  expect(await registrar("um", 2)).toBe("gravado");
  expect(await registrar("um", 2)).toBe("ignorado");
  expect(await registrar("um", 2)).toBe("ignorado");
  await executarFila();
  expect(await lista(p)).toMatchObject([
    { status: "done", source: { original_status: "Concluída" } },
  ]);
  simulado.registrar(token, dados(1, 1));
  expect(await registrar("antigo", 1)).toBe("ignorado");
  // Sem passar do intervalo, um aviso antigo aceito só ficaria adiado, e o teste não o veria.
  ambiente.relogio.avancar(60_000);
  await executarFila();
  expect(await lista(p)).toMatchObject([{ status: "done" }]);
});

it("a conferência periódica recupera canal suspenso e mudanças não avisadas", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(1, 1));
  await preparar(p, conexao);
  await carregar(p, conexao);
  const canal = ambiente.novoId();
  const servico = criarServicoDeAvisosSimulado();
  const segredos = criarSegredos({ atual: 1, porNumero: new Map([[1, randomBytes(32)]]) });
  const modulo = criarClickupNoServidor(autorizadas, {
    portas,
    ids,
    transportar: simulado.transportar,
    avisos: { segredos, servico },
  });
  await ambiente.banco.comoPessoa(p.titular, async (banco) => {
    const contexto = {
      banco,
      titular: p.titular,
      fuso: fuso("UTC"),
      agora: ambiente.relogio.agora(),
    };
    await banco
      .insertInto("clickup_notice_channels")
      .values({
        owner_id: p.titular,
        id: canal,
        connection_id: conexao,
        workspace_id: "sintetico",
        generation: 1,
        health: "suspended",
        checked_at: null,
      })
      .execute();
    await agendar(contexto, {
      id: ids.novo(),
      modulo: "clickup",
      tipo: "conferirPeriodicaClickUp",
      entidade: canal,
      conta: conexao,
    });
  });
  const executor = criarExecutor({ ...ambiente.fontes, modulos: [modulo] });
  await executor.executar();
  const simuladoDoCanal = servico.canal(canal);
  if (!simuladoDoCanal) throw new Error("Canal sintético não foi criado.");
  simuladoDoCanal.suspender();
  const token = tokens.get(conexao);
  if (!token) throw new Error("Token sintético ausente.");
  simulado.registrar(token, dados(1, 0));
  ambiente.relogio.avancar(15 * 60_000);
  await executor.executar();
  expect(simuladoDoCanal.saudavel()).toBe(true);
  expect(await lista(p)).toEqual([]);
  expect((await p.consulta("catalogoClickUp", { conexao })).corpo.data.perdas).toBe(1);
  simulado.registrar(token, dados(1, 1));
  ambiente.relogio.avancar(15 * 60_000);
  await executor.executar();
  expect(await lista(p)).toHaveLength(1);
  expect((await p.consulta("catalogoClickUp", { conexao })).corpo.data.perdas).toBe(0);
});

it("redistribuição ao mover cartão externo publica cada posição pessoal sem alterar sua versão", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(1, 1));
  await preparar(p, conexao);
  await carregar(p, conexao);
  const pessoais: Id[] = [];
  for (const title of ["Primeira", "Segunda"]) {
    const criada = await p.comando("criarTarefa", {
      changes: { title: { next: title }, description: { next: "" }, due_on: { next: null } },
    });
    expect(criada.corpo.receipt.result).toBe("applied");
    pessoais.push(criada.corpo.receipt.entity_id as Id);
  }
  const [primeira, segunda] = pessoais;
  if (!primeira || !segunda) throw new Error("Faltaram tarefas pessoais.");
  const externa = (await lista(p)).find((item: { source?: unknown }) => item.source);
  if (!externa) throw new Error("Faltou o cartão externo.");
  await ambiente.comoAdmin(
    "INSERT INTO task_positions (owner_id, task_id, position) VALUES ($1, $2, '00000000000000000000000000000010'), ($1, $3, '00000000000000000000000000000011')",
    [p.titular, primeira, segunda],
  );
  const anterior = await ambiente.comoAdmin<{ numero: string }>(
    "SELECT last_change::text AS numero FROM change_counters WHERE owner_id = $1",
    [p.titular],
  );
  const resposta = await p.comando("moverTarefaClickUp", {
    entity_id: externa.id,
    observed_version: externa.version,
    changes: {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "open", before_id: segunda },
      },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  const depois = await lista(p);
  expect(ordenarColunaDoQuadro(depois, "open").map((item) => item.id)).toEqual([
    primeira,
    externa.id,
    segunda,
  ]);
  expect(
    depois
      .filter((item: { id: string }) => pessoais.includes(item.id as Id))
      .map((item: { version: number }) => item.version),
  ).toEqual([1, 1]);
  const diario = await ambiente.comoAdmin<{ entity_id: string; entity_version: number }>(
    "SELECT entity_id, entity_version FROM change_log WHERE owner_id = $1 AND change_number > $2 ORDER BY change_number",
    [p.titular, Number(anterior[0]?.numero)],
  );
  expect(diario).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ entity_id: primeira, entity_version: 1 }),
      expect.objectContaining({ entity_id: segunda, entity_version: 1 }),
    ]),
  );
});

it("se a leitura do ClickUp falhar no banco, as tarefas próprias continuam na lista e no Painel", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(6, 6));
  await preparar(p, conexao);
  await carregar(p, conexao);
  const hoje = ambiente.relogio.agora().slice(0, 10);
  const criada = await p.comando("criarTarefa", {
    changes: {
      title: { next: "Tarefa própria" },
      description: { next: "" },
      due_on: { next: hoje },
    },
  });
  expect(criada.corpo.receipt).toMatchObject({ result: "applied" });
  await ambiente.comoAdmin("REVOKE SELECT ON clickup_catalog FROM app_person");
  try {
    for (const consulta of ["tarefasDeHoje", "listaDeTarefas"] as const) {
      const resposta = await p.consulta(consulta);
      expect(resposta.status).toBe(200);
      expect(resposta.corpo.data.tarefas.map((t: { title: string }) => t.title)).toEqual([
        "Tarefa própria",
      ]);
      expect(resposta.corpo.data.indisponiveis).toEqual(["clickup"]);
    }
  } finally {
    await ambiente.comoAdmin("GRANT SELECT ON clickup_catalog TO app_person");
  }
  // Destravado, a leitura seguinte, que é o "Tentar de novo", já não avisa.
  for (const consulta of ["tarefasDeHoje", "listaDeTarefas"] as const)
    expect((await p.consulta(consulta)).corpo.data.indisponiveis).toBeUndefined();
});

it("com o ClickUp demorando no banco, a lista e o Painel respondem em cerca de 2 s", {
  timeout: 30_000,
}, async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(6, 6));
  await preparar(p, conexao);
  await carregar(p, conexao);
  const criada = await p.comando("criarTarefa", {
    changes: {
      title: { next: "Tarefa própria" },
      description: { next: "" },
      due_on: { next: ambiente.relogio.agora().slice(0, 10) },
    },
  });
  expect(criada.corpo.receipt).toMatchObject({ result: "applied" });
  const trava = new pg.Client(ambiente.configuracao("app_migrator"));
  await trava.connect();
  try {
    await trava.query("BEGIN; LOCK TABLE clickup_catalog IN ACCESS EXCLUSIVE MODE");
    for (const consulta of ["tarefasDeHoje", "listaDeTarefas"] as const) {
      const inicio = performance.now();
      const resposta = await p.consulta(consulta);
      const demora = performance.now() - inicio;
      expect(resposta.status).toBe(200);
      expect(resposta.corpo.data.tarefas.map((t: { title: string }) => t.title)).toEqual([
        "Tarefa própria",
      ]);
      expect(resposta.corpo.data.indisponiveis).toEqual(["clickup"]);
      expect(demora).toBeGreaterThan(1_900);
      expect(demora).toBeLessThan(4_000);
    }
  } finally {
    await trava.end();
  }
});

it("sem conta do ClickUp ligada, não lê situações nem catálogo", async () => {
  const p = await pessoa();
  const registro = criarRegistroDeOrigens([origem]);
  await ambiente.comoAdmin(
    "REVOKE SELECT ON clickup_catalog, clickup_status_groups FROM app_person",
  );
  try {
    const lidas = await ambiente.banco.lerComoPessoa(p.titular, (banco) =>
      registro.listar({
        banco,
        titular: p.titular,
        fuso: fuso("UTC"),
        agora: ambiente.relogio.agora(),
        doAplicativo: true,
      }),
    );
    expect(lidas).toEqual({ tarefas: [], indisponiveis: [] });
    for (const consulta of ["tarefasDeHoje", "listaDeTarefas"] as const)
      expect((await p.consulta(consulta)).corpo.data.indisponiveis).toBeUndefined();
  } finally {
    await ambiente.comoAdmin(
      "GRANT SELECT ON clickup_catalog, clickup_status_groups TO app_person",
    );
  }
});

const variosEspacos = (): DadosSimuladosClickUp => ({
  ...dados(1, 1),
  spaces: [
    { id: "espaco", name: "Espaço" },
    { id: "segundo", name: "Segundo" },
    { id: "terceiro", name: "Terceiro" },
  ],
  folders: { segundo: [{ id: "pasta", name: "Pasta" }] },
  lists: {
    espaco: [{ id: "lista", name: "Lista" }],
    pasta: [{ id: "na-pasta", name: "Na pasta" }],
    terceiro: [{ id: "ultima", name: "Última" }],
  },
});
async function buscarEspacos(p: Pessoa, conexao: Id) {
  const pedido = await p.comando("descobrirClickUp", {
    changes: { connection_id: { next: conexao } },
  });
  expect(pedido.corpo.receipt.result).toBe("applied");
  await executarFila();
}
async function catalogo(p: Pessoa, conexao: Id) {
  return (await p.consulta("catalogoClickUp", { conexao })).corpo.data as {
    descobrindo: boolean;
    itens: {
      kind: string;
      name: string;
      external_id: string;
      sem_acesso?: boolean;
      loaded_at: string | null;
    }[];
  };
}
const situacao = async (p: Pessoa, conexao: Id) =>
  (
    await ambiente.comoAdmin<{ status: string }>(
      "SELECT status FROM connections WHERE owner_id = $1 AND id = $2",
      [p.titular, conexao],
    )
  )[0]?.status;

it("o limite no meio da busca de espaços guarda o que já leu e continua dali", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, variosEspacos());
  const token = tokens.get(conexao) as string;
  // Espaços de trabalho, espaços, e o primeiro espaço inteiro: o resto espera.
  simulado.limitarDepois(token, 4, 30);
  const antes = simulado.quantidadeDePedidos();
  await buscarEspacos(p, conexao);
  const parcial = await catalogo(p, conexao);
  expect(parcial.descobrindo).toBe(true);
  expect(parcial.itens.filter((item) => item.kind === "space")).toHaveLength(3);
  expect(parcial.itens.filter((item) => item.kind === "list").map((item) => item.name)).toEqual([
    "Lista",
  ]);

  ambiente.relogio.avancar(30_000);
  await executarFila();
  const inteiro = await catalogo(p, conexao);
  expect(inteiro.descobrindo).toBe(false);
  expect(inteiro.itens.filter((item) => item.kind === "list")).toHaveLength(3);
  // Nada se leu duas vezes além do pedido que bateu no limite.
  expect(simulado.quantidadeDePedidos() - antes).toBe(10);
});

it("espaço sem acesso não derruba a conexão: os outros vêm, e ele fica marcado", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, variosEspacos());
  simulado.negar(tokens.get(conexao) as string, "segundo");
  await buscarEspacos(p, conexao);

  const lido = await catalogo(p, conexao);
  expect(lido.descobrindo).toBe(false);
  expect(lido.itens.filter((item) => item.sem_acesso).map((item) => item.name)).toEqual([
    "Segundo",
  ]);
  expect(lido.itens.filter((item) => item.kind === "list").map((item) => item.name)).toEqual([
    "Lista",
    "Última",
  ]);
  expect(await situacao(p, conexao)).toBe("active");
});

it("tarefas recusadas num espaço de trabalho marcam o espaço, sem derrubar a conexão", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, dados(1, 1));
  await preparar(p, conexao);
  simulado.negar(tokens.get(conexao) as string, "sintetico");
  await carregar(p, conexao);

  const lido = await catalogo(p, conexao);
  expect(lido.itens.find((item) => item.kind === "workspace")?.sem_acesso).toBe(true);
  // Recusada, a carga não conta como atualização.
  expect(lido.itens.find((item) => item.kind === "workspace")?.loaded_at).toBeNull();
  expect(await situacao(p, conexao)).toBe("active");
});

it("a chave trocada no meio da busca de espaços faz a busca recomeçar sozinha", async () => {
  const p = await pessoa();
  const conexao = await conectar(p, variosEspacos());
  simulado.limitarDepois(tokens.get(conexao) as string, 4, 30);
  await buscarEspacos(p, conexao);
  expect((await catalogo(p, conexao)).descobrindo).toBe(true);
  // Autorizar de novo muda a geração da conexão.
  await ambiente.comoAdmin(
    "UPDATE connections SET generation = generation + 1 WHERE owner_id = $1 AND id = $2",
    [p.titular, conexao],
  );

  ambiente.relogio.avancar(30_000);
  await executarFila();
  const lido = await catalogo(p, conexao);
  expect(lido.descobrindo).toBe(false);
  expect(lido.itens.filter((item) => item.kind === "list")).toHaveLength(3);
});
