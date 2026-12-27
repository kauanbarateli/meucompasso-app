import { criarPropostas } from "@app/assistente/servidor";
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
import { criarApi } from "@app/servidor/api";
import type { Contexto, Ler, ModuloDeclarado } from "@app/servidor/modulo";
import type { Proposta } from "@app/servidor/operacoes";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { acessoDoAgente, ligarAgente } from "./agentes-apoio.ts";

const MINUTO = 60_000;
const PRAZO = String(Date.parse("2026-03-20T18:30:00Z"));
const FORMATADA = "Conferir **cada linha**\n\n- orçamento\n- gasto";
const TAREFA = "tarefa-sintetica";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloDeclarado;
let modulos: ModuloDeclarado[];
let operacoes: ReturnType<typeof ligarAlteracaoDoClickUp>["operacoes"];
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
  informarRevogacao: async () => false,
};
const ids = { novo: () => ambiente.novoId() };
const conclusoesExtras: { id: Id; tipo: string }[] = [];

beforeAll(async () => {
  const ligacao = ligarAlteracaoDoClickUp({
    banco: {
      comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho),
      lerComoPessoa: (titular, trabalho) => ambiente.banco.lerComoPessoa(titular, trabalho),
    },
    conexoes: portas,
    transportar: simulado.transportar,
    conectoresExtras: [
      {
        provedor: "agenda_sintetica",
        gravaAteMs: 0,
        executar: async () => ({ situacao: "feito" }),
        conferir: async () => ({ situacao: "nao_da_para_provar" }),
      },
    ],
    async aoConcluirExtra(_contexto, operacao) {
      conclusoesExtras.push({ id: operacao.id, tipo: operacao.tipo });
    },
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
  operacoes = ligacao.operacoes;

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
      { id: 1, username: "Responsável sintético" },
      { id: 2, username: "Pessoa Dois" },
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
        assignees: [{ id: 1, username: "Responsável sintético" }],
        watchers: [{ id: 9, username: "Acompanhante sintético" }],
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

async function lerHistorico(p: Pessoa, id: string, antes?: string) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/historicoDeDelegacoesDoProjeto`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ id, ...(antes && { antes }) }),
    }),
  );
  return { ...(await resposta.json()), status: resposta.status };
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
const escritasEm = (token: string) => simulado.ler(token, TAREFA);

it("o agente de fora vê a tarefa do ClickUp e propõe concluí-la, sem escrever lá", async () => {
  const { p, tarefa, token } = await cena();
  const registro = [contaNoServidor, criarTarefasNoServidor(), ...modulos];
  const ligar = (pessoa: Pessoa) =>
    ligarAgente(ambiente, pessoa, ["clickup.ler", "externo.propor"], {
      modulos: registro,
      propostas: criarPropostas({ modulos: registro, operacoes }),
    });
  for (const nome of [
    "anotacaoClickUp",
    "pendentePublicacaoClickUp",
    "destinosCriacaoClickUp",
    "pessoasComentarioClickUp",
    "configuracaoCriacaoClickUp",
  ]) {
    const consulta = clickup.consultas[nome];
    expect(consulta?.soNoAplicativo, nome).toBe(true);
    expect(consulta?.capacidadeDoAplicativo, nome).toBe("clickup.anotacoes");
  }
  const anotada = await p.comando("salvarAnotacaoClickUp", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { text: { seen: "", next: "Anotação particular sintética" } },
  });
  expect(anotada.corpo.receipt.result).toBe("applied");
  const pedir = await ligar(p);
  const recusada = await pedir("tools/call", {
    name: "anotacaoClickUp",
    arguments: { tarefa },
  });
  expect(recusada.error.code).toBe(-32602);
  expect(JSON.stringify(recusada)).not.toContain("Anotação particular sintética");
  const nomes = (await pedir("tools/list")).tools.map(({ name }: { name: string }) => name);
  expect(nomes).toEqual(["clickup_tarefas_listar", "propor_clickup_concluir"]);
  const lidas = await pedir("tools/call", { name: "clickup_tarefas_listar", arguments: {} });
  expect(JSON.stringify(lidas)).not.toContain("Anotação particular sintética");
  expect(JSON.parse(lidas.content[0].text).tarefas).toMatchObject([
    { id: tarefa, titulo: "Revisar os custos da campanha", concluida: false, lista: "Campanha" },
  ]);
  const antes = escritasEm(token);
  const feita = await pedir("tools/call", {
    name: "propor_clickup_concluir",
    arguments: { tarefa },
  });
  expect(feita.isError).toBe(false);
  expect(
    await ambiente.comoAdmin(
      "SELECT action, state, operation_id FROM assistant_proposals WHERE owner_id = $1",
      [p.titular],
    ),
  ).toEqual([{ action: "clickup.concluir", state: "pendente", operation_id: null }]);
  await executarFila();
  expect(escritasEm(token)).toEqual(antes);

  // Outra conta, com o mesmo tipo de acesso, não vê a tarefa desta.
  const outra = await ambiente.pessoa();
  await aceitar(ambiente.banco, outra.titular, { privacidade: 1, termos: 1 });
  const alheia = await (await ligar(outra))("tools/call", {
    name: "clickup_tarefas_listar",
    arguments: {},
  });
  expect(JSON.parse(alheia.content[0].text).tarefas).toEqual([]);
});

it("a credencial do agente com clickup.ler não lê nem altera a anotação pela API", async () => {
  const { p, tarefa } = await cena();
  const escrita = await p.comando("salvarAnotacaoClickUp", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { text: { seen: "", next: "Anotação privada sintética" } },
  });
  expect(escrita.corpo.receipt.result).toBe("applied");
  const { porta, token } = await acessoDoAgente(ambiente, p, ["clickup.ler"]);
  const api = criarApi({ ...ambiente.fontes, sessoes: porta });
  const autorizacao = { authorization: `Bearer ${token}` };
  const leitura = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/anotacaoClickUp?tarefa=${tarefa}`, {
      headers: autorizacao,
    }),
  );
  expect(leitura.status).toBe(401);
  expect(await leitura.text()).not.toContain("Anotação privada sintética");
  const tentativa = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...autorizacao, "content-type": "application/json" },
      body: JSON.stringify(
        p.envelope("salvarAnotacaoClickUp", {
          entity_id: tarefa,
          observed_version: 2,
          changes: { text: { seen: "Anotação privada sintética", next: "Tentativa sintética" } },
        }),
      ),
    }),
  );
  expect(tentativa.status).toBe(401);
  expect((await p.consulta("anotacaoClickUp", { tarefa })).corpo.data.text).toBe(
    "Anotação privada sintética",
  );
});

