/**
 * Sonda da segunda leitura do MC13-02: a releitura (rechecking). Para copiar em apps/web/tests/.
 * Escrita sem ser executada. [defeito]: deve cair em junta/leva-243. [guarda]: já deve passar.
 */
import type { Id } from "@app/base/identificadores";
import { criarClickupNoServidor } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import type { Contexto, Ler, ModuloDeclarado } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";

const TAREFA = "tarefa-sintetica";
const RESPONSAVEL = "Responsável sintético";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloDeclarado;
let modulos: ModuloDeclarado[];
const simulado = criarClickUpSimulado();
/** Ligado: a origem recebe a leitura da tarefa e não responde até o sinal abortar. */
let leituraTravada = false;
const transportar: typeof simulado.transportar = async (pedido) => {
  if (leituraTravada && pedido.method === "GET")
    return new Promise<Response>((_, recusar) => {
      pedido.signal.addEventListener("abort", () => recusar(pedido.signal.reason), { once: true });
    });
  return simulado.transportar(pedido);
};
type Dados = Parameters<typeof simulado.registrar>[1];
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
    transportar,
    chave: "chave-de-teste",
    ids,
    agora: () => ambiente.relogio.agora(),
    relogio: async () => ambiente.relogio.agora(),
    area: () => clickup,
  });
  clickup = criarClickupNoServidor(autorizadas, {
    portas,
    ids,
    transportar,
    alteracao: { operacoes: ligacao.operacoes, contaQueAltera: ligacao.contaQueAltera },
  });
  modulos = [clickup, ligacao.operacoes.modulo];
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, criarTarefasNoServidor(), ...modulos],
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

/** Uma conta do ClickUp autorizada a consultar e a alterar, com os dados sintéticos dela. */
async function conectar(p: Pessoa, dados: Dados) {
  const conexao = ambiente.novoId();
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  simulado.registrar(token, dados);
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
  return { conexao, token };
}

async function cena(camposObrigatorios?: Dados["camposObrigatorios"]) {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const dados: Dados = {
    workspace: "sintetico",
    identidade: "1",
    ...(camposObrigatorios && { camposObrigatorios }),
    spaces: [{ id: "espaco", name: "Aurora" }],
    folders: {},
    lists: { espaco: [{ id: "lista", name: "Campanha" }] },
    tasks: [
      {
        id: TAREFA,
        name: "Revisar os custos da campanha",
        space: { id: "espaco" },
        list: { id: "lista" },
        status: { status: "in progress", type: "custom" },
        date_updated: "100",
        assignees: [{ id: 1, username: RESPONSAVEL }],
        watchers: [],
      },
    ],
  };
  const { conexao, token } = await conectar(p, dados);
  await p.comando("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
  await executarFila();
  const itens = (await p.consulta("catalogoClickUp", { conexao })).corpo.data.itens as {
    id: string;
    kind: string;
    version: number;
  }[];
  const espaco = itens.find(({ kind }) => kind === "space");
  const lista = itens.find(({ kind }) => kind === "list")?.id as string;
  await p.comando("escolherListaClickUp", {
    entity_id: espaco?.id,
    observed_version: espaco?.version,
    changes: { selected: { seen: false, next: true } },
  });
  await p.comando("iniciarCargaClickUp", {
    changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
  });
  await executarFila();
  const [vinculo] = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM clickup_task_links WHERE owner_id = $1 AND external_id = $2",
    [p.titular, TAREFA],
  );
  return { p, conexao, token, dados, lista, tarefa: vinculo?.id as string };
}
type Cena = Awaited<ReturnType<typeof cena>>;

const detalhe = async (p: Pessoa, id: string) =>
  (await p.consulta("detalheDaOperacao", { id })).corpo.data;

