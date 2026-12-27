import { criarPropostas } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { criarClickupNoServidor, origemDeTarefasClickUp } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto, Ler, ModuloDeclarado } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { ligarAgente } from "./agentes-apoio.ts";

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
  const origem = origemDeTarefasClickUp(autorizadas, (conta, consulta) =>
    ambiente.banco.lerComoPessoa(conta.titular, (banco) => consulta({ ...conta, banco })),
  );
  modulos = [clickup, ligacao.operacoes.modulo];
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
    identidade: "minha",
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
  async function propor(mudanca: Record<string, string>) {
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
const escritasEm = (token: string) => simulado.ler(token, TAREFA);

it("o agente de fora vê a tarefa do ClickUp e propõe concluí-la, sem escrever lá", async () => {
  const { p, tarefa, token } = await cena();
  const registro = [contaNoServidor, criarTarefasNoServidor(), ...modulos];
  const ligar = (pessoa: Pessoa) =>
    ligarAgente(ambiente, pessoa, ["clickup.ler", "externo.propor"], {
      modulos: registro,
      propostas: criarPropostas({ modulos: registro, operacoes }),
    });
  const pedir = await ligar(p);
  const nomes = (await pedir("tools/list")).tools.map(({ name }: { name: string }) => name);
  expect(nomes).toEqual(["clickup_tarefas_listar", "propor_clickup_concluir"]);
  const lidas = await pedir("tools/call", { name: "clickup_tarefas_listar", arguments: {} });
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
    { id: "escolha", value: 0 },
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
      fields: { next: valores },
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