it("vincula a tarefa externa, conta o progresso e a conserva no histórico após delegar", async () => {
  const { p, tarefa, token, conferir, propor } = await cena();
  const projeto = ambiente.novoId();
  expect(
    (await p.comando("criarProjeto", { entity_id: projeto, changes: { name: { next: "Aurora" } } }))
      .corpo.receipt.result,
  ).toBe("applied");
  const vinculo = (await p.consulta("projetoDaTarefa", { id: tarefa })).corpo.data;
  expect(vinculo.projeto).toBeNull();
  expect(
    (
      await p.comando("vincularTarefa", {
        entity_id: tarefa,
        observed_version: vinculo.version,
        changes: { project: { seen: null, next: projeto } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    (await p.consulta("detalheDoProjeto", { id: projeto })).corpo.data.projeto.progresso.contam,
  ).toBe(1);
  await conferir();
  const { id } = await propor({ responsaveis: ["2"] });
  await confirmar(p, id);
  await executarFila();
  await executarFila();
  const lido = (await p.consulta("detalheDoProjeto", { id: projeto })).corpo.data;
  expect(lido.projeto.progresso.contam).toBe(0);
  const historico = (await lerHistorico(p, projeto)).data;
  expect(historico.itens).toMatchObject([
    { pessoas: ["Pessoa Dois"], url: "https://app.clickup.com/t/tarefa-sintetica" },
  ]);
  simulado.revogar(token);
  const semAcesso = (await lerHistorico(p, projeto)).data;
  expect(semAcesso.itens).toMatchObject([{ pessoas: null, url: null }]);
  expect(JSON.stringify(semAcesso)).not.toContain("Revisar os custos");
  expect(JSON.stringify(semAcesso)).not.toContain("Pessoa Dois");
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("Pessoa Dois");
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("Revisar os custos da campanha");
  const outra = await cena();
  expect((await lerHistorico(outra.p, projeto)).status).toBe(404);
});

it("o histórico permite alcançar as delegações mais antigas", async () => {
  const { p } = await cena();
  const projeto = ambiente.novoId();
  await p.comando("criarProjeto", { entity_id: projeto, changes: { name: { next: "Aurora" } } });
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    sql`INSERT INTO project_delegations
    (owner_id, id, task_id, connection_id, project_id, recipients, removed_self, created_at, confirmed_at, version)
    SELECT ${p.titular}, gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), ${projeto}, '[]'::jsonb, true,
      now(), now() - (n * interval '1 second'), 1 FROM generate_series(1, 21) AS n`.execute(banco),
  );
  const primeira = (await lerHistorico(p, projeto)).data;
  expect(primeira.itens).toHaveLength(20);
  expect(primeira.continuar).toEqual(expect.any(String));
  const segunda = (await lerHistorico(p, projeto, primeira.continuar)).data;
  expect(segunda.itens).toHaveLength(1);
  expect(segunda.continuar).toBeNull();
  expect(primeira.itens.some((item: { id: string }) => item.id === segunda.itens[0].id)).toBe(
    false,
  );
});

it("delegar por completo mantém a tarefa até a confirmação da origem", async () => {
  const { p, tarefa, conferir, propor } = await cena();
  await conferir();
  const { id, recibo } = await propor({ responsaveis: ["2"] });
  expect(recibo.result).toBe("applied");
  expect((await detalhe(p, id)).content).toMatchObject({
    action: "Alterar responsáveis",
    account: "Conta sintética",
    changes: [{ field: "responsaveis", before: '["1"]', after: '{"add":["2"],"rem":["1"]}' }],
  });
  expect((await listar(p)).map((item: { id: string }) => item.id)).toContain(tarefa);
  await confirmar(p, id);
  await executarFila();
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("done");
  expect((await listar(p)).map((item: { id: string }) => item.id)).not.toContain(tarefa);
});

it("a releitura que marcamos para depois não é o ClickUp pedindo para esperar", async () => {
  const { p, conexao, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ responsaveis: ["2"] });
  await confirmar(p, id);
  await executarFila();
  await executarFila();
  const catalogo = async () => (await p.consulta("catalogoClickUp", { conexao })).corpo.data;
  expect(await catalogo()).toMatchObject({
    esperando: false,
    semResposta: false,
    cargas: [{ adiada: true }],
  });
  ambiente.relogio.avancar(MINUTO);
  await executarFila();
  expect((await catalogo()).cargas).toEqual([]);
});

it("continuar como corresponsável mantém a tarefa depois da confirmação", async () => {
  const { p, tarefa, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ responsaveis: ["1", "2"] });
  await confirmar(p, id);
  await executarFila();
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("done");
  expect((await listar(p)).map((item: { id: string }) => item.id)).toContain(tarefa);
});

it("sem resposta a tarefa permanece até a conferência comprovar a delegação", async () => {
  const { p, tarefa, token, conexao, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ responsaveis: ["2"] });
  await confirmar(p, id);
  simulado.falhar("grava_sem_responder");
  simulado.limitarDepois(token, 2, 60);
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("uncertain");
  expect((await listar(p)).find((item: { id: string }) => item.id === tarefa).source.pending).toBe(
    true,
  );
  await p.comando("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("uncertain");
  expect((await listar(p)).find((item: { id: string }) => item.id === tarefa).source.pending).toBe(
    true,
  );
  ambiente.relogio.avancar(2 * MINUTO);
  await executarFila();
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("done");
  expect((await listar(p)).map((item: { id: string }) => item.id)).not.toContain(tarefa);
});

it("concluir nos dois: só depois de confirmar, fica concluída no ClickUp e aqui", async () => {
  const { p, token, ver, conferir, propor } = await cena();
  await conferir();
  expect((await ver()).situacoes.map((s) => s.nome)).toEqual(["to do", "in progress", "complete"]);
  const antes = simulado.escritas.length;

  const { id, recibo } = await propor({ status: "complete" });
  expect(recibo.result).toBe("applied");
  expect((await detalhe(p, id)).content).toMatchObject({
    action: "Concluir nos dois",
    account: "Conta sintética",
    destination: "Aurora / Campanha",
    changes: [{ field: "situacao", before: "in progress", after: "complete" }],
  });
  await executarFila();
  expect(simulado.escritas).toHaveLength(antes);

  await confirmar(p, id);
  expect((await ver()).operacao).toMatchObject({ id, situacao: "confirmed" });
  await executarFila();

  expect((await detalhe(p, id)).status).toBe("done");
  expect(escritasEm(token)?.status.status).toBe("complete");
  // A releitura que a confirmação da origem pede.
  await executarFila();
  expect((await listar(p))[0].status).toBe("done");
  expect((await ver()).operacao).toBeNull();
});

it("ao excluir o projeto apaga também os nomes temporários da tarefa externa", async () => {
  const { p, tarefa, conferir } = await cena();
  const projeto = ambiente.novoId();
  await p.comando("criarProjeto", { entity_id: projeto, changes: { name: { next: "Aurora" } } });
  await p.comando("vincularTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { project: { seen: null, next: projeto } },
  });
  await conferir();
  await p.comando("excluirProjeto", { entity_id: projeto, observed_version: 1 });
  ambiente.relogio.avancar(32 * 86_400_000);
  try {
    await ambiente.banco.comoPessoa(p.titular, (banco) =>
      sql`UPDATE clickup_task_access
      SET content = jsonb_set(content, '{conferidaEm}', to_jsonb(${ambiente.relogio.agora()}::text))
      WHERE owner_id = ${p.titular} AND task_id = ${tarefa}`.execute(banco),
    );
    await criarExecutor({ ...ambiente.fontes, modulos }).limpar();
    const [linha] = await ambiente.comoAdmin<{ content: Record<string, unknown> }>(
      "SELECT content FROM clickup_task_access WHERE owner_id = $1 AND task_id = $2",
      [p.titular, tarefa],
    );
    expect(linha?.content.participantes).toBeUndefined();
    expect(linha?.content.titulo).toBe("Revisar os custos da campanha");
  } finally {
    ambiente.relogio.avancar(-32 * 86_400_000);
  }
});

