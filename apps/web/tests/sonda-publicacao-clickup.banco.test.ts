/**
 * Sonda da revisão do MC13-02 (para copiar em apps/web/tests/). Escrita sem ser executada.
 * [defeito]: cai em junta/leva-212 e passa com o conserto. [guarda]: já deve passar e continuar passando.
 */
import type { Id } from "@app/base/identificadores";
import { fuso, instante, paredeDe } from "@app/base/tempo";
import { apagarCopiaDaConexao, criarClickupNoServidor } from "@app/clickup/servidor";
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

const MINUTO = 60_000;
const TAREFA = "tarefa-sintetica";
const RESPONSAVEL = "Responsável sintético";
const VALOR_DA_OPCAO = "alta";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloDeclarado;
let modulos: ModuloDeclarado[];
const simulado = criarClickUpSimulado();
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

async function proporCriacao(
  c: Cena,
  { fields = [], due_on = null }: { fields?: unknown[]; due_on?: string | null } = {},
) {
  const id = ambiente.novoId();
  const resposta = await c.p.comando("proporCriacaoClickUp", {
    entity_id: id,
    changes: {
      list_id: { next: c.lista },
      title: { next: "Criação sintética" },
      description: { next: "" },
      assignees: { next: [] },
      due_on: { next: due_on },
      fields: { next: fields },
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

async function perderResposta(c: Cena) {
  const { id, resultado } = await proporComentario(c);
  expect(resultado).toBe("applied");
  await confirmar(c.p, id);
  simulado.falhar("nao_grava_sem_responder");
  await executarFila();
  return id;
}

const NADA_SAIU = ["proposed", "refused", "canceled"];

it("[defeito] o limite de uso do comentário volta à pessoa, e não vira dúvida", async () => {
  const c = await cena();
  const { id } = await proporComentario(c);
  await confirmar(c.p, id);
  // 429: a origem disse que não gravou. O conector lança, e a operação fica incerta.
  simulado.falhar("limite_de_uso");
  await executarFila();
  expect(simulado.comentarios(c.token, TAREFA)).toHaveLength(0);
  expect(await detalhe(c.p, id)).toMatchObject({ status: "proposed", reason: "rate_limited" });
});

it("[defeito] a leitura da lista que falha antes do envio não vira resultado em dúvida", async () => {
  const c = await cena();
  const { id } = await proporCriacao(c);
  await confirmar(c.p, id);
  const antes = simulado.publicacoes.length;
  simulado.limitarProxima(c.token, 60);
  await executarFila();
  expect(simulado.publicacoes).toHaveLength(antes);
  expect(NADA_SAIU).toContain((await detalhe(c.p, id)).status);
});

it("[defeito] a lista que ganhou campo obrigatório recusa sem deixar dúvida", async () => {
  const c = await cena();
  const { id } = await proporCriacao(c);
  simulado.registrar(c.token, {
    ...c.dados,
    camposObrigatorios: {
      lista: [{ id: "novo", name: "Centro de custo", type: "short_text", required: true }],
    },
  });
  await confirmar(c.p, id);
  const antes = simulado.publicacoes.length;
  await executarFila();
  expect(simulado.publicacoes).toHaveLength(antes);
  expect(NADA_SAIU).toContain((await detalhe(c.p, id)).status);
});

it("[defeito] opção reordenada na origem não faz sair outra no lugar da confirmada", async () => {
  const campo = (options: { id: string; name: string; orderindex: number }[]) => ({
    lista: [
      {
        id: "prioridade",
        name: "Prioridade",
        type: "drop_down",
        required: true,
        type_config: { options },
      },
    ],
  });
  const c = await cena(
    campo([
      { id: "alta", name: "Alta", orderindex: 0 },
      { id: "baixa", name: "Baixa", orderindex: 1 },
    ]),
  );
  const { id, resultado } = await proporCriacao(c, {
    fields: [{ id: "prioridade", name: "Prioridade", value: VALOR_DA_OPCAO, label: "Alta" }],
  });
  expect(resultado).toBe("applied");
  const depois = [
    { id: "baixa", name: "Baixa", orderindex: 0 },
    { id: "alta", name: "Alta", orderindex: 1 },
  ];
  simulado.registrar(c.token, { ...c.dados, camposObrigatorios: campo(depois) });
  await confirmar(c.p, id);
  const antes = simulado.publicacoes.length;
  await executarFila();
  const enviados = simulado.publicacoes.slice(antes);
  for (const { corpo } of enviados) {
    const [valor] = corpo.custom_fields as { value: unknown }[];
    const chegou = depois.find((o) => o.id === valor?.value || o.orderindex === valor?.value);
    expect(chegou?.name).toBe("Alta");
  }
});

it("[defeito] quem passou a acompanhar a tarefa depois da leitura não é avisado sem aparecer", async () => {
  const c = await cena();
  const { id } = await proporComentario(c);
  const avisados = (await detalhe(c.p, id)).content.changes.find(
    (item: { field: string }) => item.field === "avisados",
  );
  expect(JSON.parse(avisados.after)).toEqual({ responsaveis: [RESPONSAVEL], acompanhantes: [] });
  const naOrigem = simulado.ler(c.token, TAREFA);
  if (!naOrigem) throw new Error("Falta a tarefa sintética.");
  naOrigem.watchers = [{ id: 9, username: "Cliente sintético" }];
  await confirmar(c.p, id);
  await executarFila();
  expect(simulado.comentarios(c.token, TAREFA)).toHaveLength(0);
  const revisao = await detalhe(c.p, id);
  expect(revisao.status).toBe("proposed");
  expect(revisao.reason).toBe("version_changed");
  const anterior = revisao.content.changes.find(
    (item: { field: string }) => item.field === "avisados",
  );
  expect(JSON.parse(anterior.after).acompanhantes).toEqual(["Cliente sintético"]);
  naOrigem.watchers = [{ id: 10, username: "Outra pessoa sintética" }];
  const atual = await detalhe(c.p, id);
  expect(atual.expired).toBe(false);
  const pedido = await c.p.comando("conferirOperacaoDeNovo", {
    entity_id: id,
    observed_version: atual.version,
    changes: { expired: { seen: false, next: false } },
  });
  expect(pedido.corpo.receipt.result).toBe("applied");
  expect((await detalhe(c.p, id)).checking).toBe(true);
  await executarFila();
  const nova = await detalhe(c.p, id);
  const nomes = nova.content.changes.find((item: { field: string }) => item.field === "avisados");
  expect(JSON.parse(nomes.after).acompanhantes).toEqual(["Outra pessoa sintética"]);
  expect(JSON.parse(nomes.previous).acompanhantes).toEqual(["Cliente sintético"]);
  expect(simulado.comentarios(c.token, TAREFA)).toHaveLength(0);
});

it("[defeito] o prazo da criação vai ao meio do dia da pessoa (ADR 0109)", async () => {
  const c = await cena();
  const { id } = await proporCriacao(c, { due_on: "2026-03-20" });
  await confirmar(c.p, id);
  await executarFila();
  const enviado = Number(simulado.publicacoes.at(-1)?.corpo.due_date);
  expect(
    paredeDe(instante(new Date(enviado).toISOString()), fuso("America/Sao_Paulo")).slice(0, 16),
  ).toBe("2026-03-20T12:00");
});

it("[defeito] o comentário em dúvida numa conta segura a mesma tarefa pela outra conta", async () => {
  const c = await cena();
  const outra = await conectar(c.p, c.dados);
  await ambiente.comoAdmin(
    `INSERT INTO clickup_task_access (owner_id, task_id, connection_id, content)
     SELECT owner_id, task_id, $3::uuid, content FROM clickup_task_access
     WHERE owner_id = $1 AND task_id = $2 AND connection_id = $4`,
    [c.p.titular, c.tarefa, outra.conexao, c.conexao],
  );
  // Com as duas valendo, a escolha da conta não tem ordem: aqui só a primeira pode propor.
  const permissao = "DELETE FROM connection_permissions WHERE owner_id = $1 AND connection_id = $2";
  await ambiente.comoAdmin(permissao, [c.p.titular, outra.conexao]);
  const id = await perderResposta(c);
  await ambiente.comoAdmin(
    `INSERT INTO connection_permissions (owner_id, connection_id, permission, version)
     SELECT owner_id, $3::uuid, permission, 1 FROM connection_permissions
     WHERE owner_id = $1 AND connection_id = $2`,
    [c.p.titular, c.conexao, outra.conexao],
  );
  await ambiente.comoAdmin(permissao, [c.p.titular, c.conexao]);
  const pendente = await c.p.consulta("pendentePublicacaoClickUp", {
    tipo: "comentario",
    alvo: c.tarefa,
  });
  expect(pendente.corpo.data.operacao).toBe(id);
  expect((await proporComentario(c)).resultado).toBe("rejected");
});

it("[defeito] desconectar a conta não deixa nomes de terceiros na operação em dúvida", async () => {
  const c = await cena();
  const id = await perderResposta(c);
  for (const minutos of [1, 5, 15, 60]) {
    ambiente.relogio.avancar(minutos * MINUTO);
    await executarFila();
  }
  expect((await detalhe(c.p, id)).status).toBe("manual_review");
  // Se o conserto ficar na desconexão, e não na porta da cópia, chame por ela aqui.
  await ambiente.banco.comoPessoa(c.p.titular, (banco) =>
    apagarCopiaDaConexao({ banco, titular: c.p.titular }, c.conexao),
  );
  const linhas = await ambiente.comoAdmin(
    "SELECT content FROM external_operations WHERE owner_id = $1 AND id = $2",
    [c.p.titular, id],
  );
  expect(JSON.stringify(linhas)).not.toContain(RESPONSAVEL);
  expect(JSON.stringify(linhas)).toContain("Comentário sintético");
});

it("[guarda] só propor não envia, e confirmar em duas abas envia uma vez", async () => {
  const c = await cena();
  const antes = simulado.publicacoes.length;
  const { id } = await proporComentario(c);
  await executarFila();
  expect(simulado.publicacoes).toHaveLength(antes);
  const dados = await confirmar(c.p, id);
  const segunda = await c.p.comando("confirmarOperacao", dados);
  expect(segunda.corpo.receipt.result).not.toBe("applied");
  await executarFila();
  await executarFila();
  expect(simulado.publicacoes).toHaveLength(antes + 1);
  expect((await detalhe(c.p, id)).status).toBe("done");
});

it("[guarda] resposta perdida não repete nem deixa propor outro enquanto há dúvida", async () => {
  const c = await cena();
  const antes = simulado.publicacoes.length;
  await perderResposta(c);
  expect((await proporComentario(c)).resultado).toBe("rejected");
  for (const minutos of [1, 5, 15, 60]) {
    ambiente.relogio.avancar(minutos * MINUTO);
    await executarFila();
  }
  expect(simulado.publicacoes).toHaveLength(antes + 1);
});

it("[guarda] a permissão retirada depois de confirmar impede o envio", async () => {
  const c = await cena();
  const { id } = await proporComentario(c);
  await confirmar(c.p, id);
  await ambiente.comoAdmin(
    `DELETE FROM connection_permissions
     WHERE owner_id = $1 AND connection_id = $2 AND permission = 'alterar_tarefas'`,
    [c.p.titular, c.conexao],
  );
  const antes = simulado.publicacoes.length;
  await executarFila();
  expect(simulado.publicacoes).toHaveLength(antes);
  expect((await detalhe(c.p, id)).status).toBe("refused");
});

it("[guarda] A não alcança a tarefa, a lista, a anotação nem a operação de B", async () => {
  const a = await cena();
  const b = await cena();
  await b.p.comando("salvarAnotacaoClickUp", {
    entity_id: b.tarefa,
    observed_version: 1,
    changes: { text: { seen: "", next: "Anotação de B" } },
  });
  const { id } = await proporComentario(b);
  const semNomes = { responsaveis: null, acompanhantes: null };
  expect((await proporComentario({ ...b, p: a.p }, "De A", semNomes)).resultado).toBe("rejected");
  expect((await proporCriacao({ ...a, lista: b.lista })).resultado).toBe("rejected");
  expect((await a.p.consulta("anotacaoClickUp", { tarefa: b.tarefa })).status).toBe(404);
  expect((await a.p.consulta("detalheDaOperacao", { id })).status).toBe(404);
});

it("[guarda] a anotação particular não sai, nem junto de um comentário", async () => {
  const c = await cena();
  const particular = "Só minha, sintética";
  const antes = { p: simulado.publicacoes.length, e: simulado.escritas.length };
  const recibo = await c.p.comando("salvarAnotacaoClickUp", {
    entity_id: c.tarefa,
    observed_version: 1,
    changes: { text: { seen: "", next: particular } },
  });
  expect(recibo.corpo.receipt.result).toBe("applied");
  await executarFila();
  expect(simulado.publicacoes).toHaveLength(antes.p);
  const { id } = await proporComentario(c, "Texto publicado");
  await confirmar(c.p, id);
  await executarFila();
  expect(simulado.escritas).toHaveLength(antes.e);
  expect(JSON.stringify(simulado.publicacoes.slice(antes.p))).not.toContain(particular);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(particular);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(RESPONSAVEL);
});

it("a única publicação da própria pessoa depois do envio é reconhecida sem repetir", async () => {
  const c = await cena();
  const diferenca = Date.parse(ambiente.relogio.agora()) - simulado.relogio();
  if (diferenca > 0) simulado.passarTempo(diferenca);
  const { id } = await proporComentario(c);
  await confirmar(c.p, id);
  simulado.falhar("grava_sem_responder");
  const antes = simulado.publicacoes.length;
  await executarFila();
  ambiente.relogio.avancar(MINUTO);
  await executarFila();
  expect((await detalhe(c.p, id)).status).toBe("done");
  expect(simulado.publicacoes).toHaveLength(antes + 1);
});

it("desconectar cancela a proposta da conexão sem apagar a de outra conta", async () => {
  const a = await cena();
  const b = await cena();
  const propostaA = await proporComentario(a);
  const propostaB = await proporComentario(b);
  await ambiente.banco.comoPessoa(a.p.titular, (banco) =>
    apagarCopiaDaConexao({ banco, titular: a.p.titular }, a.conexao),
  );
  expect((await detalhe(a.p, propostaA.id)).status).toBe("canceled");
  expect((await detalhe(b.p, propostaB.id)).status).toBe("proposed");
  expect(JSON.stringify(await detalhe(b.p, propostaB.id))).toContain(RESPONSAVEL);
});

it("a retirada dos nomes invalida a revisão sem permitir adulterar o restante", async () => {
  const c = await cena();
  const { id } = await proporComentario(c, "Texto a preservar");
  await confirmar(c.p, id);
  const antes = await ambiente.comoAdmin<{ revision: number }>(
    "SELECT revision FROM external_operations WHERE owner_id = $1 AND id = $2",
    [c.p.titular, id],
  );
  await expect(
    ambiente.comoAdmin(
      `UPDATE external_operations SET content = jsonb_set(content, '{title}', to_jsonb('Título adulterado'::text))
     WHERE owner_id = $1 AND id = $2`,
      [c.p.titular, id],
    ),
  ).rejects.toThrow();
  await ambiente.banco.comoPessoa(c.p.titular, (banco) =>
    apagarCopiaDaConexao({ banco, titular: c.p.titular }, c.conexao),
  );
  const depois = await ambiente.comoAdmin<{ revision: number; content: unknown }>(
    "SELECT revision, content FROM external_operations WHERE owner_id = $1 AND id = $2",
    [c.p.titular, id],
  );
  expect(depois[0]?.revision).toBe((antes[0]?.revision ?? 0) + 1);
  expect(JSON.stringify(depois[0]?.content)).toContain("Texto a preservar");
  expect(JSON.stringify(depois[0]?.content)).not.toContain(RESPONSAVEL);
});
