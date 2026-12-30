/**
 * Sonda da revisão do MC25-02 (7a3af72b, conferida sobre junta/leva-191). Copiar para
 * apps/web/tests/. `[defeito]` fica vermelho antes do conserto; `[guarda]` tem de ficar verde.
 */
import { criarPropostas, moduloDoAssistente } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarClickupNoServidor, origemDeTarefasClickUp } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarFinancasNoServidor } from "@app/financas/servidor";
import type { Contexto, Ler, ModuloDeclarado } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { ligarAgente } from "./agentes-apoio.ts";

const MINUTO = 60_000;
const TAREFA = "tarefa-sintetica";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloDeclarado;
let assistente: ModuloDeclarado;
let modulos: ModuloDeclarado[];
let daFila: ModuloDeclarado[];
let propostas: ReturnType<typeof criarPropostas>;
const desligados = new Set<string>();
const simulado = criarClickUpSimulado();
const tokens = new Map<Id, string>();
const ids = { novo: () => ambiente.novoId() };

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

beforeAll(async () => {
  const ligacao = ligarAlteracaoDoClickUp({
    banco: {
      comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho),
      lerComoPessoa: (titular, trabalho) => ambiente.banco.lerComoPessoa(titular, trabalho),
    },
    conexoes: portas,
    transportar: simulado.transportar,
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
  const tarefas = criarTarefasNoServidor([origemDeTarefasClickUp(autorizadas)]);
  const financas = criarFinancasNoServidor({ ids });
  const opcoes = {
    modulos: [tarefas, financas, clickup],
    ids,
    operacoes: ligacao.operacoes,
    desligado: async (modulo: string) => desligados.has(modulo),
  };
  propostas = criarPropostas(opcoes);
  assistente = moduloDoAssistente({ fontes: [], conexoes: [] }, opcoes);
  daFila = [clickup, ligacao.operacoes.modulo];
  modulos = [contaNoServidor, tarefas, financas, assistente, ...daFila];
  ambiente = await abrirAmbiente({ modulos, conta: contaNoServidor });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-de-teste",
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
afterAll(() => ambiente?.fechar());

const executarFila = () => criarExecutor({ ...ambiente.fontes, modulos: daFila }).executar();

const naPessoa = <T>(p: Pessoa, fazer: (contexto: Contexto) => Promise<T>) =>
  ambiente.banco.comoPessoa(p.titular, (banco) =>
    fazer({
      banco,
      titular: p.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
    }),
  );

async function propor(p: Pessoa, acao: string, entrada: Record<string, unknown>): Promise<string> {
  const feita = await naPessoa(p, (contexto) =>
    propostas.propor(contexto, {
      id: ambiente.novoId(),
      origem: { tipo: "assistente" },
      acao,
      entrada,
    }),
  );
  expect(feita).toMatchObject({ estado: "pendente" });
  return (feita as { id: string }).id;
}

const listar = async (p: Pessoa) =>
  (await p.consulta("propostasDoAssistente")).corpo.data.proposals as {
    id: string;
    version: number;
    state: string;
    seal: string | null;
    refusal: string | null;
    operation_id: string | null;
    summary: { campos: unknown[] } | null;
  }[];

async function ver(p: Pessoa, id: string) {
  const achada = (await listar(p)).find((item) => item.id === id);
  if (!achada) throw new Error("A proposta não aparece na lista.");
  return achada;
}

const envelopeDaConfirmacao = (p: Pessoa, id: string, version: number, seal: string | null) =>
  p.envelope("confirmarProposta", {
    entity_id: id,
    observed_version: version,
    changes: {
      status: { seen: "pendente", next: "confirmada" },
      seal: { seen: null, next: seal },
    },
  });

async function contaAPagar(p: Pessoa, vencimento: string) {
  const id = ambiente.novoId();
  const criada = await p.comando("criarContaAPagar", {
    entity_id: id,
    changes: {
      name: { next: "Internet" },
      amount_cents: { next: 12_990 },
      due_on: { next: vencimento },
      alert_time: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  return id;
}

const pagamentosDe = async (p: Pessoa) =>
  (
    await ambiente.comoAdmin<{ bill_id: string }>(
      "SELECT bill_id FROM bill_payments WHERE owner_id = $1 AND undone_at IS NULL",
      [p.titular],
    )
  ).map((linha) => linha.bill_id);

/** Uma pessoa com o ClickUp ligado, uma tarefa carregada e relida há pouco. */
async function comClickUp() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const conexao = ambiente.novoId();
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  simulado.registrar(token, {
    workspace: "sintetico",
    identidade: "minha",
    spaces: [{ id: "espaco", name: "Aurora" }],
    folders: {},
    lists: { espaco: [{ id: "lista", name: "Campanha" }] },
    tasks: [
      {
        id: TAREFA,
        name: "Revisar os custos da campanha",
        description: "Conferir cada linha",
        markdown_description: "Conferir cada linha",
        space: { id: "espaco" },
        list: { id: "lista" },
        status: { status: "in progress", type: "custom" },
        date_updated: "100",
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
    for (const permission of ["consultar_tarefas", "alterar_tarefas"])
      await banco
        .insertInto("connection_permissions")
        .values({ owner_id: p.titular, connection_id: conexao, permission, version: 1 })
        .execute();
  });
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
  const tarefa = (await p.consulta("listaDeTarefas")).corpo.data.tarefas[0].id as string;
  const { version } = (await p.consulta("alteracaoClickUp", { tarefa })).corpo.data;
  const relida = await p.comando("conferirTarefaClickUp", {
    entity_id: tarefa,
    observed_version: version,
    changes: { check: { seen: null, next: { requested: true } } },
  });
  expect(relida.corpo.receipt.result).toBe("applied");
  await executarFila();
  return { p, tarefa };
}

/** O que a janela do ClickUp faz ao abrir: a proposta prepara a operação dela. */
async function preparar(p: Pessoa, id: string) {
  const { version, operation_id } = await ver(p, id);
  const operacao = ambiente.novoId();
  const resposta = await p.comando("prepararProposta", {
    entity_id: id,
    observed_version: version,
    changes: { operation_id: { seen: operation_id, next: operacao } },
  });
  return { operacao, recibo: resposta.corpo.receipt };
}

const operacaoDe = async (p: Pessoa, id: string) =>
  (await p.consulta("detalheDaOperacao", { id })).corpo.data as {
    version: number;
    seal: string;
    status: string;
  };

async function confirmarNaJanela(p: Pessoa, id: string, vista?: { version: number; seal: string }) {
  const { version, seal } = vista ?? (await operacaoDe(p, id));
  const resposta = await p.comando("confirmarOperacao", {
    entity_id: id,
    observed_version: version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: seal, next: seal },
      expired: { seen: false, next: false },
    },
  });
  return resposta.corpo.receipt;
}

// Pagamento.

it("[defeito] duas contas de mesmo nome e valor se distinguem pelo vencimento", async () => {
  const p = await ambiente.pessoa();
  // Como as ocorrências de uma conta que se repete: até 12 meses de contas abertas e iguais.
  const deste = await contaAPagar(p, "2026-03-20");
  const doOutro = await contaAPagar(p, "2026-04-20");
  const campos = async (conta: string) =>
    (
      await ver(
        p,
        await propor(p, "financas.registrar_pagamento", { conta, pago_em: "2026-03-15" }),
      )
    ).summary?.campos;
  const primeira = await campos(deste);
  const segunda = await campos(doOutro);
  expect(JSON.stringify(primeira)).toContain("2026-03-20");
  expect(JSON.stringify(segunda)).toContain("2026-04-20");
  expect(segunda).not.toEqual(primeira);
});

it("[defeito] mudar o vencimento depois de visto invalida a confirmação", async () => {
  const p = await ambiente.pessoa();
  const conta = await contaAPagar(p, "2026-03-20");
  const id = await propor(p, "financas.registrar_pagamento", { conta, pago_em: "2026-03-15" });
  const vista = await ver(p, id);
  const doMes = (await p.consulta("contasDoMes", { mes: "2026-03" })).corpo.data.contas;
  const mudada = await p.comando("editarContaAPagar", {
    entity_id: conta,
    observed_version: doMes[0].version,
    changes: { due_on: { seen: "2026-03-20", next: "2026-04-20" } },
  });
  expect(mudada.corpo.receipt.result).toBe("applied");
  const { corpo } = await p.enviar(envelopeDaConfirmacao(p, id, vista.version, vista.seal));
  expect(corpo.receipt.result).not.toBe("applied");
  expect(await pagamentosDe(p)).toEqual([]);
});

it("[guarda] clique duplo e resposta perdida dão uma baixa só", async () => {
  const p = await ambiente.pessoa();
  const conta = await contaAPagar(p, "2026-03-20");
  const id = await propor(p, "financas.registrar_pagamento", { conta, pago_em: "2026-03-15" });
  const { version, seal } = await ver(p, id);
  const primeiro = envelopeDaConfirmacao(p, id, version, seal);
  const juntos = await Promise.all([
    p.enviar(primeiro),
    p.enviar(envelopeDaConfirmacao(p, id, version, seal)),
  ]);
  for (const { corpo } of juntos) expect(corpo.receipt.result).toBe("applied");
  // A mesma operação de novo devolve o mesmo recibo.
  expect((await p.enviar(primeiro)).corpo.receipt).toEqual(juntos[0]?.corpo.receipt);
  expect(await pagamentosDe(p)).toEqual([conta]);
});

it("[guarda] módulo desligado depois da proposta impede a confirmação já vista", async () => {
  const p = await ambiente.pessoa();
  const conta = await contaAPagar(p, "2026-03-20");
  const id = await propor(p, "financas.registrar_pagamento", { conta, pago_em: "2026-03-15" });
  const { version, seal } = await ver(p, id);
  desligados.add("financas");
  try {
    expect(await ver(p, id)).toMatchObject({ seal: null, summary: null });
    const { corpo } = await p.enviar(envelopeDaConfirmacao(p, id, version, seal));
    expect(corpo.receipt).toMatchObject({ result: "rejected", code: "acao_indisponivel" });
  } finally {
    desligados.delete("financas");
  }
  expect(await pagamentosDe(p)).toEqual([]);
});

// Tarefa pessoal.

it("[guarda] desfazer não leva a tarefa que a pessoa já mudou", async () => {
  const p = await ambiente.pessoa();
  const id = await propor(p, "tarefas.criar", { titulo: "Enviar o relatório" });
  const { version, seal } = await ver(p, id);
  await p.enviar(envelopeDaConfirmacao(p, id, version, seal));
  const editada = await p.comando("editarTarefa", {
    entity_id: id,
    observed_version: 1,
    changes: { title: { seen: "Enviar o relatório", next: "Enviar o relatório de março" } },
  });
  expect(editada.corpo.receipt.result).toBe("applied");
  const desfeita = await p.comando("desfazerProposta", {
    entity_id: id,
    observed_version: (await ver(p, id)).version,
    changes: { status: { seen: "confirmada", next: "desfeita" } },
  });
  expect(desfeita.corpo.receipt).toMatchObject({ result: "rejected", code: "ja_mudou" });
  const titulos = (await p.consulta("listaDeTarefas")).corpo.data.tarefas.map(
    (tarefa: { title: string }) => tarefa.title,
  );
  expect(titulos).toEqual(["Enviar o relatório de março"]);
});

// Agente.

it("[defeito] o que o corte da senha nova cancelou não volta quando o agente reconecta", async () => {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const ligar = () => ligarAgente(ambiente, p, ["tarefas.propor"], { modulos, propostas });
  const pedir = await ligar();
  const feita = await pedir("tools/call", {
    name: "propor_tarefas_criar",
    arguments: { titulo: "De antes da senha nova" },
  });
  expect(feita.isError).toBe(false);
  // O mesmo corte que o gatilho da senha faz no banco.
  await ambiente.comoAdmin("SELECT identity.end_devices($1)", [p.titular]);
  expect((await listar(p)).map((item) => item.state)).toEqual(["cancelada"]);

  // Há um aparelho por agente em cada conta: a nova ligação reabre o mesmo.
  await ligar();
  expect((await listar(p)).map((item) => item.state)).toEqual(["cancelada"]);
});

// ClickUp.

it("[guarda] a externa só sai pela janela, uma vez, e a operação largada não confirma", async () => {
  const { p, tarefa } = await comClickUp();
  const antes = simulado.escritas.length;
  const id = await propor(p, "clickup.concluir", { tarefa });
  const { version, seal } = await ver(p, id);
  const direta = await p.enviar(envelopeDaConfirmacao(p, id, version, seal));
  expect(direta.corpo.receipt).toMatchObject({ result: "rejected", code: "janela_da_origem" });

  const primeira = await preparar(p, id);
  expect(primeira.recibo.result).toBe("applied");
  const vista = await operacaoDe(p, primeira.operacao);
  // Outra janela prepara de novo: a operação de antes é cancelada.
  const segunda = await preparar(p, id);
  expect(segunda.recibo.result).toBe("applied");
  expect((await confirmarNaJanela(p, primeira.operacao, vista)).result).not.toBe("applied");
  await executarFila();
  expect(simulado.escritas).toHaveLength(antes);

  const daSegunda = await operacaoDe(p, segunda.operacao);
  expect((await confirmarNaJanela(p, segunda.operacao, daSegunda)).result).toBe("applied");
  await confirmarNaJanela(p, segunda.operacao, daSegunda);
  await executarFila();
  await executarFila();
  expect(simulado.escritas).toHaveLength(antes + 1);
  expect((await ver(p, id)).state).toBe("confirmada");
  expect((await preparar(p, id)).recibo.result).toBe("rejected");
});

it("[guarda] outra conta não prepara a proposta externa", async () => {
  const { p, tarefa } = await comClickUp();
  const outra = await ambiente.pessoa();
  const id = await propor(p, "clickup.concluir", { tarefa });
  const alheia = await outra.comando("prepararProposta", {
    entity_id: id,
    observed_version: 1,
    changes: { operation_id: { seen: null, next: ambiente.novoId() } },
  });
  const ausente = await outra.comando("prepararProposta", {
    entity_id: ambiente.novoId(),
    observed_version: 1,
    changes: { operation_id: { seen: null, next: ambiente.novoId() } },
  });
  expect(alheia.status).toBe(ausente.status);
  expect(ausente.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(alheia.corpo.receipt).toMatchObject({
    result: "rejected",
    code: ausente.corpo.receipt.code,
  });
  expect((await ver(p, id)).operation_id).toBeNull();
});

it("[defeito] recusada pelo ClickUp, a proposta não aparece como feita", async () => {
  const { p, tarefa } = await comClickUp();
  const id = await propor(p, "clickup.concluir", { tarefa });
  const { operacao } = await preparar(p, id);
  simulado.falhar("sem_permissao");
  expect((await confirmarNaJanela(p, operacao)).result).toBe("applied");
  await executarFila();
  expect((await operacaoDe(p, operacao)).status).toBe("refused");
  expect((await ver(p, id)).state).not.toBe("confirmada");
});

it("[defeito] a externa feita sai como feita na cópia da conta", async () => {
  const { p, tarefa } = await comClickUp();
  const id = await propor(p, "clickup.concluir", { tarefa });
  const { operacao } = await preparar(p, id);
  await confirmarNaJanela(p, operacao);
  await executarFila();
  expect((await operacaoDe(p, operacao)).status).toBe("done");
  const { dadosDaConta } = assistente;
  if (!dadosDaConta || !("exportar" in dadosDaConta) || !dadosDaConta.exportar)
    throw new Error("Assistente sem exportação.");
  const { exportar } = dadosDaConta;
  const copia = (await naPessoa(p, (contexto) => exportar(contexto))) as {
    propostas: { state: string }[];
  };
  expect(copia.propostas.map((linha) => linha.state)).toEqual(["confirmada"]);
});

it("[defeito] cem externas já feitas não escondem a proposta nova", async () => {
  const { p, tarefa } = await comClickUp();
  const id = await propor(p, "clickup.concluir", { tarefa });
  const { operacao } = await preparar(p, id);
  await confirmarNaJanela(p, operacao);
  await executarFila();
  expect((await operacaoDe(p, operacao)).status).toBe("done");
  // Cópias da linha como o produto a deixou depois de feita, sem supor em que estado ela fica.
  await ambiente.comoAdmin(
    `INSERT INTO assistant_proposals
     SELECT (jsonb_populate_record(a, jsonb_build_object('id', gen_random_uuid()))).*
       FROM assistant_proposals a, generate_series(1, 99)
      WHERE a.owner_id = $1 AND a.id = $2`,
    [p.titular, id],
  );
  ambiente.relogio.avancar(MINUTO);
  const nova = await propor(p, "tarefas.criar", { titulo: "A que espera de verdade" });
  expect((await listar(p)).map((item) => item.id)).toContain(nova);
});

it("[defeito] a que ficou para conferir à mão não aparece como feita", async () => {
  const { p, tarefa } = await comClickUp();
  const id = await propor(p, "clickup.concluir", { tarefa });
  const { operacao } = await preparar(p, id);
  simulado.falhar("nao_grava_sem_responder");
  await confirmarNaJanela(p, operacao);
  await executarFila();
  for (const minutos of [1, 5, 15, 60]) {
    ambiente.relogio.avancar(minutos * MINUTO);
    await executarFila();
  }
  expect((await operacaoDe(p, operacao)).status).toBe("manual_review");
  expect((await ver(p, id)).state).not.toBe("confirmada");
});