it("descarta a lista de pessoas lida para delegar sem apagar a tarefa", async () => {
  const { p, tarefa, conferir } = await cena();
  await conferir();
  const ler = () =>
    ambiente.comoAdmin<{ content: Record<string, unknown> }>(
      "SELECT content FROM clickup_task_access WHERE owner_id = $1 AND task_id = $2",
      [p.titular, tarefa],
    );
  expect((await ler())[0]?.content.participantes).toBeDefined();
  ambiente.relogio.avancar(2 * 86_400_000);
  try {
    await criarExecutor({ ...ambiente.fontes, modulos }).limpar();
    const [linha] = await ler();
    expect(linha?.content.participantes).toBeUndefined();
    expect(linha?.content.titulo).toBe("Revisar os custos da campanha");
  } finally {
    ambiente.relogio.avancar(-2 * 86_400_000);
  }
});

it("apaga os nomes de uma proposta de delegação cancelada depois do prazo", async () => {
  const { p, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ responsaveis: ["2"] });
  const { version } = await detalhe(p, id);
  await p.comando("cancelarOperacao", {
    entity_id: id,
    observed_version: version,
    changes: { status: { seen: "proposed", next: "canceled" } },
  });
  ambiente.relogio.avancar(34 * 86_400_000);
  try {
    await criarExecutor({ ...ambiente.fontes, modulos }).limpar();
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM project_delegations WHERE owner_id = $1 AND id = $2",
        [p.titular, id],
      ),
    ).toEqual([]);
  } finally {
    ambiente.relogio.avancar(-34 * 86_400_000);
  }
});

