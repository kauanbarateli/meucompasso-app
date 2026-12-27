/** Monta o registro completo com ClickUp sintético, sem credenciais ou serviço real. */
import type { Id } from "@app/base/identificadores";
import { criarClickupNoServidor, origemDeTarefasClickUp } from "@app/clickup/servidor";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import type { Contexto, Ler, ModuloNoServidor } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { ligarAlteracaoDoClickUp } from "../servidor/alteracao-clickup.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

export async function abrirAmbienteComClickup() {
  let ambiente: Ambiente;
  let conexoes: ReturnType<typeof criarConexoes>;
  let clickup: ModuloNoServidor;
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
  const ligacao = ligarAlteracaoDoClickUp({
    banco: {
      comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho),
      lerComoPessoa: (titular, trabalho) => ambiente.banco.lerComoPessoa(titular, trabalho),
    },
    conexoes: portas,
    portasDaCarga: portas,
    transportar: simulado.transportar,
    chave: "chave-sintetica",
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
  const trocas: Record<string, ModuloNoServidor> = {
    clickup,
    operacoes: ligacao.operacoes.modulo,
    tarefas: criarTarefasNoServidor([origem]),
  };
  const modulos = MODULOS.map((modulo) => trocas[modulo.id] ?? modulo);
  for (const nome of [
    "iniciarCargaClickUp",
    "descobrirClickUp",
    "escolherListaClickUp",
    "agruparSituacaoClickUp",
    "conferirTarefaClickUp",
    "proporCriacaoClickUp",
  ]) {
    if (!clickup.comandos[nome]) throw new Error(`Comando do ClickUp ausente: ${nome}.`);
  }
  for (const nome of [
    "destinosCriacaoClickUp",
    "pessoasComentarioClickUp",
    "configuracaoCriacaoClickUp",
  ]) {
    if (!clickup.consultas[nome]) throw new Error(`Consulta do ClickUp ausente: ${nome}.`);
  }
  if (!clickup.acoes?.some(({ nome }) => nome === "clickup.concluir"))
    throw new Error("Ação do ClickUp ausente.");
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

  async function conectar(pessoa: Pessoa, marca: string) {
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
          id: "tarefa-sintetica",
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
    await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
      const agora = ambiente.relogio.agora();
      await banco
        .insertInto("connections")
        .values({
          owner_id: pessoa.titular,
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
          .values({
            owner_id: pessoa.titular,
            connection_id: conexao,
            permission,
            version: 1,
          })
          .execute();
    });
    const aplicado = async (nome: string, dados: Record<string, unknown>) => {
      const resposta = await pessoa.comando(nome, dados);
      if (resposta.corpo.receipt?.result !== "applied")
        throw new Error(`Preparo sintético do ClickUp recusou ${nome}.`);
    };
    const executar = () => criarExecutor({ ...ambiente.fontes, modulos }).executar();
    await aplicado("descobrirClickUp", { changes: { connection_id: { next: conexao } } });
    await executar();
    const itens = (await pessoa.consulta("catalogoClickUp", { conexao })).corpo.data.itens as {
      id: Id;
      kind: string;
      version: number;
    }[];
    const espaco = itens.find((item) => item.kind === "space");
    if (!espaco) throw new Error("Espaço sintético do ClickUp ausente.");
    await aplicado("escolherListaClickUp", {
      entity_id: espaco.id,
      observed_version: espaco.version,
      changes: { selected: { seen: false, next: true } },
    });
    await aplicado("iniciarCargaClickUp", {
      changes: { connection_id: { next: conexao }, workspace_id: { next: "sintetico" } },
    });
    await executar();
    return conexao;
  }
  return { ambiente, modulos, operacoes: ligacao.operacoes, conectar };
}
