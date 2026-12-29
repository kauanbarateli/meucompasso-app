/**
 * Entre contas com o ClickUp ligado: os pedidos que só existem com o provedor. As duas contas têm
 * o ClickUp conectado, para a recusa de B não vir só de falta de conexão. Só dados sintéticos.
 */
import { criarPropostas } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { criarClickupNoServidor, origemDeTarefasClickUp } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar } from "@app/conta/servidor";
import type { Contexto, Ler, ModuloNoServidor } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { identificadoresEm, linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";
import { ligarAgente } from "./agentes-apoio.ts";

const SEGREDO = "Zircônio sintético somente de A";
const TAREFA = "tarefa-sintetica";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloNoServidor;
let modulos: ModuloNoServidor[];
let operacoes: ReturnType<typeof ligarAlteracaoDoClickUp>["operacoes"];
let tabelas: string[];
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
    portasDaCarga: portas,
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
  operacoes = ligacao.operacoes;
  const origem = origemDeTarefasClickUp(autorizadas, operacoes);
  // O registro do produto, com as três peças que mudam quando há provedor.
  const trocas: Record<string, ModuloNoServidor> = {
    clickup,
    operacoes: operacoes.modulo,
    tarefas: criarTarefasNoServidor([origem]),
  };
  modulos = MODULOS.map((modulo) => trocas[modulo.id] ?? modulo);
  ambiente = await abrirAmbiente({ modulos, conta: CONTA });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: CONTA,
    provedores: [],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
  tabelas = await tabelasComTitular(ambiente);
});
afterAll(() => ambiente?.fechar());

const executarFila = () => criarExecutor({ ...ambiente.fontes, modulos }).executar();

type ItemDoCatalogo = {
  id: string;
  kind: string;
  name: string;
  version: number;
  selected: boolean;
};