it("cancelar mantém as duas versões como estavam", async () => {
  const { p, token, ver, conferir, propor } = await cena();
  await conferir();
  const antes = simulado.escritas.length;
  const { id } = await propor({ status: "complete" });
  const { version } = await detalhe(p, id);

  await p.comando("cancelarOperacao", {
    entity_id: id,
    observed_version: version,
    changes: { status: { seen: "proposed", next: "canceled" } },
  });
  await executarFila();

  expect(simulado.escritas).toHaveLength(antes);
  expect(escritasEm(token)?.status.status).toBe("in progress");
  expect((await ver()).situacao).toBe("in progress");
});

it("mudar só o prazo não toca na descrição nem na formatação, e a hora continua", async () => {
  const { p, token, conferir, propor } = await cena();
  await conferir();

  const { id } = await propor({ due_on: "2026-03-25" });
  await confirmar(p, id);
  await executarFila();

  expect(simulado.escritas.at(-1)?.corpo).toEqual({
    due_date: Date.parse("2026-03-25T18:30:00Z"),
  });
  expect(escritasEm(token)?.markdown_description).toBe(FORMATADA);
});

it("mudada no ClickUp durante a confirmação: volta para revisão e nada é enviado", async () => {
  const { p, token, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ status: "complete" });
  await confirmar(p, id);
  simulado.mudar(token, TAREFA, { status: "complete" });
  const antes = simulado.escritas.length;

  await executarFila();

  expect(await detalhe(p, id)).toMatchObject({
    status: "proposed",
    reason: "version_changed",
    content: { changes: [{ field: "situacao", before: "complete", previous: "in progress" }] },
  });
  expect(simulado.escritas).toHaveLength(antes);
});

