/**
 * Desconectar o ClickUp com uma proposta do assistente esperando a confirmação (ADR 0127). Comando
 * de desconexão, provedor e operações de verdade; só o ClickUp é simulado.
 */
import { criarPropostas, moduloDoAssistente } from "@app/assistente/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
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
import { avisandoNaDesconexao, ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { provedoresSimulados } from "../servidor/provedores-simulados.ts";

const TAREFA = "tarefa-sintetica";
const TERCEIRO = "Terceira Pessoa Sintética";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
let clickup: ModuloDeclarado;
let daFila: ModuloDeclarado[];
let propostas: ReturnType<typeof criarPropostas>;
const simulado = criarClickUpSimulado();
const tokens = new Map<Id, string>();
const ids = { novo: () => ambiente.novoId() };
const relogio = { agora: () => ambiente.relogio.agora() };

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
    agora: relogio.agora,
    relogio: async () => ambiente.relogio.agora(),
    area: () => clickup,
  });
  clickup = criarClickupNoServidor(autorizadas, {
    portas,
    ids,
    transportar: simulado.transportar,
    alteracao: { operacoes: ligacao.operacoes, contaQueAltera: ligacao.contaQueAltera },
  });
  const tarefas = criarTarefasNoServidor([
    origemDeTarefasClickUp(autorizadas, (conta, consulta) =>
      ambiente.banco.lerComoPessoa(conta.titular, (banco) => consulta({ ...conta, banco })),
    ),
  ]);
  const opcoes = { modulos: [tarefas, clickup], ids, operacoes: ligacao.operacoes };
  propostas = criarPropostas(opcoes);
  const provedor = provedoresSimulados("http://localhost:3000").find(
    (p) => p.servico === "clickup",
  );
  if (!provedor) throw new Error("Sem o ClickUp simulado.");
  conexoes = criarConexoes({
    banco: { comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho) },
    conta: contaNoServidor,
    provedores: [
      avisandoNaDesconexao(
        provedor,
        (contexto, operacao) => ligacao.operacoes.avisarQuemPropos(contexto, operacao),
        (contexto) => propostas.encerrarSemOrigem({ fuso: fuso("UTC"), ...contexto }),
      ),
    ],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-de-teste",
    relogio,
    ids,
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
  daFila = [clickup, ligacao.operacoes.modulo];
  ambiente = await abrirAmbiente({
    modulos: [
      contaNoServidor,
      tarefas,
      moduloDoAssistente({ fontes: [], conexoes: [] }, opcoes),
      conexoes.modulo,
      ...daFila,
    ],
    conta: contaNoServidor,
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

/** Uma pessoa com o ClickUp ligado, uma tarefa de outra pessoa junto e a proposta de concluir. */
async function cena() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, { privacidade: 1, termos: 1 });
  const conexao = ambiente.novoId() as Id;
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
        assignees: [{ id: "minha" }, { id: "outra", username: TERCEIRO }],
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
  const feita = await naPessoa(p, (contexto) =>
    propostas.propor(contexto, {
      id: ambiente.novoId(),
      origem: { tipo: "assistente" },
      acao: "clickup.concluir",
      entrada: { tarefa },
    }),
  );
  expect(feita).toMatchObject({ estado: "pendente" });
  return { p, conexao, id: (feita as { id: string }).id };
}

const listar = async (p: Pessoa) =>
  (await p.consulta("propostasDoAssistente")).corpo.data.proposals as {
    id: string;
    version: number;
    state: string;
    operation_id: string | null;
  }[];

async function desconectar(p: Pessoa, conexao: Id) {
  const [linha] = await ambiente.comoAdmin<{ version: number }>(
    "SELECT version FROM connections WHERE owner_id = $1 AND id = $2",
    [p.titular, conexao],
  );
  const resposta = await p.comando("desconectarServico", {
    entity_id: conexao,
    observed_version: linha?.version ?? 0,
    changes: { connected: { seen: true, next: false } },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
}

const gravada = async (p: Pessoa, id: string) =>
  (
    await ambiente.comoAdmin<{ state: string }>(
      "SELECT state FROM assistant_proposals WHERE owner_id = $1 AND id = $2",
      [p.titular, id],
    )
  )[0]?.state;

it("a proposta que esperava a confirmação na janela termina como não feita", async () => {
  const { p, conexao, id } = await cena();
  const [proposta] = await listar(p);
  const operacao = ambiente.novoId();
  const preparada = await p.comando("prepararProposta", {
    entity_id: id,
    observed_version: proposta?.version ?? 0,
    changes: { operation_id: { seen: null, next: operacao } },
  });
  expect(preparada.corpo.receipt.result).toBe("applied");

  await desconectar(p, conexao);

  // Gravado pelo aviso, e não só deduzido na leitura.
  expect(await gravada(p, id)).toBe("nao_feita");
  const detalhe = (await p.consulta("detalheDaOperacao", { id: operacao })).corpo.data;
  expect(detalhe).toMatchObject({ status: "canceled", content: null });
  expect(JSON.stringify([await listar(p), detalhe])).not.toContain(TERCEIRO);
});

it("a que ainda não tinha janela aparece cancelada, sem nome de terceiros", async () => {
  const { p, conexao, id } = await cena();
  await desconectar(p, conexao);
  expect(await gravada(p, id)).toBe("cancelada");
  const lista = await listar(p);
  expect(lista.map((item) => item.state)).toEqual(["cancelada"]);
  expect(JSON.stringify(lista)).not.toContain(TERCEIRO);
});