/** Uma conta com o ClickUp ligado e uma tarefa trazida; `marca` entra em todo nome da origem. */
async function cena(marca: string) {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const conexao = ambiente.novoId();
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  simulado.registrar(token, {
    workspace: "sintetico",
    identidade: "1",
    membrosDoEspaco: [{ id: 1, username: `${marca}: pessoa` }],
    spaces: [{ id: "espaco", name: `${marca}: espaço` }],
    folders: {},
    lists: { espaco: [{ id: "lista", name: `${marca}: lista` }] },
    tasks: [
      {
        id: TAREFA,
        name: `${marca}: tarefa`,
        description: marca,
        markdown_description: marca,
        space: { id: "espaco" },
        list: { id: "lista" },
        status: { status: "in progress", type: "custom" },
        date_updated: "100",
        url: "https://app.clickup.com/t/tarefa-sintetica",
        assignees: [{ id: 1, username: `${marca}: pessoa` }],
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
  const catalogo = async () =>
    (await p.consulta("catalogoClickUp", { conexao })).corpo.data.itens as ItemDoCatalogo[];
  const aplicado = async (nome: string, dados: Record<string, unknown>) =>
    expect((await p.comando(nome, dados)).corpo.receipt, nome).toMatchObject({
      result: "applied",
    });

  await aplicado("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
  await executarFila();
  const espaco = (await catalogo()).find((item) => item.kind === "space") as ItemDoCatalogo;
  await aplicado("escolherListaClickUp", {
    entity_id: espaco.id,
    observed_version: espaco.version,
    changes: { selected: { seen: false, next: true } },
  });
  await aplicado("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  await executarFila();
  const tarefa = (await p.consulta("listaDeTarefas")).corpo.data.tarefas[0].id as string;
  const lista = (await catalogo()).find((item) => item.kind === "list") as ItemDoCatalogo;
  return { p, conexao, tarefa, lista: lista.id, espaco: espaco.id, catalogo };
}

const duasContas = async () => ({ a: await cena(SEGREDO), b: await cena("Aurora sintética") });

/** Nada de A na resposta, a não ser o identificador que a própria B mandou. */
function semNadaDeA(resposta: unknown, linhasDeA: Record<string, string[]>, enviado: unknown) {
  const texto = JSON.stringify(resposta);
  const pedido = JSON.stringify(enviado);
  expect(texto).not.toContain(SEGREDO);
  for (const id of new Set(identificadoresEm(JSON.stringify(linhasDeA))))
    if (!pedido.includes(id)) expect(texto).not.toContain(id);
}

/** B pede o alvo de A e um inexistente antes de A; depois a dona faz o mesmo pedido. */
async function provarComando(
  { a, b }: Awaited<ReturnType<typeof duasContas>>,
  nome: string,
  codigo: string,
  alvo: string,
  dados: (alvo: string) => Record<string, unknown>,
) {
  const antes = await linhasDe(ambiente, tabelas, a.p.titular);
  const alheio = await b.p.comando(nome, dados(alvo));
  const ausente = await b.p.comando(nome, dados(ambiente.novoId()));
  expect(alheio.status).toBe(ausente.status);
  expect(alheio.corpo.receipt, nome).toMatchObject({ result: "rejected", code: codigo });
  expect(ausente.corpo.receipt, nome).toMatchObject({ result: "rejected", code: codigo });
  semNadaDeA(alheio.corpo, antes, dados(alvo));
  expect(await linhasDe(ambiente, tabelas, a.p.titular)).toEqual(antes);
  const propria = await a.p.comando(nome, dados(alvo));
  expect(propria.corpo.receipt, nome).toMatchObject({ result: "applied" });
}

async function perguntar(pessoa: Pessoa, nome: string, corpo: Record<string, string>) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/${nome}`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(corpo),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

/** A consulta que vai ao ClickUp: para B, igual ao inexistente e sem pedido nenhum à origem. */
async function provarConsultaDeFora(
  { a, b }: Awaited<ReturnType<typeof duasContas>>,
  nome: string,
  campo: string,
  alvo: string,
) {
  const antes = await linhasDe(ambiente, tabelas, a.p.titular);
  const pedidos = simulado.quantidadeDePedidos();
  const alheio = await perguntar(b.p, nome, { [campo]: alvo });
  const ausente = await perguntar(b.p, nome, { [campo]: ambiente.novoId() });
  expect([alheio.status, alheio.corpo.error?.code]).toEqual([404, "nao_encontrado"]);
  expect([ausente.status, ausente.corpo.error?.code]).toEqual([404, "nao_encontrado"]);
  semNadaDeA(alheio.corpo, antes, { [campo]: alvo });
  expect(simulado.quantidadeDePedidos()).toBe(pedidos);
  expect(await linhasDe(ambiente, tabelas, a.p.titular)).toEqual(antes);
  const propria = await perguntar(a.p, nome, { [campo]: alvo });
  expect(propria.status).toBe(200);
  expect(JSON.stringify(propria.corpo.data)).toContain(SEGREDO);
}

it("iniciarCargaClickUp: B não inicia a carga da conexão de A", async () => {
  const contas = await duasContas();
  await provarComando(contas, "iniciarCargaClickUp", "sem_permissao", contas.a.conexao, (id) => ({
    changes: { connection_id: { next: id }, workspace_id: { next: "sintetico" } },
  }));
});

it("descobrirClickUp: B não descobre os espaços pela conexão de A", async () => {
  const contas = await duasContas();
  await provarComando(contas, "descobrirClickUp", "sem_permissao", contas.a.conexao, (id) => ({
    changes: { connection_id: { next: id } },
  }));
});

it("escolherListaClickUp: B não muda a escolha de A", async () => {
  const contas = await duasContas();
  const espaco = (await contas.a.catalogo()).find((item) => item.id === contas.a.espaco);
  await provarComando(contas, "escolherListaClickUp", "nao_encontrado", contas.a.espaco, (id) => ({
    entity_id: id,
    observed_version: espaco?.version,
    changes: { selected: { seen: true, next: false } },
  }));
});

it("agruparSituacaoClickUp: B não reagrupa a situação de A", async () => {
  const contas = await duasContas();
  const [situacao] = await ambiente.comoAdmin<{ id: string; version: number; grupo: string }>(
    `SELECT id, version, local_group AS grupo FROM clickup_status_groups
     WHERE owner_id = $1 ORDER BY id LIMIT 1`,
    [contas.a.p.titular],
  );
  if (!situacao) throw new Error("A carga não identificou situações.");
  await provarComando(contas, "agruparSituacaoClickUp", "nao_encontrado", situacao.id, (id) => ({
    entity_id: id,
    observed_version: situacao.version,
    changes: {
      local_group: { seen: situacao.grupo, next: situacao.grupo === "done" ? "open" : "done" },
    },
  }));
});

it("conferirTarefaClickUp: B não manda reler a tarefa de A", async () => {
  const contas = await duasContas();
  const lida = await contas.a.p.consulta("alteracaoClickUp", { tarefa: contas.a.tarefa });
  await provarComando(contas, "conferirTarefaClickUp", "nao_encontrado", contas.a.tarefa, (id) => ({
    entity_id: id,
    observed_version: lida.corpo.data.version,
    changes: { check: { seen: null, next: { requested: true } } },
  }));
});

it("proporCriacaoClickUp: B não propõe criar na lista de A", async () => {
  const contas = await duasContas();
  await provarComando(contas, "proporCriacaoClickUp", "sem_permissao", contas.a.lista, (id) => ({
    changes: {
      list_id: { next: id },
      title: { next: "Tarefa sintética nova" },
      description: { next: "" },
      assignees: { next: [] },
      due_on: { next: null },
      fields: { next: [] },
    },
  }));
});

it("destinosCriacaoClickUp: B vê só as próprias listas, e A as dela", async () => {
  const { a, b } = await duasContas();
  const antes = await linhasDe(ambiente, tabelas, a.p.titular);
  const alheio = await b.p.consulta("destinosCriacaoClickUp");
  expect(alheio.status).toBe(200);
  expect(alheio.corpo.data.listas.map((item: { id: string }) => item.id)).toEqual([b.lista]);
  semNadaDeA(alheio.corpo, antes, {});
  const proprio = await a.p.consulta("destinosCriacaoClickUp");
  expect(proprio.corpo.data.listas.map((item: { id: string }) => item.id)).toEqual([a.lista]);
  expect(JSON.stringify(proprio.corpo.data)).toContain(SEGREDO);
});

it("pessoasComentarioClickUp: B não lê quem a tarefa de A avisa", async () => {
  const contas = await duasContas();
  await provarConsultaDeFora(contas, "pessoasComentarioClickUp", "tarefa", contas.a.tarefa);
});

it("configuracaoCriacaoClickUp: B não lê a configuração da lista de A", async () => {
  const contas = await duasContas();
  await provarConsultaDeFora(contas, "configuracaoCriacaoClickUp", "lista", contas.a.lista);
});

it("catalogoClickUp: pela porta real, B recebe para a conexão de A o mesmo que para nenhuma", async () => {
  const { a, b } = await duasContas();
  const antes = await linhasDe(ambiente, tabelas, a.p.titular);
  const alheio = await b.p.consulta("catalogoClickUp", { conexao: a.conexao });
  const ausente = await b.p.consulta("catalogoClickUp", { conexao: ambiente.novoId() });
  expect(alheio.status).toBe(200);
  expect(ausente.status).toBe(200);
  expect(alheio.corpo.data).toEqual(ausente.corpo.data);
  expect(alheio.corpo.data.itens).toEqual([]);
  semNadaDeA(alheio.corpo, antes, { conexao: a.conexao });
  expect(await linhasDe(ambiente, tabelas, a.p.titular)).toEqual(antes);
  expect(JSON.stringify(await a.catalogo())).toContain(SEGREDO);
});

it("clickup.concluir: o agente de B não propõe concluir a tarefa de A", async () => {
  const { a, b } = await duasContas();
  const propostas = criarPropostas({ modulos, operacoes });
  const ligar = (pessoa: Pessoa) =>
    ligarAgente(ambiente, pessoa, ["clickup.ler", "externo.propor"], { modulos, propostas });
  const concluir = (pedir: Awaited<ReturnType<typeof ligar>>, tarefa: string) =>
    pedir("tools/call", { name: "propor_clickup_concluir", arguments: { tarefa } });
  const propostasDe = (titular: Id) =>
    ambiente.comoAdmin("SELECT action FROM assistant_proposals WHERE owner_id = $1", [titular]);

  const deB = await ligar(b.p);
  const antes = await linhasDe(ambiente, tabelas, a.p.titular);
  const alheia = await concluir(deB, a.tarefa);
  const ausente = await concluir(deB, ambiente.novoId());
  expect(alheia).toMatchObject({ isError: true, content: [{ text: "Tarefa não encontrada." }] });
  expect(alheia).toEqual(ausente);
  semNadaDeA(alheia, antes, {});
  expect(await propostasDe(b.p.titular)).toEqual([]);
  expect(await linhasDe(ambiente, tabelas, a.p.titular)).toEqual(antes);

  const propria = await concluir(await ligar(a.p), a.tarefa);
  expect(propria.isError).toBe(false);
  expect(await propostasDe(a.p.titular)).toEqual([{ action: "clickup.concluir" }]);
});