it("resposta perdida é conferida antes de repetir: uma gravação só", async () => {
  const { p, token, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ status: "complete" });
  await confirmar(p, id);
  simulado.falhar("grava_sem_responder");
  // Passam a leitura de antes e a gravação; a conferência bate no limite e não vê nada.
  simulado.limitarDepois(token, 2, 60);
  const antes = simulado.escritas.length;

  await executarFila();
  expect((await detalhe(p, id)).status).toBe("uncertain");
  expect(simulado.escritas).toHaveLength(antes + 1);
  ambiente.relogio.avancar(2 * MINUTO);
  await executarFila();

  expect((await detalhe(p, id)).status).toBe("done");
  expect(simulado.escritas).toHaveLength(antes + 1);
});

it("resposta perdida sem gravação: nada é reenviado sozinho", async () => {
  const { p, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ status: "complete" });
  await confirmar(p, id);
  simulado.falhar("nao_grava_sem_responder");
  const antes = simulado.escritas.length;

  await executarFila();
  // Sem prazo de gravação conhecido, não achar a mudança não prova nada: acaba com a pessoa.
  for (const minutos of [1, 5, 15, 60]) {
    expect((await detalhe(p, id)).status).toBe("uncertain");
    ambiente.relogio.avancar(minutos * MINUTO);
    await executarFila();
  }

  expect((await detalhe(p, id)).status).toBe("manual_review");
  expect(simulado.escritas).toHaveLength(antes + 1);
});

it("sem a permissão a escrita para com o motivo; de volta, a proposta antiga é comparada", async () => {
  const { p, conexao, token, ver, conferir, propor } = await cena();
  await conferir();
  const { id } = await propor({ status: "complete" });
  await ambiente.banco.comoPessoa(p.titular, (banco) =>
    banco
      .deleteFrom("connection_permissions")
      .where("owner_id", "=", p.titular)
      .where("connection_id", "=", conexao)
      .where("permission", "=", "alterar_tarefas")
      .execute(),
  );

  expect((await ver()).podeAlterar).toBe(false);
  expect((await propor({ status: "to do" })).recibo).toMatchObject({
    result: "rejected",
    code: "sem_permissao",
  });

  await permitir(p, conexao, "alterar_tarefas");
  simulado.mudar(token, TAREFA, { status: "to do" });
  const antes = simulado.escritas.length;
  await confirmar(p, id);
  await executarFila();

  expect((await detalhe(p, id)).reason).toBe("version_changed");
  expect(simulado.escritas).toHaveLength(antes);
});

it("outra conta não lê, não propõe nem confirma a mudança de uma tarefa que não é dela", async () => {
  const a = await cena();
  const b = await cena();
  await a.conferir();
  const { id } = await a.propor({ status: "complete" });

  expect((await b.p.consulta("alteracaoClickUp", { tarefa: a.tarefa })).status).toBe(404);
  expect((await b.p.consulta("detalheDaOperacao", { id })).status).toBe(404);
  const alheia = await b.p.comando("proporAlteracaoClickUp", {
    entity_id: ambiente.novoId(),
    changes: { task_id: { next: a.tarefa }, status: { next: "complete" } },
  });
  expect(alheia.corpo.receipt.result).toBe("rejected");
});