/** As leituras de fora vão por POST. */
async function pessoasDoComentario({ p, tarefa }: Cena) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/pessoasComentarioClickUp`, {
      method: "POST",
      headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ tarefa }),
    }),
  );
  return ((await resposta.json()) as { data: { responsaveis: unknown; acompanhantes: unknown } })
    .data;
}

async function proporComentario(
  c: Cena,
  texto = "Comentário sintético",
  nomes?: { responsaveis: unknown; acompanhantes: unknown },
) {
  const pessoas = nomes ?? (await pessoasDoComentario(c));
  const id = ambiente.novoId();
  const resposta = await c.p.comando("proporComentarioClickUp", {
    entity_id: id,
    changes: {
      task_id: { next: c.tarefa },
      text: { next: texto },
      notify_all: { next: false },
      responsaveis_avisados: { next: pessoas.responsaveis },
      acompanhantes_avisados: { next: pessoas.acompanhantes },
    },
  });
  return { id, resultado: resposta.corpo.receipt.result as string };
}

async function confirmar(p: Pessoa, id: string) {
  const { version, seal } = await detalhe(p, id);
  const dados = {
    entity_id: id,
    observed_version: version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: seal, next: seal },
      expired: { seen: false, next: false },
    },
  };
  const resposta = await p.comando("confirmarOperacao", dados);
  expect(resposta.corpo.receipt.result).toBe("applied");
  return dados;
}

const relerNaOrigem = async (p: Pessoa, id: string) => {
  const { version, expired } = await detalhe(p, id);
  const resposta = await p.comando("conferirOperacaoDeNovo", {
    entity_id: id,
    observed_version: version,
    changes: { expired: { seen: expired, next: false } },
  });
  return resposta.corpo.receipt.result as string;
};

it("[defeito] a leitura que não responde antes do envio não vira dúvida", async () => {
  const c = await cena();
  const { id } = await proporComentario(c);
  await confirmar(c.p, id);
  const antes = simulado.publicacoes.length;
  leituraTravada = true;
  try {
    await executarFila();
  } finally {
    leituraTravada = false;
  }
  expect(simulado.publicacoes).toHaveLength(antes);
  expect((await detalhe(c.p, id)).status).toBe("proposed");
}, 150_000);

it("[defeito] se o trabalho da releitura morre, a pessoa pode conferir de novo", async () => {
  const c = await cena();
  const { id } = await proporComentario(c);
  expect(await relerNaOrigem(c.p, id)).toBe("applied");
  expect((await detalhe(c.p, id)).checking).toBe(true);
  // O trabalho acaba sem passar por `desistir`, como o cancelado e o apagado.
  await ambiente.comoAdmin(
    `UPDATE jobs SET status = 'canceled', finished_at = now(), version = version + 1
      WHERE owner_id = $1 AND kind = 'operacoes' AND entity_id = $2 AND status = 'pending'`,
    [c.p.titular, id],
  );
  expect((await detalhe(c.p, id)).checking).toBe(false);
  expect(await relerNaOrigem(c.p, id)).toBe("applied");
  await executarFila();
  const depois = await detalhe(c.p, id);
  expect(depois.checking).toBe(false);
  expect(depois.seal).toEqual(expect.any(String));
});

it("[guarda] durante a releitura nada se confirma, nada sai, e dá para cancelar", async () => {
  const c = await cena();
  const { id } = await proporComentario(c);
  const antes = simulado.publicacoes.length;
  await relerNaOrigem(c.p, id);
  await relerNaOrigem(c.p, id);
  const relendo = await detalhe(c.p, id);
  expect(relendo.seal).toBeNull();
  const vivos = await ambiente.comoAdmin(
    `SELECT id FROM jobs WHERE owner_id = $1 AND kind = 'operacoes' AND entity_id = $2
      AND status = 'pending'`,
    [c.p.titular, id],
  );
  expect(vivos).toHaveLength(1);
  const cancelada = await c.p.comando("cancelarOperacao", {
    entity_id: id,
    observed_version: relendo.version,
    changes: { status: { seen: "proposed", next: "canceled" } },
  });
  expect(cancelada.corpo.receipt.result).toBe("applied");
  await executarFila();
  expect((await detalhe(c.p, id)).status).toBe("canceled");
  expect(simulado.publicacoes).toHaveLength(antes);
});