it("comentário preserva o texto, recusa outra conta e não repete após resposta perdida", async () => {
  const a = await cena();
  const b = await cena();
  const id = ambiente.novoId();
  const changes = {
    task_id: { next: a.tarefa },
    text: { next: "Primeira linha\n  segunda linha  " },
    notify_all: { next: true },
    responsaveis_avisados: { next: ["Responsável sintético"] },
    acompanhantes_avisados: { next: ["Acompanhante sintético"] },
  };
  const alheia = await b.p.comando("proporComentarioClickUp", {
    entity_id: ambiente.novoId(),
    changes,
  });
  expect(alheia.corpo.receipt.result).toBe("rejected");
  const proposta = await a.p.comando("proporComentarioClickUp", { entity_id: id, changes });
  expect(proposta.corpo.receipt.result).toBe("applied");
  expect(
    (await a.p.consulta("pendentePublicacaoClickUp", { tipo: "comentario", alvo: a.tarefa })).corpo
      .data.operacao,
  ).toBe(id);
  expect(
    (await b.p.consulta("pendentePublicacaoClickUp", { tipo: "comentario", alvo: a.tarefa })).corpo
      .data.operacao,
  ).toBeNull();
  expect((await detalhe(a.p, id)).content.changes[0].after).toBe(changes.text.next);
  const conteudo = (await detalhe(a.p, id)).content;
  const avisados = conteudo.changes.find((item: { field: string }) => item.field === "avisados");
  expect(JSON.parse(avisados.after)).toEqual({
    responsaveis: ["Responsável sintético"],
    acompanhantes: ["Acompanhante sintético"],
  });
  expect((await b.p.consulta("detalheDaOperacao", { id })).status).toBe(404);
  const antes = simulado.publicacoes.length;
  await confirmar(a.p, id);
  simulado.falhar("grava_sem_responder");
  await executarFila();
  // Outro comentário legítimo idêntico torna a evidência ambígua.
  const comentarios = simulado.comentarios(a.token, TAREFA);
  const primeiro = comentarios[0];
  if (!primeiro) throw new Error("Faltou o comentário sintético.");
  comentarios.push({ ...primeiro, id: "outro-comentario" });
  for (const minutos of [1, 5, 15, 60]) {
    ambiente.relogio.avancar(minutos * MINUTO);
    await executarFila();
  }
  expect((await detalhe(a.p, id)).status).toBe("manual_review");
  expect(simulado.publicacoes).toHaveLength(antes + 1);
  expect(simulado.comentarios(a.token, TAREFA)[0]?.text).toBe(changes.text.next);
});

it("dois pedidos da mesma criação confirmada geram uma única tarefa", async () => {
  const { p, conexao } = await cena();
  const catalogo = (await p.consulta("catalogoClickUp", { conexao })).corpo.data;
  const lista = catalogo.itens.find((item: { kind: string }) => item.kind === "list");
  const id = ambiente.novoId();
  const envelope = p.envelope("proporCriacaoClickUp", {
    entity_id: id,
    changes: {
      list_id: { next: lista.id },
      title: { next: "Criação sintética" },
      description: { next: "Descrição" },
      assignees: { next: [] },
      due_on: { next: null },
      fields: { next: [] },
    },
  });
  const primeira = await p.enviar(envelope);
  const repetida = await p.enviar(envelope);
  expect(primeira.corpo.receipt.result).toBe("applied");
  expect(repetida.corpo.receipt.result).toBe("applied");
  const antes = simulado.publicacoes.length;
  await confirmar(p, id);
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("done");
  expect(simulado.publicacoes).toHaveLength(antes + 1);
});

it("criação confirmada conserva os tipos obrigatórios até a origem sintética", async () => {
  const campos = [
    {
      id: "escolha",
      name: "Escolha",
      type: "drop_down",
      required: true,
      type_config: { options: [{ id: "a", name: "A", orderindex: 0 }] },
    },
    {
      id: "etiquetas",
      name: "Etiquetas",
      type: "labels",
      required: true,
      type_config: { options: [{ id: "b", label: "B" }] },
    },
    ...["date", "checkbox", "currency", "url", "email", "phone"].map((type) => ({
      id: type,
      name: type,
      type,
      required: true,
    })),
  ];
  const valores = [
    { id: "escolha", value: "a" },
    { id: "etiquetas", value: ["b"] },
    { id: "date", value: 1773748800000 },
    { id: "checkbox", value: false },
    { id: "currency", value: 12.34 },
    { id: "url", value: "https://exemplo.invalid" },
    { id: "email", value: "pessoa@exemplo.invalid" },
    { id: "phone", value: "+55 11 5555-0101" },
  ];
  const { p, conexao } = await cena({ camposObrigatorios: { lista: campos } });
  const catalogo = (await p.consulta("catalogoClickUp", { conexao })).corpo.data;
  const lista = catalogo.itens.find((item: { kind: string }) => item.kind === "list");
  const id = ambiente.novoId();
  const proposta = await p.comando("proporCriacaoClickUp", {
    entity_id: id,
    changes: {
      list_id: { next: lista.id },
      title: { next: "Criação sintética" },
      description: { next: "" },
      assignees: { next: [] },
      due_on: { next: null },
      fields: {
        next: valores.map((v) => ({
          ...v,
          name: campos.find((c) => c.id === v.id)?.name,
          ...(v.id === "escolha" ? { label: "A" } : v.id === "etiquetas" ? { label: ["B"] } : {}),
        })),
      },
    },
  });
  expect(proposta.corpo.receipt.result).toBe("applied");
  const antes = simulado.publicacoes.length;
  await confirmar(p, id);
  await executarFila();
  expect((await detalhe(p, id)).status).toBe("done");
  expect(simulado.publicacoes).toHaveLength(antes + 1);
  expect(simulado.publicacoes.at(-1)?.corpo.custom_fields).toEqual(valores);
});

it.each(["confirmed", "executing", "uncertain", "manual_review"] as const)(
  "desconectar limpa a proposta real da tarefa em %s e permite encerrar a dúvida",
  async (estado) => {
    const { p, conexao, conferir, propor } = await cena();
    await conferir();
    const novaDescricao = "Descrição nova sintética com Pessoa Exemplo";
    const { id, recibo } = await propor({
      status: "complete",
      due_on: "2026-03-22",
      description: novaDescricao,
    });
    expect(recibo.result).toBe("applied");
    await confirmar(p, id);
    if (estado !== "confirmed") {
      await ambiente.comoAdmin(
        "UPDATE external_operations SET status='executing', called_at=now(), effect_until=now() WHERE owner_id=$1 AND id=$2",
        [p.titular, id],
      );
      if (estado !== "executing") {
        await ambiente.comoAdmin(
          "UPDATE external_operations SET status='uncertain', uncertain_at=now(), next_check_at=now() WHERE owner_id=$1 AND id=$2",
          [p.titular, id],
        );
        if (estado === "manual_review")
          await ambiente.comoAdmin(
            "UPDATE external_operations SET status='manual_review' WHERE owner_id=$1 AND id=$2",
            [p.titular, id],
          );
      }
    }
    const antes = await ambiente.comoAdmin<{
      revision: number;
      content: { changes: { field: string }[] };
    }>("SELECT revision, content FROM external_operations WHERE owner_id=$1 AND id=$2", [
      p.titular,
      id,
    ]);
    expect(antes[0]?.content.changes.map((item) => item.field)).toEqual([
      "situacao",
      "prazo",
      "descricao",
    ]);
    expect(JSON.stringify(antes)).toContain(JSON.stringify(FORMATADA).slice(1, -1));
    expect(JSON.stringify(antes)).toContain(novaDescricao);
    await expect(
      ambiente.comoAdmin(
        `UPDATE external_operations SET content = jsonb_set(content, '{title}', '"Título indevido"') WHERE owner_id=$1 AND id=$2`,
        [p.titular, id],
      ),
    ).rejects.toMatchObject({ constraint: "external_operations_transition" });
    const outra = await ambiente.pessoa();
    await aceitar(ambiente.banco, outra.titular, { privacidade: 1, termos: 1 });
    const [real] = await ambiente.comoAdmin<{ content: Proposta["conteudo"] }>(
      "SELECT content FROM external_operations WHERE owner_id=$1 AND id=$2",
      [p.titular, id],
    );
    if (!real) throw new Error("Faltou a proposta real da tarefa.");
    const alheias = [ambiente.novoId(), ambiente.novoId()];
    for (const alheia of alheias) {
      await ambiente.banco.comoPessoa(outra.titular, (banco) =>
        operacoes.propor(
          { banco, titular: outra.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
          {
            id: alheia,
            tipo: "tarefa.alterar",
            provedor: "clickup",
            conta: conexao,
            conteudo: real.content,
          },
        ),
      );
      await confirmar(outra, alheia);
    }
    const emDuvida = alheias[1];
    if (!emDuvida) throw new Error("Faltou operação alheia em dúvida.");
    await ambiente.comoAdmin(
      "UPDATE external_operations SET status='executing', called_at=now(), effect_until=now() WHERE owner_id=$1 AND id=$2",
      [outra.titular, emDuvida],
    );
    await ambiente.comoAdmin(
      "UPDATE external_operations SET status='uncertain', uncertain_at=now(), next_check_at=now() WHERE owner_id=$1 AND id=$2",
      [outra.titular, emDuvida],
    );
    const antesAlheias = await ambiente.comoAdmin(
      "SELECT to_jsonb(o) AS linha FROM external_operations o WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id",
      [outra.titular, alheias],
    );
    const avisos: { id: string; situacao: string; contaDesligada?: boolean }[] = [];
    await ambiente.banco.comoPessoa(p.titular, (banco) =>
      apagarCopiaDaConexao({ banco, titular: p.titular }, conexao, async (_contexto, mudanca) => {
        avisos.push(mudanca);
      }),
    );
    const depoisAlheias = await ambiente.comoAdmin(
      "SELECT to_jsonb(o) AS linha FROM external_operations o WHERE owner_id=$1 AND id=ANY($2::uuid[]) ORDER BY id",
      [outra.titular, alheias],
    );
    expect(depoisAlheias).toEqual(antesAlheias);
    expect(avisos).toHaveLength(1);
    expect(avisos[0]).toMatchObject({
      id,
      situacao: estado === "confirmed" ? "canceled" : "manual_review",
    });
    const depois = await ambiente.comoAdmin<{
      linha: unknown;
      revision: number;
      status: string;
      content: unknown;
    }>(
      "SELECT to_jsonb(o) AS linha, revision, status, content FROM external_operations o WHERE owner_id=$1 AND id=$2",
      [p.titular, id],
    );
    const linha = depois[0];
    expect(JSON.stringify(linha?.linha)).not.toContain(JSON.stringify(FORMATADA).slice(1, -1));
    expect(JSON.stringify(linha?.linha)).not.toContain(novaDescricao);
    expect(linha?.revision).toBeGreaterThan(antes[0]?.revision ?? 0);
    if (estado === "confirmed") {
      expect(linha).toMatchObject({ status: "canceled", content: null });
    } else {
      expect(linha).toMatchObject({
        status: "manual_review",
        content: {
          title: "Tarefa indisponível",
          account: "Conta desligada",
          target: "",
          destination: "",
          changes: [],
          observed_version: null,
        },
      });
      await ambiente.comoAdmin(
        "UPDATE external_operations SET effect_until='2000-01-01T00:00:00Z' WHERE owner_id=$1 AND id=$2",
        [p.titular, id],
      );
      const vista = await detalhe(p, id);
      expect(vista.can_repropose).toBe(false);
      const tentativa = await p.comando("reproporOperacao", {
        entity_id: id,
        observed_version: vista.version,
        changes: { status: { seen: "manual_review", next: "proposed" } },
      });
      expect(tentativa.corpo.receipt).toMatchObject({ result: "rejected", code: "sem_permissao" });
      const encerrada = await p.comando("encerrarOperacao", {
        entity_id: id,
        observed_version: vista.version,
        changes: { status: { seen: "manual_review", next: "done" } },
      });
      expect(encerrada.corpo.receipt.result).toBe("applied");
    }
  },
);

it("a conclusão de evento da Agenda chama o retorno extra antes do filtro do ClickUp", async () => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
  const id = ambiente.novoId();
  const conta = ambiente.novoId();
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    operacoes.propor(
      { banco, titular: pessoa.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() },
      {
        id,
        tipo: "agenda.editar",
        provedor: "agenda_sintetica",
        conta,
        conteudo: {
          service: "Google",
          title: "Evento sintético",
          action: "Alterar",
          account: "Conta sintética",
          target: "evento-sintetico",
          destination: "Agenda sintética",
          consequence: "Alteração sintética.",
          changes: [{ field: "title", before: "Antes", after: "Depois" }],
          undoable: true,
          observed_version: "v1",
        },
      },
    ),
  );
  await confirmar(pessoa, id);
  await executarFila();
  expect((await detalhe(pessoa, id)).status).toBe("done");
  expect(conclusoesExtras.filter((item) => item.id === id)).toEqual([
    { id, tipo: "agenda.editar" },
  ]);
});
