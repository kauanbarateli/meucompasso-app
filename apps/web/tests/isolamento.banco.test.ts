/**
 * A conta B não lê nem altera o que é da conta A, mesmo sabendo o identificador. Entidade
 * nova entra com uma linha em `ENTIDADES`; tabela nova é conferida sozinha.
 */
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { aceitar } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { criarExportacao } from "@app/servidor/exportacao";
import type { Contexto, Entidade } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EXEMPLAR_DE_RETIRADA,
  EXEMPLARES_COMPARTILHADOS,
  EXEMPLARES_DO_ASSISTENTE,
  EXEMPLARES_DO_ESTUDO,
} from "../../../packages/testes/tests/exemplares.ts";
import { FORA_DA_EXPORTACAO } from "../exportacao-configuracao.ts";
import { textosAtuais } from "../legal/textos.ts";
import { camposParaCriarEvento, definicaoAgendaSintetica } from "./fixtures/agenda.ts";
import { abrirAmbienteComClickup } from "./montagem-clickup-simulada.ts";

const TAREFA_DA_RESERVA = "0190c3f4-7b1a-7000-8000-000000000042";
const horarioDaReserva = {
  date: "2027-03-17",
  time: "10:00",
  time_zone: "America/Sao_Paulo",
  duration_minutes: 30,
};

const ENTIDADES = [
  {
    tipo: "tarefa",
    tabela: "tasks",
    criar: "criarTarefa",
    editar: "editarTarefa",
    excluir: "excluirTarefa",
    detalhe: "detalheDaTarefa",
    lista: "listaDeTarefas",
    campo: "title",
    valor: (titulo: string) => titulo,
    parametrosDaLista: {},
    listaVazia: { tarefas: [], sources: [{ id: "clickup", name: "ClickUp" }] },
    camposDeExclusao: {},
    /** O que a criação exige além do campo de exemplo. */
    resto: { description: { next: "" }, due_on: { next: null } },
    /** Comandos próprios da entidade, além de criar, editar e excluir. */
    proprios: [
      {
        comando: "moverTarefa",
        changes: {
          board_move: {
            seen: null,
            next: { source_column: "open", column: "done", before_id: null },
          },
        },
      },
      { comando: "iniciarTarefa", changes: { status: { seen: "open", next: "in_progress" } } },
      { comando: "pausarTarefa", changes: { status: { seen: "in_progress", next: "paused" } } },
      { comando: "cancelarTarefa", changes: { status: { seen: "open", next: "cancelled" } } },
      { comando: "restaurarTarefa", changes: { deleted: { seen: true, next: false } } },
      { comando: "concluirTarefa", changes: { status: { seen: "open", next: "done" } } },
      { comando: "reabrirTarefa", changes: { status: { seen: "done", next: "open" } } },
    ],
  },
  {
    tipo: "habito",
    tabela: "habits",
    criar: "criarHabito",
    editar: "editarHabito",
    /** Hábito não se exclui: arquiva-se. */
    excluir: null,
    detalhe: "detalheDoHabito",
    lista: "listaDeHabitos",
    campo: "name",
    valor: (titulo: string) => titulo,
    parametrosDaLista: {},
    listaVazia: { habitos: [] },
    camposDeExclusao: {},
    resto: { weekly_target: { next: 3 }, icon: { next: "target" } },
    proprios: [
      { comando: "pausarHabito", changes: { paused: { seen: false, next: true } } },
      { comando: "retomarHabito", changes: { paused: { seen: true, next: false } } },
      { comando: "arquivarHabito", changes: { archived: { seen: false, next: true } } },
      { comando: "desarquivarHabito", changes: { archived: { seen: true, next: false } } },
      { comando: "marcarDia", changes: { day_2026_03_16: { seen: false, next: true } } },
      { comando: "desmarcarDia", changes: { day_2026_03_16: { seen: true, next: false } } },
    ],
  },
  {
    tipo: "evento",
    tabela: "agenda_events",
    criar: "criarEvento",
    editar: "editarEvento",
    excluir: "excluirEvento",
    detalhe: "detalheDoEvento",
    lista: "semanaDaAgenda",
    campo: "title",
    valor: (titulo: string) => titulo,
    parametrosDaLista: { date: "2027-03-16" },
    listaVazia: expect.objectContaining({ occurrences: [] }),
    resto: camposParaCriarEvento(definicaoAgendaSintetica),
    camposDeExclusao: { delete_version: { seen: 1, next: null } },
    proprios: [
      {
        comando: "editarOcorrencia",
        changes: {
          quando: {
            seen: {
              schedule: definicaoAgendaSintetica.schedule,
              recurrence: definicaoAgendaSintetica.recurrence,
            },
            next: {
              schedule: definicaoAgendaSintetica.schedule,
              recurrence: definicaoAgendaSintetica.recurrence,
            },
          },
          exception_2027_03_17: { seen: null, next: { replacement: null } },
        },
      },
    ],
  },
  {
    tipo: "reserva",
    tabela: "agenda_events",
    criar: "criarReserva",
    editar: "moverReserva",
    excluir: "excluirReserva",
    detalhe: "detalheDaReserva",
    lista: "semanaDaAgenda",
    campo: "quando",
    valor: (titulo: string) => ({
      ...horarioDaReserva,
      time: titulo.endsWith("A") ? "10:00" : "11:00",
    }),
    parametrosDaLista: { date: "2027-03-16" },
    listaVazia: expect.objectContaining({ occurrences: [] }),
    camposDeExclusao: { delete_version: { seen: 1, next: null } },
    resto: { task_id: { next: TAREFA_DA_RESERVA } },
    proprios: [
      { comando: "restaurarReserva", changes: { deleted_version: { seen: 2, next: null } } },
    ],
  },
  {
    tipo: "itemDoDrive",
    tabela: "drive_entries",
    criar: "criarPasta",
    editar: "editarItemDoDrive",
    excluir: "excluirItemDoDrive",
    detalhe: null,
    lista: "drive",
    campo: "name",
    valor: (nome: string) => nome,
    parametrosDaLista: {},
    listaVazia: { items: [], total_bytes: 0, trash_bytes: 0, uploads_available: false },
    camposDeExclusao: {},
    resto: { parent_id: { next: null } },
    proprios: [
      { comando: "esvaziarLixeiraDoDrive", changes: {} },
      { comando: "editarItemDoDrive", changes: { trashed: { seen: true, next: false } } },
    ],
  },
  {
    tipo: "rascunhoGmail",
    tabela: "gmail_drafts",
    criar: "criarRascunhoGmail",
    editar: "editarRascunhoGmail",
    excluir: "apagarRascunhoGmail",
    detalhe: null,
    lista: "rascunhosGmail",
    campo: "draft",
    valor: (titulo: string) => ({
      connection: "0190c3f4-7b1a-7000-8000-000000000042",
      to: ["pessoa@exemplo.invalid"],
      cc: [],
      subject: titulo,
      body: titulo,
      attachments: [],
      thread: null,
      message_id: null,
      references: [],
    }),
    parametrosDaLista: {},
    listaVazia: [],
    camposDeExclusao: {},
    resto: {},
    proprios: [],
  },
  {
    tipo: "captura",
    tabela: "captures",
    criar: "criarCaptura",
    editar: "editarCaptura",
    excluir: "excluirCaptura",
    /** A captura não tem consulta pelo identificador dela: é lida na lista. */
    detalhe: null,
    lista: "capturas",
    campo: "text",
    valor: (texto: string) => texto,
    parametrosDaLista: {},
    listaVazia: { pendentes: [], arquivadas: [], convertidas: [], mais: false },
    camposDeExclusao: {},
    resto: {},
    proprios: [
      {
        comando: "converterCaptura",
        changes: {
          destination_type: { seen: null, next: "tarefa" },
          destination_id: { seen: null, next: TAREFA_DA_RESERVA },
          destination_fields: { seen: null, next: "{}" },
        },
      },
      {
        comando: "desfazerConversao",
        changes: {
          destination_type: { seen: "tarefa", next: null },
          destination_id: { seen: TAREFA_DA_RESERVA, next: null },
        },
      },
      { comando: "restaurarCaptura", changes: { deleted: { seen: true, next: false } } },
    ],
  },
  {
    tipo: "nota",
    tabela: "notes",
    criar: "criarNota",
    editar: "salvarNota",
    excluir: "excluirNota",
    detalhe: "nota",
    lista: "notas",
    campo: "title",
    valor: (texto: string) => texto,
    parametrosDaLista: {},
    listaVazia: { items: [], mais: false },
    camposDeExclusao: {},
    resto: { content: { next: documentoDoTexto("Texto sintético") }, notebook_id: { next: null } },
    proprios: [
      { comando: "organizarNota", changes: { archived: { seen: false, next: true } } },
      { comando: "restaurarNota", changes: { deleted: { seen: true, next: false } } },
      { comando: "desfazerCriacaoDeNota", changes: {} },
    ],
  },
  {
    tipo: "caderno",
    tabela: "notebooks",
    criar: "criarCaderno",
    editar: "renomearCaderno",
    /** Excluir leva o destino das notas, e por isso é um comando próprio. */
    excluir: null,
    detalhe: null,
    lista: "cadernos",
    campo: "name",
    valor: (texto: string) => texto,
    parametrosDaLista: {},
    listaVazia: { items: [], quick_total: 0, total: 0 },
    camposDeExclusao: {},
    resto: {},
    proprios: [
      {
        comando: "excluirCaderno",
        changes: { deleted: { seen: false, next: true }, notes_to: { seen: null, next: "quick" } },
      },
    ],
  },
  {
    tipo: "contaapagar",
    tabela: "bills",
    criar: "criarContaAPagar",
    editar: "editarContaAPagar",
    excluir: "excluirContaAPagar",
    detalhe: "detalheDaConta",
    lista: "contasDoMes",
    campo: "name",
    valor: (nome: string) => nome,
    parametrosDaLista: {},
    listaVazia: {
      oculto: false,
      fuso: "UTC",
      versaoDaPreferencia: 1,
      hoje: "2026-03-16",
      mes: "2026-03",
      contas: [],
      aPagar: 0,
      vencidas: [],
      vencidasAPagar: 0,
    },
    camposDeExclusao: {},
    resto: {
      amount_cents: { next: 14800 },
      due_on: { next: "2027-03-18" },
      alert_time: { next: null },
    },
    proprios: [
      { comando: "pagarConta", changes: { paid_on: { seen: null, next: "2026-03-16" } } },
      { comando: "desfazerPagamento", changes: { paid_on: { seen: "2026-03-16", next: null } } },
      { comando: "restaurarContaAPagar", changes: { deleted: { seen: true, next: false } } },
    ],
  },
] as const;

const ENTIDADES_BIBLIOTECA = [
  "obra",
  "registro_de_leitura",
  "registro_assistido",
  "nota_da_obra",
] as const;
const ENTIDADES_DA_CONTA = ["perfilDaConta", "onboarding_conta", "preferencia_do_menu"] as const;
// Não tem detalhe nem edição comum: A e B se provam em versoes-de-nota.banco.test.ts, e a
// linha de A entra na conferência das tabelas.
const ENTIDADES_DE_VERSAO = ["versao_de_nota"] as const;
// A e B se provam em operacoes.banco.test.ts; a linha de A entra na conferência das tabelas.
const ENTIDADES_DAS_OPERACOES = ["operacao_externa"] as const;
const ENTIDADES_DOS_PROJETOS = ["projeto", "projeto_da_tarefa", "vinculo_de_projeto"] as const;
const ENTIDADES_DOS_AVISOS = ["aviso", "escolha_de_aviso", "preferencia_de_aviso"] as const;
const ENTIDADES_DO_DINHEIRO = [
  "conta_bancaria",
  "lancamento",
  "repeticao",
  "preferencia_de_valores",
  "orcamento",
  "meta_de_economia",
  "aporte",
  "cartao",
  "compranocartao",
  "itemdafatura",
  "pagamentodefatura",
] as const;

let ambiente: Ambiente;
let modulos: Awaited<ReturnType<typeof abrirAmbienteComClickup>>["modulos"];
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  const cenario = await abrirAmbienteComClickup();
  ambiente = cenario.ambiente;
  modulos = cenario.modulos;
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  // Tabela que só o cadastro preenche: sem uma linha de cada, a suíte não a confere.
  for (const pessoa of [a, b]) {
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    const criada = await pessoa.comando("criarTarefa", {
      entity_id: TAREFA_DA_RESERVA,
      changes: {
        title: { next: "Tarefa para reservar" },
        description: { next: "" },
        due_on: { next: null },
      },
    });
    expect(criada.corpo.receipt.result).toBe("applied");
  }
  await semearBiblioteca(a);
});
afterAll(() => ambiente?.fechar());

const comandos = () => modulos.flatMap((modulo) => Object.values(modulo.comandos));
const consultas = () => Object.assign({}, ...modulos.map((modulo) => modulo.consultas));
const linhasDe = (tabela: string, titular: string) =>
  ambiente.comoAdmin(`SELECT * FROM ${tabela} WHERE owner_id = $1 ORDER BY 1, 2`, [titular]);

async function contexto<T>(pessoa: Pessoa, trabalho: (contexto: Contexto) => Promise<T>) {
  return ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    trabalho({
      banco,
      titular: pessoa.titular,
      fuso: "UTC" as Contexto["fuso"],
      agora: ambiente.relogio.agora(),
    }),
  );
}

it("toda entidade com comando tem uma linha nesta suíte", () => {
  const registradas = new Set(comandos().map((comando) => comando.entidade.tipo));
  expect([...registradas].sort()).toEqual(
    [
      // As propostas da Agenda são isoladas em agenda-descricao-google.banco.test.ts.
      "alteracaoAgendaGoogle",
      "alteracaoAgendaSemDescricao",
      "criacaoAgendaGoogle",
      "aparencia",
      // As entradas configuradas são exercitadas em acesso-cruzado-clickup.banco.test.ts.
      "agrupamentoClickUp",
      "alteracaoClickUp",
      "cargaClickUp",
      "comentarioClickUp",
      "conferenciaClickUp",
      "criacaoTarefaClickUp",
      "descobertaClickUp",
      "escolhaClickUp",
      // Isolada entre contas em clickup-anotacao.banco.test.ts.
      "anotacaoClickUp",
      // O arquivo escolhido no Google se prova em conexoes/drive-seletor.banco.test.ts.
      "arquivoGoogle",
      // Desconectar os outros aparelhos se prova em modules/conta/tests/aparelhos.banco.test.ts,
      // com duas pessoas.
      "encerramentoDeAparelhos",
      // Os atalhos e a revogação de agente têm os casos deles abaixo.
      "atalhos_do_teclado",
      "encerramentoDeAgente",
      // A abertura pela busca se prova em busca.banco.test.ts, com duas pessoas.
      "busca_abertura",
      "calendarioDoGoogle",
      // A capa do Painel se prova em capa-painel.banco.test.ts, com duas pessoas.
      "capaDoPainel",
      "cofre",
      "conexao",
      // A leitura e exclusão entre titulares são provadas em montagem.banco.test.ts.
      "conversaDoAssistente",
      // A cópia do Drive se prova em copia-drive.banco.test.ts, com duas pessoas.
      "copiaDoGoogle",
      "itemDoCofre", // A entrada privada e o passe são provados em cofre.banco.test.ts.
      // O fuso da conta se prova em fuso-da-conta.banco.test.ts: ela não nasce por comando.
      "conta",
      // Cursos e a escolha do último são isolados entre A e B no caso abaixo.
      "curso",
      "encerramentoDeTranscricao",
      // O lote do extrato é isolado em extrato-importacao.banco.test.ts, com duas pessoas.
      "lote_extrato",
      // A escolha por área se prova em escolhas-de-modulo.banco.test.ts, com duas pessoas.
      "modulo",
      // A ordem da tarefa externa se prova em clickup-integracao.banco.test.ts, com duas pessoas.
      "ordemClickUp",
      "permissaoDaIa",
      // Os perfis e a preferência do Google são isolados entre A e B nos casos abaixo.
      "perfis_painel",
      "preferencia_agenda_google",
      // A proposta é isolada na prova do envio do Gmail.
      "propostaEnvioGmail",
      // Isolada em propostas.banco.test.ts: B não vê nem decide a proposta de A.
      "propostadoassistente",
      // As regras pessoais se provam em regras-pessoais.banco.test.ts, com duas pessoas.
      "execucaoDaRegra",
      "itemDaRegra",
      "regraPessoal",
      // A regra por calendário se prova em aviso-de-compromisso.banco.test.ts, com duas pessoas.
      "regraDeTranscricaoPorCalendario",
      // A consulta é isolada em resumo-reuniao.banco.test.ts; as tabelas são conferidas abaixo.
      "resumoDaReuniao",
      // Procurar, aceitar e recusar sugestões de reunião são isolados no caso abaixo.
      "procuraDeTarefas",
      "sugestaoDeTarefa",
      // O personagem de Hábitos é uma linha por conta, provada no caso abaixo.
      "personagem_de_habitos",
      // O vínculo com o evento se prova em leitura-transcricao.banco.test.ts, com duas pessoas.
      "vinculoDeTranscricao",
      "preferencia_estudos",
      // A ligação do curso com o hábito é isolada em estudo-no-habito.banco.test.ts.
      "habito_do_curso",
      // A leitura em andamento se prova em leitura-em-andamento.banco.test.ts, com duas pessoas.
      "sessao_de_leitura",
      // O plano de estudos é isolado junto do curso, no caso abaixo.
      "plano_de_estudos",
      // Sessões de estudo verificam leitura e escrita entre A e B em sessoes.banco.test.ts.
      "sessao_de_estudo",
      ...ENTIDADES.map((entidade) => entidade.tipo),
      ...ENTIDADES_BIBLIOTECA,
      ...ENTIDADES_DA_CONTA,
      ...ENTIDADES_DE_VERSAO,
      ...ENTIDADES_DAS_OPERACOES,
      ...ENTIDADES_DOS_AVISOS,
      ...ENTIDADES_DO_DINHEIRO,
      ...ENTIDADES_DOS_PROJETOS,
    ].sort(),
  );
});

it("os perfis do Painel ficam separados mesmo com identificador fixo", async () => {
  const id = "01990000-0000-7000-8000-000000000002";
  const perfil = "01990000-0000-7000-8000-000000000001";
  const estado = (nome: string) =>
    JSON.stringify({
      selected: perfil,
      profiles: [{ id: perfil, name: nome, blocks: [], defaults: [] }],
    });
  const antesA = (await a.consulta("perfisDoPainel")).corpo.data;
  const antesB = (await b.consulta("perfisDoPainel")).corpo.data;
  const escritaA = await a.comando("mudarPainel", {
    entity_id: id,
    observed_version: antesA.version,
    changes: { state: { seen: antesA.state, next: estado("Somente A") } },
  });
  expect(escritaA.corpo.receipt.result).toBe("applied");
  expect((await b.consulta("perfisDoPainel")).corpo.data).toEqual(antesB);
  const escritaB = await b.comando("mudarPainel", {
    entity_id: id,
    observed_version: antesB.version,
    changes: { state: { seen: antesB.state, next: estado("Somente B") } },
  });
  expect(escritaB.corpo.receipt.result).toBe("applied");
  expect((await a.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("Somente A"));
  expect((await b.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("Somente B"));
});

it("B não altera a preferência do Google de A, e a escolha de cada uma é só dela", async () => {
  const dona = await ambiente.pessoa();
  const curiosa = await ambiente.pessoa();
  for (const pessoa of [dona, curiosa])
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const padrao = { own_visible: true, hidden_connections: [] };
  const semAsProprias = { own_visible: false, hidden_connections: [] };
  const mudar = (titular: string, version: number, seen: object, next: object) => ({
    entity_id: titular,
    observed_version: version,
    changes: { filter: { seen, next } },
  });
  const escolha = await dona.comando(
    "alterarPreferenciaGoogle",
    mudar(dona.titular, 1, padrao, semAsProprias),
  );
  expect(escolha.corpo.receipt.result).toBe("applied");
  const antes = await linhasDe("agenda_google_preferences", dona.titular);
  expect(antes).toHaveLength(1);

  const indevida = await curiosa.comando(
    "alterarPreferenciaGoogle",
    mudar(dona.titular, 2, semAsProprias, padrao),
  );
  expect(indevida.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await linhasDe("agenda_google_preferences", dona.titular)).toEqual(antes);
  // Na própria preferência, ela parte do padrão: nada da escolha da outra chega.
  const propria = await curiosa.comando(
    "alterarPreferenciaGoogle",
    mudar(curiosa.titular, 1, padrao, semAsProprias),
  );
  expect(propria.corpo.receipt.result).toBe("applied");
  expect(await linhasDe("agenda_google_preferences", dona.titular)).toEqual(antes);
});

it("B não vê, não aceita e não usa a reunião de A para criar tarefa", async () => {
  const [documento, fala, tarefa] = [ambiente.novoId(), ambiente.novoId(), ambiente.novoId()];
  const conteudo = {
    revision: 1,
    startedAt: "2026-03-16T13:00:00.000Z",
    speakers: [{ id: "s1", label: "Clara", labelStatus: "confirmed" }],
    utterances: [{ id: fala, speakerId: "s1", text: "Envio a proposta hoje às 16:30" }],
  };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião de A', now(), 'timbro')",
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, 100)",
    [a.titular, documento, JSON.stringify(conteudo)],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_suggestion_state (owner_id, id, source_revision, status, changed_at)
     VALUES ($1, $2, 1, 'pronto', now())`,
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_derivatives (owner_id, id, transcript_id, source_revision, kind, content, created_at)
     VALUES ($1, $2, $3, 1, 'sugestoes', $4::jsonb, now())`,
    [
      a.titular,
      ambiente.novoId(),
      documento,
      JSON.stringify({
        itens: [
          {
            tarefa,
            titulo: "Enviar a proposta",
            prazo: "2026-03-16",
            hora: "16:30",
            fala,
            marca: "b".repeat(64),
            ordem: 0,
            falante: { rotulo: "Clara", situacao: "confirmed" },
            trecho: "Envio a proposta hoje às 16:30",
          },
        ],
      }),
    ],
  );
  const aceite = (pessoa: Pessoa) =>
    pessoa.comando("aceitarSugestao", {
      entity_id: tarefa,
      observed_version: 1,
      changes: {
        status: { seen: "aberta", next: "aceita" },
        title: { seen: "Enviar a proposta", next: "Enviar a proposta" },
        due_on: { seen: "2026-03-16", next: "2026-03-16" },
        due_time: { seen: "16:30", next: "16:30" },
      },
    });
  const tabelas = ["meeting_suggestion_state", "meeting_suggestion_decisions", "tasks"];
  const deA = () => Promise.all(tabelas.map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();

  expect((await b.consulta("sugestoesDaReuniao", { id: documento })).status).toBe(404);
  expect((await aceite(b)).corpo.receipt).toMatchObject({
    result: "rejected",
    code: "nao_encontrado",
  });
  const aMao = await b.comando("criarTarefaDaFala", {
    entity_id: ambiente.novoId(),
    changes: {
      transcript: { next: documento },
      revision: { next: 1 },
      utterance: { next: fala },
      title: { next: "Tarefa de B" },
      due_on: { next: null },
      due_time: { next: null },
    },
  });
  expect(aMao.corpo.receipt.result).toBe("rejected");
  expect(await deA()).toEqual(antes);

  expect((await aceite(a)).corpo.receipt.result).toBe("applied");
  expect((await a.consulta("origemDaReuniao", { id: tarefa })).corpo.data.origem).toMatchObject({
    transcricao: documento,
    fala,
  });
  expect((await b.consulta("origemDaReuniao", { id: tarefa })).corpo.data.origem).toBeNull();
});

it("B não lê, não altera e não escolhe o curso de A", async () => {
  const curso = ambiente.novoId();
  const caderno = ambiente.novoId();
  const escolha = "01990000-0000-7000-8000-000000000004";
  const estado = (nome: string) =>
    JSON.stringify({ name: nome, project_id: null, notebook_id: caderno, subjects: [] });
  const criar = (pessoa: Pessoa, nome: string) =>
    pessoa.comando("aceitarCurso", {
      entity_id: curso,
      changes: { state: { next: estado(nome) }, notebook_name: { next: `Caderno ${nome}` } },
    });
  expect((await criar(a, "Somente A")).corpo.receipt.result).toBe("applied");
  const escolher = (pessoa: Pessoa) =>
    pessoa.comando("selecionarCurso", {
      entity_id: escolha,
      observed_version: 1,
      changes: { selected: { seen: null, next: curso } },
    });
  expect((await escolher(a)).corpo.receipt.result).toBe("applied");
  const [plano, sessao] = [ambiente.novoId(), ambiente.novoId()];
  await ambiente.comoAdmin(
    `INSERT INTO study_plans (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
     VALUES ($1, $2, 1, $3, false, now(), now(), 'web')`,
    [
      a.titular,
      plano,
      JSON.stringify({
        course_id: curso,
        subject_id: ambiente.novoId(),
        exam_on: "2026-04-15",
        minutes_per_day: 30,
        weekdays: [1],
        from: 480,
        to: 1320,
        removed: [],
        sessions: [
          {
            id: sessao,
            date: "2026-04-06",
            start: 1140,
            minutes: 30,
            kind: "revisao_vespera",
            lesson_id: null,
            part: 1,
            parts: 1,
            fixed: false,
          },
        ],
      }),
    ],
  );
  const tabelas = ["study_courses", "study_preferences", "study_plans"];
  const deA = () => Promise.all(tabelas.map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();

  // Consulta sem registro responde 404, como o que não existe.
  const cursoDeOutraConta = await b.consulta("curso", { id: curso });
  expect(cursoDeOutraConta.status).toBe(404);
  expect(cursoDeOutraConta.corpo.data).toBeUndefined();
  expect((await b.consulta("cursos")).corpo.data.items).toEqual([]);
  expect((await b.consulta("preferenciaDeEstudos")).corpo.data.selected).toBeNull();
  expect((await escolher(b)).corpo.receipt.result).toBe("rejected");
  expect((await b.consulta("planoDeEstudos", { id: plano })).status).toBe(404);
  expect((await b.consulta("planos")).corpo.data.items).toEqual([]);
  expect((await b.consulta("planoNaExclusaoDoCurso", { id: curso })).corpo.data.plans).toBe(0);
  for (const [comando, mudanca] of [
    [
      "fixarSessao",
      { session_id: { seen: sessao, next: sessao }, fixed: { seen: false, next: true } },
    ],
    ["excluirPlano", { deleted: { seen: false, next: true } }],
  ] as const) {
    const resposta = await b.comando(comando, {
      entity_id: plano,
      observed_version: 1,
      changes: mudanca,
    });
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  for (const [comando, mudanca] of [
    ["editarCurso", { state: { seen: estado("Somente A"), next: estado("De B") } }],
    ["excluirCurso", { deleted: { seen: false, next: true } }],
    ["restaurarCurso", { deleted: { seen: true, next: false } }],
  ] as const) {
    const resposta = await b.comando(comando, {
      entity_id: curso,
      observed_version: 1,
      changes: mudanca,
    });
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  // O mesmo identificador na conta de B é outro curso, com outro caderno.
  expect((await criar(b, "Somente B")).corpo.receipt.result).toBe("applied");
  expect(await deA()).toEqual(antes);
});

it("B não altera a aparência de A nem obtém seu recibo", async () => {
  const mudanca = a.envelope("mudarAparencia", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { theme: { seen: "sistema", next: "grafite" } },
  });
  expect((await a.enviar(mudanca)).corpo.receipt.result).toBe("applied");
  const antes = await linhasDe("appearance", a.titular);
  for (const id of [a.titular, ambiente.novoId()]) {
    const resposta = await b.comando("mudarAparencia", {
      entity_id: id,
      observed_version: 2,
      changes: { theme: { seen: "grafite", next: "claro" } },
    });
    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  }
  expect(await linhasDe("appearance", a.titular)).toEqual(antes);
  expect((await b.consulta("minhaConta")).corpo.data.aparencia.theme).toBe("sistema");
});

it("B não lê nem altera o menu de A", async () => {
  const mudanca = a.envelope("mudarPreferenciaDoMenu", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { format: { seen: "capsula", next: "veleiro" } },
  });
  expect((await a.enviar(mudanca)).corpo.receipt.result).toBe("applied");
  const antes = await linhasDe("menu_preferences", a.titular);
  expect(antes).toHaveLength(1);
  for (const id of [a.titular, ambiente.novoId()]) {
    const resposta = await b.comando("mudarPreferenciaDoMenu", {
      entity_id: id,
      observed_version: 2,
      changes: { format: { seen: "veleiro", next: "borda" } },
    });
    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  }
  expect(await linhasDe("menu_preferences", a.titular)).toEqual(antes);
  expect((await b.consulta("preferenciaDoMenu")).corpo.data).toMatchObject({
    id: b.titular,
    format: "capsula",
  });
});

it("B não lê nem altera o personagem de Hábitos de A", async () => {
  const gravado = await a.comando("mudarPersonagemDeHabitos", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { tone: { seen: "tom_1", next: "tom_3" } },
  });
  expect(gravado.corpo.receipt.result).toBe("applied");
  const antes = await linhasDe("habit_characters", a.titular);
  expect(antes).toHaveLength(1);
  for (const id of [a.titular, ambiente.novoId()]) {
    const resposta = await b.comando("mudarPersonagemDeHabitos", {
      entity_id: id,
      observed_version: 2,
      changes: { tone: { seen: "tom_3", next: "tom_4" } },
    });
    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  }
  expect(await linhasDe("habit_characters", a.titular)).toEqual(antes);
  expect((await b.consulta("personagemDeHabitos")).corpo.data).toMatchObject({
    id: b.titular,
    version: 1,
    tone: "tom_1",
  });
});

it("B não lê nem troca os atalhos de A", async () => {
  const trocas = '{"captura.capturar":"Alt+Shift+KeyV"}';
  const gravado = await a.comando("salvarAtalhos", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { combos: { seen: "{}", next: trocas } },
  });
  expect(gravado.corpo.receipt.result).toBe("applied");
  const antes = await linhasDe("shortcut_choices", a.titular);
  const tentativa = await b.comando("salvarAtalhos", {
    entity_id: a.titular,
    observed_version: 2,
    changes: { combos: { seen: trocas, next: "{}" } },
  });
  expect(tentativa.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await linhasDe("shortcut_choices", a.titular)).toEqual(antes);
  expect((await b.consulta("atalhos")).corpo.data).toEqual({ combos: "{}", version: 1 });
  expect((await a.consulta("atalhos")).corpo.data).toEqual({ combos: trocas, version: 2 });
});

it("B não lê nem altera o perfil de A", async () => {
  const antes = await linhasDe("account_profiles", a.titular);
  const resposta = await b.comando("editarPerfil", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { name: { seen: "Pessoa Sintética", next: "Nome da outra conta" } },
  });
  expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await linhasDe("account_profiles", a.titular)).toEqual(antes);
  expect((await b.consulta("perfilDaConta")).corpo.data.id).toBe(b.titular);
});

it("B não lê nem altera o primeiro acesso de A", async () => {
  const antes = await linhasDe("account_onboarding", a.titular);
  expect(antes).toHaveLength(1);
  const resposta = await b.comando("salvarOnboarding", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { current_step: { seen: "boas_vindas", next: "contas" } },
  });
  expect(resposta.corpo.receipt.result).toBe("rejected");
  expect(await linhasDe("account_onboarding", a.titular)).toEqual(antes);
  expect((await b.consulta("onboarding")).corpo.data.id).toBe(b.titular);
});

it("B não desconecta a conta conectada de A pelo registro da montagem", async () => {
  const id = ambiente.novoId();
  await contexto(a, ({ banco }) =>
    sql`INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
        VALUES (${a.titular}, ${id}, 'fora', 'prova', 'Conta de A', now(), now(), 'web')`.execute(
      banco,
    ),
  );
  const antes = await linhasDe("connections", a.titular);
  const tentar = (entity_id: string) =>
    b.comando("desconectarServico", {
      entity_id,
      observed_version: 1,
      changes: { connected: { seen: true, next: false } },
    });
  for (const resposta of [await tentar(id), await tentar(ambiente.novoId())]) {
    expect(resposta.status).toBe(200);
    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  }
  expect(await linhasDe("connections", a.titular)).toEqual(antes);
});

it("a projeção de atividade de A não é lida nem alterada por B", async () => {
  const serie = "c".repeat(64);
  await ambiente.comoAdmin(
    "INSERT INTO activity_private.useful_activity(owner_id, day, series) VALUES ($1, '2026-03-16', $3), ($2, '2026-03-16', $3)",
    [a.titular, b.titular, serie],
  );
  const deB = await contexto(
    b,
    async ({ banco }) =>
      (
        await sql`SELECT owner_id FROM activity_private.useful_activity WHERE series = ${serie}`.execute(
          banco,
        )
      ).rows,
  );
  expect(deB).toEqual([{ owner_id: b.titular }]);
  await expect(
    contexto(b, ({ banco }) =>
      sql`INSERT INTO activity_private.useful_activity(owner_id, day, series)
      VALUES (${a.titular}, '2026-03-17', ${serie})`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    contexto(b, ({ banco }) =>
      sql`SELECT owner_id FROM activity_private.test_accounts`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  const pedido = await b.comando("marcarContaDeTeste", { entity_id: a.titular });
  expect(pedido.status).toBe(400);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM activity_private.test_accounts WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toEqual([]);
});

it("B não vê nem revoga o agente de A", async () => {
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'agente-codex', $2, 'Codex', 'mcp', now())`,
    [a.titular, "c".repeat(43)],
  );
  expect((await b.consulta("agentesConectados")).corpo.data.agents).toEqual([]);
  const tentativa = await b.comando("encerrarAgente", {
    changes: { client_id: { next: "agente-codex" } },
  });
  expect(tentativa.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect((await a.consulta("agentesConectados")).corpo.data.agents).toHaveLength(1);
});

it("B não encerra o aparelho de transcrição de A", async () => {
  const aparelho = "a".repeat(43);
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'timbro', $2, 'Aparelho sintético', '0.1.0', now())`,
    [a.titular, aparelho],
  );
  const antes = await ambiente.comoAdmin(
    "SELECT generation, ended_at FROM identity.device WHERE owner_id = $1 AND client_id = 'timbro' AND id = $2",
    [a.titular, aparelho],
  );
  const tentativa = await b.comando("encerrarConexaoDeTranscricao", {
    changes: { device_id: { next: aparelho } },
  });
  expect(tentativa.status).toBe(200);
  expect(tentativa.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(
    await ambiente.comoAdmin(
      "SELECT generation, ended_at FROM identity.device WHERE owner_id = $1 AND client_id = 'timbro' AND id = $2",
      [a.titular, aparelho],
    ),
  ).toEqual(antes);
});

it("B não vê nem altera o aviso, a escolha e a preferência de A", async () => {
  const tarefa = ambiente.novoId();
  const preferencia = ambiente.novoId();
  for (const [comando, dados] of [
    [
      "criarTarefa",
      {
        entity_id: tarefa,
        changes: {
          title: { next: "Com aviso de A" },
          description: { next: "" },
          due_on: { next: "2027-03-18" },
        },
      },
    ],
    [
      "marcarAviso",
      {
        entity_id: tarefa,
        changes: { item_type: { next: "tarefa" }, lead: { next: "na_hora" }, hour: { next: null } },
      },
    ],
    [
      "criarPreferenciaDeAviso",
      {
        entity_id: preferencia,
        // Um registro por tipo: o de tarefa é da conferência das tabelas, mais abaixo.
        changes: { item_type: { next: "contaapagar" }, enabled: { next: true } },
      },
    ],
  ] as const) {
    const feito = await a.comando(comando, dados);
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const tabelas = ["notices", "notice_choices", "notice_types"];
  const deA = () => Promise.all(tabelas.map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();
  const aviso = antes[0]?.[0]?.id as string;

  for (const [comando, entity_id, changes] of [
    ["mudarAviso", tarefa, { lead: { seen: "na_hora", next: null } }],
    ["adiarAviso", aviso, { snooze: { seen: null, next: "10_minutos" } }],
    ["marcarAvisoVisto", aviso, { seen: { seen: false, next: true } }],
    ["editarPreferenciaDeAviso", preferencia, { enabled: { seen: true, next: false } }],
  ] as const) {
    const resposta = await b.comando(comando, { entity_id, observed_version: 1, changes });
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  expect((await b.consulta("centralDeAvisos")).corpo.data).toMatchObject({
    proximos: [],
    historico: [],
  });
  expect(await deA()).toEqual(antes);
});

it("B não vê nem altera a conta bancária, o lançamento e a preferência de valores de A", async () => {
  const banco = ambiente.novoId();
  const lancamento = ambiente.novoId();
  for (const [comando, dados] of [
    [
      "criarContaBancaria",
      {
        entity_id: banco,
        changes: {
          name: { next: "De A" },
          kind: { next: "corrente" },
          initial_cents: { next: 100000 },
        },
      },
    ],
    [
      "criarLancamento",
      {
        entity_id: lancamento,
        changes: {
          kind: { next: "saida" },
          amount_cents: { next: 500 },
          occurred_on: { next: "2026-03-16" },
          description: { next: "De A" },
          category: { next: null },
          account_id: { next: banco },
          destination_id: { next: null },
        },
      },
    ],
  ] as const) {
    const feito = await a.comando(comando, dados);
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const tabelas = ["bank_accounts", "ledger_entries", "money_preferences"];
  const deA = () => Promise.all(tabelas.map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();

  for (const [comando, entity_id, changes] of [
    ["editarContaBancaria", banco, { name: { seen: "De A", next: "De B" } }],
    ["editarLancamento", lancamento, { description: { seen: "De A", next: "De B" } }],
    ["excluirLancamento", lancamento, {}],
    ["restaurarLancamento", lancamento, { deleted: { seen: true, next: false } }],
    ["mudarValoresOcultos", a.titular, { hidden: { seen: false, next: true } }],
  ] as const) {
    const resposta = await b.comando(comando, { entity_id, observed_version: 1, changes });
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  expect((await b.consulta("extratoDoMes")).corpo.data).toMatchObject({
    contasBancarias: [],
    lancamentos: [],
  });
  expect(await deA()).toEqual(antes);
});

it("B não vê nem altera o projeto de A, nem o projeto das tarefas de A", async () => {
  const projeto = ambiente.novoId();
  const tarefa = ambiente.novoId();
  for (const [comando, entity_id, dados] of [
    ["criarProjeto", projeto, { changes: { name: { next: "De A" } } }],
    [
      "criarTarefa",
      tarefa,
      {
        changes: {
          title: { next: "Etapa de A" },
          description: { next: "" },
          due_on: { next: null },
        },
      },
    ],
    [
      "vincularTarefa",
      tarefa,
      { observed_version: 1, changes: { project: { seen: null, next: projeto } } },
    ],
  ] as const) {
    const feito = await a.comando(comando, { entity_id, ...dados });
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const deA = () =>
    Promise.all(["projects", "project_tasks"].map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();

  for (const [comando, entity_id, changes] of [
    ["editarProjeto", projeto, { name: { seen: "De A", next: "De B" } }],
    ["arquivarProjeto", projeto, { archived: { seen: false, next: true } }],
    ["excluirProjeto", projeto, {}],
    ["vincularTarefa", tarefa, { project: { seen: projeto, next: null } }],
    ["vincularTarefa", ambiente.novoId(), { project: { seen: null, next: null } }],
  ] as const) {
    const feito = await b.comando(comando, { entity_id, observed_version: 2, changes });
    expect(feito.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  for (const [consulta, id] of [
    ["detalheDoProjeto", projeto],
    ["projetoDaTarefa", tarefa],
  ] as const) {
    expect((await b.consulta(consulta, { id })).corpo.data).toBeUndefined();
  }
  expect((await b.consulta("projetos")).corpo.data).toMatchObject({ projetos: [], entregas: [] });
  expect((await b.consulta("projetosDasTarefas")).corpo.data).toEqual({ vinculos: [] });
  expect(await deA()).toEqual(antes);
});

it("B não vê, não desliga e não usa os vínculos de A", async () => {
  const projeto = ambiente.novoId();
  const livro = ambiente.novoId();
  const vinculo = ambiente.novoId();
  const doB = ambiente.novoId();
  await semearBiblioteca(a, livro);
  const ligar = (project: string, target: string) => ({
    project: { next: project },
    kind: { next: "livro" },
    target: { next: target },
  });
  for (const [pessoa, comando, entity_id, changes] of [
    [a, "criarProjeto", projeto, { name: { next: "De A" } }],
    [a, "vincularRegistro", vinculo, ligar(projeto, livro)],
    [b, "criarProjeto", doB, { name: { next: "De B" } }],
  ] as const) {
    const feito = await pessoa.comando(comando, { entity_id, changes });
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const deA = () => linhasDe("project_links", a.titular);
  const antes = await deA();

  for (const [comando, changes] of [
    ["desvincularRegistro", {}],
    ["refazerVinculo", { removed: { seen: true, next: false } }],
  ] as const) {
    const feito = await b.comando(comando, { entity_id: vinculo, observed_version: 1, changes });
    expect(feito.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  // O livro de A e um que não existe respondem igual, também por pedido direto.
  const respostas = [];
  for (const alvo of [livro, ambiente.novoId()]) {
    const feito = await b.comando("vincularRegistro", {
      entity_id: ambiente.novoId(),
      changes: ligar(doB, alvo),
    });
    const { result, code, message } = feito.corpo.receipt;
    respostas.push({ result, code, message });
    expect((await b.consulta("projetosDoRegistro", { tipo: "livro", alvo })).corpo.data).toBe(
      undefined,
    );
  }
  expect(respostas[0]).toEqual(respostas[1]);
  expect(respostas[0]).toMatchObject({ result: "rejected", code: "registro_indisponivel" });
  const noDeA = await b.comando("vincularRegistro", {
    entity_id: ambiente.novoId(),
    changes: ligar(projeto, livro),
  });
  expect(noDeA.corpo.receipt).toMatchObject({ code: "projeto_indisponivel" });
  for (const consulta of ["itensDoProjeto", "registrosVinculaveis"]) {
    expect((await b.consulta(consulta, { id: projeto })).corpo.data).toBeUndefined();
  }
  expect(await deA()).toEqual(antes);
});

it("série e filme de A não se ligam a projeto de B", async () => {
  const projeto = ambiente.novoId();
  const criado = await b.comando("criarProjeto", {
    entity_id: projeto,
    changes: { name: { next: "De B" } },
  });
  expect(criado.corpo.receipt.result).toBe("applied");
  for (const [comando, tipo, medida] of [
    ["criarSerie", "serie", { season_episodes: [8], season: 1, episode: 0 }],
    ["criarFilme", "filme", { duration_minutes: 90, initial_minute: null }],
  ] as const) {
    const obra = ambiente.novoId();
    const campos = { title: "Sintético", release_year: null, ...medida };
    const feita = await a.comando(comando, {
      entity_id: obra,
      changes: Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { next }])),
    });
    expect(feita.corpo.receipt.result, comando).toBe("applied");
    const ligar = await b.comando("vincularRegistro", {
      entity_id: ambiente.novoId(),
      changes: { project: { next: projeto }, kind: { next: tipo }, target: { next: obra } },
    });
    expect(ligar.corpo.receipt, tipo).toMatchObject({ code: "registro_indisponivel" });
  }
});

it("B não vê, não desliga e não usa as notas ligadas às obras de A", async () => {
  const obra = ambiente.novoId();
  const nota = ambiente.novoId();
  const vinculo = ambiente.novoId();
  const obraDeB = ambiente.novoId();
  await semearBiblioteca(a, obra);
  await semearBiblioteca(b, obraDeB);
  const ligar = (work: string) => ({
    work_id: { next: work },
    note_id: { next: nota },
    chapter: { next: null },
    page: { next: null },
    season: { next: null },
    episode: { next: null },
  });
  for (const [comando, entity_id, changes] of [
    [
      "criarNota",
      nota,
      {
        title: { next: "De A" },
        content: { next: documentoDoTexto("De A") },
        notebook_id: { next: null },
      },
    ],
    ["ligarNotaAObra", vinculo, ligar(obra)],
  ] as const) {
    const feito = await a.comando(comando, { entity_id, changes });
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const deA = () => linhasDe("work_notes", a.titular);
  const antes = await deA();

  expect((await b.consulta("notasDasObras")).corpo.data.ligacoes).toEqual([]);
  for (const [comando, changes] of [
    ["desligarNotaDaObra", {}],
    ["religarNotaAObra", { removed: { seen: true, next: false } }],
  ] as const) {
    const feito = await b.comando(comando, { entity_id: vinculo, observed_version: 1, changes });
    expect(feito.corpo.receipt, comando).toMatchObject({ code: "nao_encontrado" });
  }
  // A nota de A não se liga à obra de B, e a obra de A não existe para B.
  for (const [work, code] of [
    [obraDeB, "nota_indisponivel"],
    [obra, "nao_encontrado"],
  ] as const) {
    const feito = await b.comando("ligarNotaAObra", {
      entity_id: ambiente.novoId(),
      changes: ligar(work),
    });
    expect(feito.corpo.receipt, code).toMatchObject({ result: "rejected", code });
  }
  expect(await deA()).toEqual(antes);
});

it("B não vê nem altera a conta que se repete de A", async () => {
  const repeticao = ambiente.novoId();
  const feito = await a.comando("criarRepeticao", {
    entity_id: repeticao,
    changes: {
      name: { next: "De A" },
      amount_cents: { next: 11990 },
      frequency: { next: "mensal" },
      starts_on: { next: "2026-03-18" },
      until_on: { next: null },
      alert_time: { next: null },
    },
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  const antes = await linhasDe("bill_series", a.titular);

  const mudanca = await b.comando("mudarRepeticao", {
    entity_id: repeticao,
    observed_version: 1,
    changes: { paused: { seen: false, next: true } },
  });
  expect(mudanca.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect(await linhasDe("bill_series", a.titular)).toEqual(antes);
});

it("B não vê nem altera o cartão, a compra, o item e o pagamento de A", async () => {
  const cartao = ambiente.novoId();
  const compra = ambiente.novoId();
  const item = ambiente.novoId();
  const pagamento = ambiente.novoId();
  for (const [comando, entity_id, campos] of [
    ["criarCartao", cartao, { name: "De A", closing_day: 25, due_day: 5 }],
    [
      "criarCompra",
      compra,
      {
        card_id: cartao,
        description: "De A",
        category: "outros",
        amount_cents: 30000,
        installments: 1,
        bought_on: "2026-03-10",
      },
    ],
    [
      "lancarNaFatura",
      item,
      {
        card_id: cartao,
        kind: "juros",
        description: "De A",
        category: "juros",
        amount_cents: 100,
        invoice_month: "2026-05",
      },
    ],
    [
      "pagarFatura",
      pagamento,
      {
        card_id: cartao,
        amount_cents: 5000,
        paid_on: "2026-03-16",
        account_id: null,
        ledger_id: null,
        open_cents: 30100,
      },
    ],
  ] as const) {
    const changes = Object.fromEntries(
      Object.entries(campos).map(([campo, next]) => [campo, { next }]),
    );
    const feito = await a.comando(comando, { entity_id, changes });
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const tabelas = [
    "credit_cards",
    "card_purchases",
    "card_items",
    "card_payments",
    "card_payment_parts",
  ];
  const deA = () => Promise.all(tabelas.map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();

  for (const [comando, entity_id, changes] of [
    ["editarCartao", cartao, { name: { seen: "De A", next: "De B" } }],
    ["excluirCompra", compra, {}],
    ["restaurarCompra", compra, { deleted: { seen: true, next: false } }],
    ["excluirItemDaFatura", item, {}],
    ["restaurarItemDaFatura", item, { deleted: { seen: true, next: false } }],
    ["desfazerPagamentoDeFatura", pagamento, { undone: { seen: false, next: true } }],
  ] as const) {
    const resposta = await b.comando(comando, { entity_id, observed_version: 1, changes });
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  // O cartão de A não recebe compra de B.
  const intruso = await b.comando("criarCompra", {
    entity_id: ambiente.novoId(),
    changes: {
      card_id: { next: cartao },
      description: { next: "De B" },
      category: { next: "outros" },
      amount_cents: { next: 1 },
      installments: { next: 1 },
      bought_on: { next: "2026-03-16" },
    },
  });
  expect(intruso.corpo.receipt).toMatchObject({ code: "cartao_indisponivel" });
  expect((await b.consulta("cartoes")).corpo.data).toMatchObject({ cartoes: [] });
  expect((await b.consulta("faturasDoCartao", { id: cartao })).corpo.data ?? null).toBeNull();
  expect(await deA()).toEqual(antes);
});

it("B não vê nem altera o orçamento, a meta e o aporte de A", async () => {
  const orcamento = ambiente.novoId();
  const meta = ambiente.novoId();
  const aporte = ambiente.novoId();
  for (const [comando, entity_id, campos] of [
    ["criarOrcamento", orcamento, { month: "2026-03", limits: { moradia: 90000 } }],
    ["criarMeta", meta, { name: "De A", target_cents: 100000, due_on: "2026-12-31" }],
    ["registrarAporte", aporte, { goal_id: meta, amount_cents: 500, contributed_on: "2026-03-16" }],
  ] as const) {
    const changes = Object.fromEntries(
      Object.entries(campos).map(([campo, next]) => [campo, { next }]),
    );
    const feito = await a.comando(comando, { entity_id, changes });
    expect(feito.corpo.receipt.result, comando).toBe("applied");
  }
  const tabelas = ["budgets", "savings_goals", "goal_contributions"];
  const deA = () => Promise.all(tabelas.map((tabela) => linhasDe(tabela, a.titular)));
  const antes = await deA();

  for (const [comando, entity_id, changes] of [
    ["editarOrcamento", orcamento, { limits: { seen: { moradia: 90000 }, next: {} } }],
    ["editarMeta", meta, { name: { seen: "De A", next: "De B" } }],
    ["excluirMeta", meta, {}],
    ["restaurarMeta", meta, { deleted: { seen: true, next: false } }],
    ["excluirAporte", aporte, {}],
    ["restaurarAporte", aporte, { deleted: { seen: true, next: false } }],
  ] as const) {
    const resposta = await b.comando(comando, { entity_id, observed_version: 1, changes });
    expect(resposta.corpo.receipt, comando).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  }
  // A meta de A não recebe aporte de B.
  const intruso = await b.comando("registrarAporte", {
    entity_id: ambiente.novoId(),
    changes: {
      goal_id: { next: meta },
      amount_cents: { next: 1 },
      contributed_on: { next: "2026-03-16" },
    },
  });
  expect(intruso.corpo.receipt).toMatchObject({ code: "meta_indisponivel" });
  expect((await b.consulta("metasDaConta")).corpo.data).toMatchObject({ metas: [] });
  expect((await b.consulta("orcamentoDoMes", { mes: "2026-03" })).corpo.data).toMatchObject({
    orcamento: { registro: null, limites: {}, limite: 0 },
  });
  expect(await deA()).toEqual(antes);
});

describe.each(ENTIDADES)("$tipo", (entidade) => {
  let deA: string;
  beforeAll(async () => {
    deA = ambiente.novoId();
    const criacao = await a.comando(entidade.criar, {
      entity_id: deA,
      changes: { ...entidade.resto, [entidade.campo]: { next: entidade.valor("De A") } },
    });
    expect(criacao.corpo.receipt.result).toBe("applied");
  });

  /** A mesma resposta, sem o que só ecoa o pedido. */
  const comoB = async (id: string) => {
    const consultas = entidade.detalhe ? [await b.consulta(entidade.detalhe, { id })] : [];
    const edicao = await b.comando(entidade.editar, {
      entity_id: id,
      observed_version: 1,
      changes: { [entidade.campo]: { seen: entidade.valor("De A"), next: entidade.valor("De B") } },
    });
    const exclusao = entidade.excluir
      ? [
          await b.comando(entidade.excluir, {
            entity_id: id,
            observed_version: 1,
            changes: entidade.camposDeExclusao,
          }),
        ]
      : [];
    const proprios = [];
    for (const { comando, changes } of entidade.proprios) {
      proprios.push(await b.comando(comando, { entity_id: id, observed_version: 1, changes }));
    }
    return [...consultas, edicao, ...exclusao, ...proprios].map(({ status, corpo }) => {
      const { request_id: _pedido, receipt, ...resto } = corpo;
      const { operation_id: _operacao, entity_id: _registro, ...recibo } = receipt ?? {};
      return { status, ...resto, recibo };
    });
  };

  it("responde igual para o registro de A e para um identificador que não existe", async () => {
    const antes = await linhasDe(entidade.tabela, a.titular);

    const alheio = await comoB(deA);

    expect(alheio).toEqual(await comoB(ambiente.novoId()));
    expect(alheio).toEqual([
      ...(entidade.detalhe
        ? [
            {
              status: 404,
              error: { code: "nao_encontrado", message: "Registro não encontrado." },
              recibo: {},
            },
          ]
        : []),
      ...[
        entidade.editar,
        ...(entidade.excluir ? [entidade.excluir] : []),
        ...entidade.proprios,
      ].map(() => ({
        status: 200,
        recibo: expect.objectContaining({ result: "rejected", code: "nao_encontrado" }),
      })),
    ]);
    expect(await linhasDe(entidade.tabela, a.titular)).toEqual(antes);
  });

  it("não aparece na lista de B, e o mesmo identificador em B é outro registro", async () => {
    const antes = await linhasDe(entidade.tabela, a.titular);
    expect(
      JSON.stringify((await b.consulta(entidade.lista, entidade.parametrosDaLista)).corpo.data),
    ).not.toContain(deA);

    await b.comando(entidade.criar, {
      entity_id: deA,
      changes: { ...entidade.resto, [entidade.campo]: { next: entidade.valor("De B") } },
    });

    const valorDoDetalhe = async (pessoa: Pessoa) => {
      if (entidade.tipo === "rascunhoGmail") {
        const { data } = (await pessoa.consulta(entidade.lista)).corpo;
        return (data as { id: string; draft: unknown }[]).find(({ id }) => id === deA)?.draft;
      }
      if (entidade.tipo === "itemDoDrive") {
        const { data } = (await pessoa.consulta(entidade.lista)).corpo;
        const itens = data.items as { id: string; name: string }[];
        return itens.find(({ id }) => id === deA)?.name;
      }
      if (entidade.tipo === "caderno") {
        const { data } = (await pessoa.consulta(entidade.lista)).corpo;
        const itens = data.items as { id: string; name: string }[];
        return itens.find(({ id }) => id === deA)?.name;
      }
      if (entidade.tipo === "captura") {
        const { data } = (await pessoa.consulta(entidade.lista)).corpo;
        const itens = data.pendentes as { id: string; text: string }[];
        return itens.find(({ id }) => id === deA)?.text;
      }
      const { data } = (await pessoa.consulta(entidade.detalhe, { id: deA })).corpo;
      if (entidade.tipo === "reserva") return data.schedule;
      if (entidade.tipo === "habito") return data.name;
      if (entidade.tipo === "contaapagar") return data.nome;
      return (entidade.tipo === "evento" ? data.definition : data).title;
    };
    expect(await valorDoDetalhe(b)).toEqual(entidade.valor("De B"));
    expect(await valorDoDetalhe(a)).toEqual(entidade.valor("De A"));
    expect(await linhasDe(entidade.tabela, a.titular)).toEqual(antes);
  });

  it("a mesma operação de A não devolve o recibo dela a B", async () => {
    const envelope = a.envelope(entidade.criar, {
      changes: { ...entidade.resto, [entidade.campo]: { next: entidade.valor("Só de A") } },
    });
    await a.enviar(envelope);
    const deB = {
      ...envelope,
      changes: { ...entidade.resto, [entidade.campo]: { next: entidade.valor("Só de B") } },
    };

    const resposta = await b.enviar(deB);

    // Com o recibo de A à vista, seria repetição com outro conteúdo, recusada com 409.
    expect(resposta.status).toBe(200);
    expect(resposta.corpo.receipt.result).toBe("applied");
    const recibos = await ambiente.comoAdmin(
      "SELECT owner_id FROM operation_receipts WHERE operation_id = $1 ORDER BY recorded_at",
      [envelope.operation_id],
    );
    expect(new Set(recibos.map((recibo) => recibo.owner_id))).toEqual(
      new Set([a.titular, b.titular]),
    );
  });

  it("sem o filtro do código, a política do banco ainda recusa a leitura", async () => {
    const consulta = consultas()[entidade.lista];
    const registro = comandos().find((comando) => comando.entidade.tipo === entidade.tipo)
      ?.entidade as Entidade;

    // O código passa a filtrar pelo titular errado, o de A, dentro da transação de B.
    const enganado = await contexto(b, async (doB) => {
      const comFiltroErrado = { ...doB, titular: a.titular };
      return [
        consulta.montar(
          await consulta.carregar(comFiltroErrado, entidade.parametrosDaLista),
          entidade.parametrosDaLista,
        ),
        await registro.ler(comFiltroErrado, deA as never),
      ];
    });
    expect(enganado).toEqual([entidade.listaVazia, null]);

    // E sem filtro nenhum.
    const donos = await contexto(
      b,
      async ({ banco }) =>
        (
          await sql<{
            owner_id: string;
          }>`SELECT DISTINCT owner_id FROM ${sql.id(entidade.tabela)}`.execute(banco)
        ).rows,
    );
    expect(donos).toEqual([{ owner_id: b.titular }]);
  });
});

describe("toda tabela com dado de pessoa", () => {
  const tabelas = async () =>
    (
      await ambiente.comoAdmin<{ nome: string }>(
        "SELECT tablename AS nome FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
      )
    ).map((linha) => linha.nome);

  it("tem titular, versão e política por linha ligada para o papel da pessoa", async () => {
    const protegidas = await ambiente.comoAdmin<{ nome: string }>(`
      SELECT c.relname AS nome FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND c.relrowsecurity AND c.relforcerowsecurity
        AND (SELECT count(*) FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = c.relname
               AND column_name IN ('owner_id', 'version')) = 2
        AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
                    AND p.tablename = c.relname AND p.roles = '{app_person}'
                    AND p.qual LIKE '%current_owner_id%' AND p.with_check LIKE '%current_owner_id%')
        -- A exceção é só o papel da fila, conferido à parte, logo abaixo.
        AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
                        AND p.tablename = c.relname AND p.permissive = 'PERMISSIVE'
                        AND p.roles <> '{app_worker}'
                        AND p.qual NOT LIKE '%current_owner_id%')
      ORDER BY 1
    `);
    // O marcador é monotônico por conta e sessão: não participa de edição versionada.
    expect(protegidas.map((linha) => linha.nome)).toEqual(
      (await tabelas()).filter(
        (tabela) => !["meeting_withdrawals", "assistant_conversation_withdrawals"].includes(tabela),
      ),
    );
    const marcador = await ambiente.comoAdmin<{ protegida: boolean; versao: boolean }>(`
      SELECT c.relrowsecurity AND c.relforcerowsecurity
             AND EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public'
               AND p.tablename = c.relname AND p.roles = '{app_person}'
               AND p.qual LIKE '%current_owner_id%' AND p.with_check LIKE '%current_owner_id%') AS protegida,
             EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
               AND table_name = c.relname AND column_name = 'version') AS versao
      FROM pg_class c WHERE c.oid IN ('public.meeting_withdrawals'::regclass, 'public.assistant_conversation_withdrawals'::regclass)
    `);
    expect(marcador).toEqual([
      { protegida: true, versao: false },
      { protegida: true, versao: false },
    ]);
  });

  it("só o executor da fila atravessa contas, e só nestas tabelas e colunas", async () => {
    // O papel da exclusão tem política própria, presa ao titular da transação como a da pessoa,
    // e o executor não é membro dele. Restritiva só estreita.
    const daExclusao = await ambiente.comoAdmin<{ presa: boolean }>(`
      SELECT coalesce(qual, '') LIKE '%current_owner_id%'
             AND coalesce(with_check, '') LIKE '%current_owner_id%' AS presa
        FROM pg_policies WHERE schemaname = 'public' AND roles = '{app_eraser}'
    `);
    const exclusaoDaDelegacao = await ambiente.comoAdmin<{ tablename: string }>(`
      SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND roles = '{app_eraser}'
        AND tablename IN ('project_clickup_tasks', 'project_delegations') ORDER BY tablename
    `);
    expect(exclusaoDaDelegacao.map(({ tablename }) => tablename)).toEqual([
      "project_clickup_tasks",
      "project_delegations",
    ]);
    expect(daExclusao.length).toBeGreaterThan(30);
    expect(daExclusao.filter(({ presa }) => !presa)).toEqual([]);
    expect(
      await ambiente.comoAdmin(
        `SELECT pg_has_role('app_worker', 'app_eraser', 'MEMBER') AS apaga,
                pg_has_role('app_worker', 'app_person', 'MEMBER') AS pessoa`,
      ),
    ).toEqual([{ apaga: false, pessoa: false }]);
    // A fila usa funções restritas; não conserva privilégios diretos por coluna.
    expect(
      await ambiente.comoAdmin(`
      SELECT has_any_column_privilege('app_worker', 'public.account_erasures', 'SELECT') AS le,
             has_any_column_privilege('app_worker', 'public.account_erasures', 'UPDATE') AS altera
    `),
    ).toEqual([{ le: false, altera: false }]);
    const politicas = await ambiente.comoAdmin<{ regra: string }>(`
      SELECT concat_ws(' ', tablename, cmd, roles::text) AS regra FROM pg_policies
      WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
        AND roles <> '{app_person}' AND roles <> '{app_eraser}' ORDER BY 1
    `);
    expect(politicas.map((linha) => linha.regra)).toEqual([
      "accounts SELECT {app_worker}",
      "change_log DELETE {app_worker}",
      "change_log SELECT {app_worker}",
      "draft_keys DELETE {app_worker}",
      "draft_keys SELECT {app_worker}",
      "jobs DELETE {app_worker}",
      "jobs SELECT {app_worker}",
      "jobs UPDATE {app_worker}",
      // O executor vê somente titular e horário das intenções ainda pendentes.
      "notices SELECT {app_worker}",
      "operation_receipts DELETE {app_worker}",
      "operation_receipts SELECT {app_worker}",
      "private_access_attempts DELETE {app_worker}",
      "private_access_attempts SELECT {app_worker}",
      "private_access_epochs DELETE {app_worker}",
      "private_access_epochs SELECT {app_worker}",
      "private_access_passes DELETE {app_worker}",
      "private_access_passes SELECT {app_worker}",
    ]);

    const alcance = await ambiente.comoAdmin<{ linha: string }>(`
      SELECT concat_ws(' ', c.relname, poder, string_agg(a.attname, ',' ORDER BY a.attname)) AS linha
      FROM pg_class c
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS poder
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND has_column_privilege('app_worker', c.oid, a.attnum, poder)
      GROUP BY c.relname, poder
      UNION ALL
      SELECT concat_ws(' ', c.relname, 'DELETE') FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND has_table_privilege('app_worker', c.oid, 'DELETE, TRUNCATE')
      ORDER BY 1
    `);
    expect(alcance.map((linha) => linha.linha)).toEqual([
      "accounts SELECT owner_id",
      "change_log DELETE",
      "change_log SELECT changed_at",
      "draft_keys DELETE",
      "draft_keys SELECT expires_at",
      "jobs DELETE",
      "jobs SELECT attempts,connection_id,created_at,duration_ms,entity_id,entity_type,error_code,error_type,finished_at,id,kind,lease_until,owner_id,run_at,seq,status,version",
      "jobs UPDATE attempts,duration_ms,error_code,error_type,finished_at,lease_until,run_at,status,version",
      "notices SELECT due_at,email_pending,owner_id,snoozed_until",
      "operation_receipts DELETE",
      "operation_receipts SELECT recorded_at",
      "private_access_attempts DELETE",
      "private_access_attempts SELECT blocked_until,updated_at",
      "private_access_epochs DELETE",
      "private_access_epochs SELECT updated_at",
      "private_access_passes DELETE",
      "private_access_passes SELECT expires_at",
    ]);
    // A leitura de ctid é só para limitar cada lote; não concede os outros campos privados.
    const posicoes = await ambiente.comoAdmin<{ tabela: string }>(`
      SELECT relname AS tabela FROM pg_class
      WHERE relnamespace = 'public'::regnamespace
        AND relname IN ('private_access_attempts', 'private_access_epochs', 'private_access_passes')
        AND has_column_privilege('app_worker', oid, 'ctid', 'SELECT')
      ORDER BY relname
    `);
    expect(posicoes.map(({ tabela }) => tabela)).toEqual([
      "private_access_attempts",
      "private_access_epochs",
      "private_access_passes",
    ]);
  });

  it("o serviço usa o esquema só para chamar funções, sem tocar em tabela", async () => {
    const tocadas = await ambiente.comoAdmin(`
      SELECT c.relname FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND (has_any_column_privilege('app_service', c.oid, 'SELECT, INSERT, UPDATE')
             OR has_table_privilege('app_service', c.oid, 'DELETE, TRUNCATE'))
    `);
    expect(tocadas).toEqual([]);
    const funcoes = await ambiente.comoAdmin<{ nome: string }>(`
      SELECT p.proname AS nome FROM pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND p.prorettype <> 'trigger'::regtype
        AND has_function_privilege('app_service', p.oid, 'EXECUTE')
      ORDER BY 1
    `);
    expect(funcoes.map(({ nome }) => nome)).toEqual([
      "conta_ativa_para_limpeza",
      "conta_ativa_para_renovacao",
      "conta_recuperavel",
      "current_owner_id",
      "limpar_alteracao_clickup",
      "limpar_operacao_da_conexao",
      "omitir_nomes_da_operacao",
      "referencia_atividade",
    ]);
    // A de omitir nomes fica aberta porque só devolve o que recebe, sem os nomes. Roda com os
    // direitos de quem chama, que no serviço não lê tabela nenhuma.
    const [omissao] = await ambiente.comoAdmin<{ definidora: boolean; volatilidade: string }>(`
      SELECT prosecdef AS definidora, provolatile AS volatilidade FROM pg_proc
      WHERE pronamespace = 'public'::regnamespace AND proname = 'omitir_nomes_da_operacao'
    `);
    expect(omissao).toEqual({ definidora: false, volatilidade: "i" });
  });

  it("leva o titular junto em toda referência", async () => {
    const semTitular = await ambiente.comoAdmin(`
      SELECT conrelid::regclass::text AS tabela, conname FROM pg_constraint
      WHERE contype = 'f' AND connamespace = 'public'::regnamespace
        AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = conrelid
                        AND attnum = ANY (conkey) AND attname = 'owner_id')
    `);
    expect(semTitular).toEqual([]);
  });

  /** Uma linha em cada tabela do ClickUp, sem simulador: aqui só importa de quem ela é. */
  async function semearClickUp(pessoa: Pessoa) {
    const conexao = ambiente.novoId();
    const tarefaExterna = ambiente.novoId();
    const dono = pessoa.titular;
    await contexto(pessoa, async ({ banco }) => {
      const canal = ambiente.novoId();
      const projeto = ambiente.novoId();
      for (const linha of [
        sql`INSERT INTO projects (owner_id, id, name, created_at, changed_at, changed_channel)
          VALUES (${dono}, ${projeto}, 'Projeto sintético', now(), now(), 'web')`,
        sql`INSERT INTO project_clickup_tasks (owner_id, task_id, project_id, version, changed_at, changed_channel)
          VALUES (${dono}, ${tarefaExterna}, ${projeto}, 1, now(), 'web')`,
        sql`INSERT INTO project_delegations (owner_id, id, task_id, connection_id, project_id, recipients, removed_self, created_at, version)
          VALUES (${dono}, ${ambiente.novoId()}, ${tarefaExterna}, ${conexao}, ${projeto}, '["Pessoa sintética"]'::jsonb, true, now(), 1)`,
        sql`INSERT INTO connections (owner_id, id, service, external_id, label, connected_at, changed_at, changed_channel)
          VALUES (${dono}, ${conexao}, 'clickup', 'externa', 'Conta de A', now(), now(), 'web')`,
        sql`INSERT INTO clickup_task_links (owner_id, id, workspace_id, external_id)
          VALUES (${dono}, ${tarefaExterna}, 'espaco', 'externa')`,
        sql`INSERT INTO clickup_task_access (owner_id, task_id, connection_id, content)
          VALUES (${dono}, ${tarefaExterna}, ${conexao}, '{}'::jsonb)`,
        sql`INSERT INTO clickup_task_positions (owner_id, task_id, position)
          VALUES (${dono}, ${tarefaExterna}, repeat('4', 32))`,
        sql`INSERT INTO clickup_private_notes (owner_id, task_id, version, text, changed_at, changed_channel)
          VALUES (${dono}, ${tarefaExterna}, 1, 'anotação sintética', now(), 'web')`,
        sql`INSERT INTO clickup_catalog (owner_id, id, connection_id, workspace_id, kind, external_id, space_id, name, changed_at, changed_channel)
          VALUES (${dono}, ${ambiente.novoId()}, ${conexao}, 'espaco', 'list', 'lista', 'area', 'De A', now(), 'web')`,
        sql`INSERT INTO clickup_loads (owner_id, id, connection_id, workspace_id, generation, assignee_id, selected_lists, closed_since, started_at)
          VALUES (${dono}, ${ambiente.novoId()}, ${conexao}, 'espaco', 1, 'pessoa', '[]'::jsonb, now(), now())`,
        sql`INSERT INTO clickup_load_items (owner_id, connection_id, workspace_id, external_id, content)
          VALUES (${dono}, ${conexao}, 'espaco', 'externa', '{}'::jsonb)`,
        sql`INSERT INTO clickup_discoveries (owner_id, id, connection_id, generation, started_at)
          VALUES (${dono}, ${ambiente.novoId()}, ${conexao}, 1, now())`,
        sql`INSERT INTO clickup_status_groups (owner_id, id, connection_id, workspace_id, original_status, local_group, changed_at, changed_channel)
          VALUES (${dono}, ${ambiente.novoId()}, ${conexao}, 'espaco', 'aberta', 'open', now(), 'web')`,
        sql`INSERT INTO clickup_notice_channels (owner_id, id, connection_id, workspace_id, generation, health, checked_at)
          VALUES (${dono}, ${canal}, ${conexao}, 'espaco', 1, 'active', now())`,
        sql`INSERT INTO clickup_notice_events (owner_id, channel_id, event_id, task_id, sequence, received_at)
          VALUES (${dono}, ${canal}, 'aviso', 'externa', 1, now())`,
        sql`INSERT INTO clickup_notice_watermarks (owner_id, channel_id, task_id, sequence)
          VALUES (${dono}, ${canal}, 'externa', 1)`,
        sql`INSERT INTO clickup_notice_pending (owner_id, channel_id, task_id, sequence)
          VALUES (${dono}, ${canal}, 'externa', 1)`,
        sql`INSERT INTO clickup_notice_losses (owner_id, task_id, connection_id, lost_at)
          VALUES (${dono}, ${tarefaExterna}, ${conexao}, now())`,
      ])
        await linha.execute(banco);
    });
  }

  /** A confirmação está desligada; são linhas sintéticas para provar a política do banco. */
  async function semearExtrato(pessoa: Pessoa) {
    const conta = ambiente.novoId();
    const lote = ambiente.novoId();
    const feita = await pessoa.comando("criarContaBancaria", {
      entity_id: conta,
      changes: {
        name: { next: "Conta sintética" },
        kind: { next: "corrente" },
        initial_cents: { next: 0 },
      },
    });
    expect(feita.corpo.receipt.result).toBe("applied");
    await contexto(pessoa, async ({ banco }) => {
      await sql`INSERT INTO statement_import_maps (owner_id, account_id, mapping, changed_at, ofx_bank_id, ofx_branch_id, ofx_account_id)
        VALUES (${pessoa.titular}, ${conta}, '{"data":"dia_mes_ano"}'::jsonb, now(), '001', '123', '007')`.execute(
        banco,
      );
      await sql`INSERT INTO statement_import_batches (owner_id, id, account_id, created_at, changed_at, changed_channel)
        VALUES (${pessoa.titular}, ${lote}, ${conta}, now(), now(), 'web')`.execute(banco);
      await sql`INSERT INTO statement_import_rows (owner_id, batch_id, account_id, row_number,
        occurred_on, description, amount_cents, occurrence, action, ofx_bank_id, ofx_branch_id, ofx_account_id, ofx_fitid)
        VALUES (${pessoa.titular}, ${lote}, ${conta}, 1, '2026-03-16', 'Compra sintética', -500, 1, 'create', '001', '123', '007', 'sintetico')`.execute(
        banco,
      );
    });
    return { conta, lote };
  }

  it("as três tabelas de extrato isolam as linhas de A e B, inclusive na inserção", async () => {
    const deA = await semearExtrato(a);
    await semearExtrato(b);
    const outraConta = ambiente.novoId();
    expect(
      (
        await a.comando("criarContaBancaria", {
          entity_id: outraConta,
          changes: {
            name: { next: "Outra conta sintética" },
            kind: { next: "corrente" },
            initial_cents: { next: 0 },
          },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
    for (const tabela of [
      "statement_import_maps",
      "statement_import_batches",
      "statement_import_rows",
    ]) {
      const antes = await linhasDe(tabela, a.titular);
      const vistas = await contexto(b, ({ banco }) =>
        sql<{ owner_id: string; version: number }>`
        SELECT owner_id, version FROM ${sql.id(tabela)} WHERE owner_id IN (${a.titular}, ${b.titular})
      `.execute(banco),
      );
      expect(vistas.rows.length, tabela).toBeGreaterThan(0);
      expect(
        vistas.rows.every(({ owner_id }) => owner_id === b.titular),
        tabela,
      ).toBe(true);
      expect(
        vistas.rows.every(({ version }) => version === 1),
        tabela,
      ).toBe(true);
      const proprias = await contexto(b, ({ banco }) =>
        sql<{ version: number }>`
        UPDATE ${sql.id(tabela)} SET version = version + 1 WHERE owner_id = ${b.titular} RETURNING version
      `.execute(banco),
      );
      expect(proprias.rows.length, tabela).toBeGreaterThan(0);
      expect(
        proprias.rows.every(({ version }) => version === 2),
        tabela,
      ).toBe(true);
      await expect(
        contexto(b, ({ banco }) =>
          sql`
        UPDATE ${sql.id(tabela)} SET version = 0 WHERE owner_id = ${b.titular}
      `.execute(banco),
        ),
      ).rejects.toMatchObject({ code: "23514" });
      for (const escrita of [
        sql`UPDATE ${sql.id(tabela)} SET version = version + 1 WHERE owner_id = ${a.titular} RETURNING owner_id`,
        sql`DELETE FROM ${sql.id(tabela)} WHERE owner_id = ${a.titular} RETURNING owner_id`,
      ]) {
        const resposta = await contexto(b, ({ banco }) => escrita.execute(banco));
        expect(resposta.rows, tabela).toEqual([]);
      }
      expect(await linhasDe(tabela, a.titular), tabela).toEqual(antes);
    }
    for (const insercao of [
      sql`INSERT INTO statement_import_maps (owner_id, account_id, mapping, changed_at)
        VALUES (${a.titular}, ${outraConta}, '{}'::jsonb, now())`,
      sql`INSERT INTO statement_import_batches (owner_id, id, account_id, created_at, changed_at, changed_channel)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${deA.conta}, now(), now(), 'web')`,
      sql`INSERT INTO statement_import_rows (owner_id, batch_id, account_id, row_number, occurred_on,
        description, amount_cents, occurrence, action)
        VALUES (${a.titular}, ${deA.lote}, ${deA.conta}, 2, '2026-03-16', 'Outra linha sintética', -100, 1, 'create')`,
    ]) {
      await expect(contexto(b, ({ banco }) => insercao.execute(banco))).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it("não mostra a B nem deixa B mexer em linha de A", async () => {
    const tarefa = ambiente.novoId();
    await a.comando("criarTarefa", {
      entity_id: tarefa,
      changes: {
        title: { next: "Com lugar no quadro" },
        description: { next: "" },
        due_on: { next: null },
      },
    });
    const movimento = await a.comando("moverTarefa", {
      entity_id: tarefa,
      observed_version: 1,
      changes: {
        board_move: {
          seen: null,
          next: { source_column: "open", column: "done", before_id: null },
        },
      },
    });
    expect(movimento.corpo.receipt.result).toBe("applied");
    await contexto(a, ({ banco }) =>
      sql`INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
          VALUES (${a.titular}, ${ambiente.novoId()}, 'x', 'x', ${ambiente.novoId()}, now())`.execute(
        banco,
      ),
    );
    const objeto = ambiente.novoId();
    const versao = ambiente.novoId();
    await contexto(a, async ({ banco }) => {
      await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
        VALUES (${a.titular}, ${objeto}, 'exemplo', 'sintetico.pdf', now())`.execute(banco);
      const chaves = await sql<{ storage_key: string }>`
        INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
        VALUES (${a.titular}, ${objeto}, ${versao}, 'arrival')
        RETURNING storage_key
      `.execute(banco);
      await sql`INSERT INTO stored_versions
        (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size,
         declared_sha256, created_at, expires_at)
        VALUES (${a.titular}, ${versao}, ${objeto}, 1, ${ambiente.novoId()}, 'sintetico.pdf', ${chaves.rows[0]?.storage_key},
          1, ${Buffer.alloc(32)}, now(), now() + interval '15 minutes')`.execute(banco);
    });
    await contexto(a, ({ banco }) =>
      sql`INSERT INTO external_operations (owner_id, id, kind, provider, connection_id, content,
            proposed_at, changed_at, changed_channel)
          VALUES (${a.titular}, ${ambiente.novoId()}, 'x', 'x', ${ambiente.novoId()}, '{}',
            now(), now(), 'web')`.execute(banco),
    );
    // A marca e a pausa só nascem por comando do próprio titular.
    const habitoDeA = ambiente.novoId();
    for (const [comando, dados] of [
      [
        "criarHabito",
        {
          changes: { name: { next: "De A" }, weekly_target: { next: 3 }, icon: { next: "target" } },
        },
      ],
      [
        "marcarDia",
        { observed_version: 1, changes: { day_2026_03_16: { seen: false, next: true } } },
      ],
      ["pausarHabito", { observed_version: 2, changes: { paused: { seen: false, next: true } } }],
    ] as const) {
      const feito = await a.comando(comando, { entity_id: habitoDeA, ...dados });
      expect(feito.corpo.receipt.result).toBe("applied");
    }
    const capturada = await a.comando("criarCaptura", {
      entity_id: ambiente.novoId(),
      changes: { text: { next: "Captura de A" } },
    });
    expect(capturada.corpo.receipt.result).toBe("applied");
    // Um aviso pedido e um tipo mexido, para as três tabelas de avisos terem linha de A.
    const comPrazo = ambiente.novoId();
    const notaDeA = ambiente.novoId();
    const contaDeA = ambiente.novoId();
    const metaDeA = ambiente.novoId();
    const cartaoDeA = ambiente.novoId();
    for (const [comando, dados] of [
      [
        "criarNota",
        {
          entity_id: notaDeA,
          changes: {
            title: { next: "De A" },
            content: { next: documentoDoTexto("De A") },
            notebook_id: { next: null },
          },
        },
      ],
      [
        "guardarVersaoDaNota",
        {
          changes: {
            note_id: { next: notaDeA },
            title: { next: "De A" },
            content: { next: documentoDoTexto("Outra de A") },
          },
        },
      ],
      [
        "criarTarefa",
        {
          entity_id: comPrazo,
          changes: {
            title: { next: "Com aviso" },
            description: { next: "" },
            due_on: { next: "2027-03-18" },
          },
        },
      ],
      [
        "marcarAviso",
        {
          entity_id: comPrazo,
          changes: {
            item_type: { next: "tarefa" },
            lead: { next: "na_hora" },
            hour: { next: null },
          },
        },
      ],
      [
        "criarContaAPagar",
        {
          entity_id: contaDeA,
          changes: {
            name: { next: "De A" },
            amount_cents: { next: 14800 },
            due_on: { next: "2027-03-18" },
            alert_time: { next: null },
          },
        },
      ],
      [
        "pagarConta",
        {
          entity_id: contaDeA,
          observed_version: 1,
          changes: { paid_on: { seen: null, next: "2026-03-16" } },
        },
      ],
      [
        "criarContaBancaria",
        {
          changes: {
            name: { next: "De A" },
            kind: { next: "corrente" },
            initial_cents: { next: 100000 },
          },
        },
      ],
      [
        "criarRepeticao",
        {
          changes: {
            name: { next: "De A" },
            amount_cents: { next: 11990 },
            frequency: { next: "mensal" },
            starts_on: { next: "2027-03-18" },
            until_on: { next: null },
            alert_time: { next: null },
          },
        },
      ],
      [
        "criarOrcamento",
        { changes: { month: { next: "2026-04" }, limits: { next: { lazer: 1000 } } } },
      ],
      [
        "criarMeta",
        {
          entity_id: metaDeA,
          changes: {
            name: { next: "De A" },
            target_cents: { next: 100000 },
            due_on: { next: "2027-03-18" },
          },
        },
      ],
      [
        "registrarAporte",
        {
          changes: {
            goal_id: { next: metaDeA },
            amount_cents: { next: 500 },
            contributed_on: { next: "2026-03-16" },
          },
        },
      ],
      [
        "criarCartao",
        {
          entity_id: cartaoDeA,
          changes: { name: { next: "De A" }, closing_day: { next: 25 }, due_day: { next: 5 } },
        },
      ],
      [
        "criarCompra",
        {
          changes: {
            card_id: { next: cartaoDeA },
            description: { next: "De A" },
            category: { next: "outros" },
            amount_cents: { next: 30000 },
            installments: { next: 1 },
            bought_on: { next: "2026-03-10" },
          },
        },
      ],
      [
        "pagarFatura",
        {
          changes: {
            card_id: { next: cartaoDeA },
            amount_cents: { next: 30000 },
            paid_on: { next: "2026-03-16" },
            account_id: { next: null },
            ledger_id: { next: null },
            open_cents: { next: 30000 },
          },
        },
      ],
      [
        "mudarValoresOcultos",
        {
          entity_id: a.titular,
          observed_version: 1,
          changes: { hidden: { seen: false, next: true } },
        },
      ],
      [
        "criarPreferenciaDeAviso",
        { changes: { item_type: { next: "tarefa" }, enabled: { next: true } } },
      ],
    ] as const) {
      const feito = await a.comando(comando, dados);
      expect(feito.corpo.receipt.result, comando).toBe("applied");
    }
    const armazenamento = criarArmazenamentoEmMemoria({
      agora: () => new Date(ambiente.relogio.agora()),
    });
    const pacote = criarExportacao(ambiente.fontes, {
      armazenamento,
      exclusoes: FORA_DA_EXPORTACAO,
    });
    await contexto(a, pacote.pedir);
    await criarExecutor({ ...ambiente.fontes, modulos: [pacote.modulo] }).executar();
    // O retrato sai assim que os lotes terminam. Simule uma linha ainda em uso antes de testar B.
    await contexto(a, ({ banco }) =>
      sql`
      INSERT INTO account_export_file_plan (owner_id, export_id, position, metadata)
      SELECT owner_id, id, 1, '{}'::jsonb FROM account_exports WHERE owner_id = ${a.titular}
    `.execute(banco),
    );
    await contexto(a, async ({ banco }) => {
      const envelope = Buffer.alloc(61);
      envelope[0] = 1;
      const resumo = Buffer.alloc(32);
      await sql`INSERT INTO vaults (
        owner_id, id, vault_id, version, format, state, kdf, password_salt,
        password_envelope, password_verifier_hash, recovery_envelope, recovery_verifier_hash,
        key_proof_hash, pass_proof_hash, changed_at, changed_channel
      ) VALUES (
        ${a.titular}, ${ambiente.novoId()}, ${ambiente.novoId()}, 1, 1, 'unconfirmed', '{}',
        ${Buffer.alloc(16)}, ${envelope}, ${resumo}, ${envelope}, ${resumo}, ${resumo},
        ${resumo}, now(), 'web'
      )`.execute(banco);
      const item = Buffer.alloc(285);
      item[0] = 1;
      await sql`INSERT INTO vault_items (owner_id, item_id, version, envelope, changed_at, changed_channel)
        VALUES (${a.titular}, ${ambiente.novoId()}, 1, ${item}, now(), 'web')`.execute(banco);
      await sql`INSERT INTO vault_retired_ids (owner_id, vault_id)
        VALUES (${a.titular}, ${ambiente.novoId()})`.execute(banco);
    });
    const recursoDoControle = ambiente.novoId();
    await contexto(a, async ({ banco }) => {
      await sql`INSERT INTO private_access_attempts (owner_id, scope, resource_id, channel)
        VALUES (${a.titular}, 'sintetico', ${recursoDoControle}, 'senha')`.execute(banco);
      const epoca = await sql<{
        epoch: string;
      }>`INSERT INTO private_access_epochs (owner_id, scope, resource_id)
        VALUES (${a.titular}, 'sintetico', ${recursoDoControle}) RETURNING epoch`.execute(banco);
      await sql`INSERT INTO private_access_passes
        (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
        VALUES (${a.titular}, 'sintetico', ${recursoDoControle}, 1, ${epoca.rows[0]?.epoch},
          ${"A".repeat(43)}, ${Buffer.alloc(32)}, now() + interval '5 minutes')`.execute(banco);
    });
    const conexao = ambiente.novoId();
    const calendarioGoogle = ambiente.novoId();
    await contexto(a, async ({ banco }) => {
      await sql`INSERT INTO connections (owner_id, id, service, external_id, label, connected_at,
          changed_at, changed_channel)
        VALUES (${a.titular}, ${conexao}, 'google', 'x', 'x', now(), now(), 'web')`.execute(banco);
      await sql`INSERT INTO connection_permissions (owner_id, connection_id, permission)
        VALUES (${a.titular}, ${conexao}, 'consultar_calendarios')`.execute(banco);
      await sql`INSERT INTO google_calendars (owner_id, id, connection_id, external_id, name, changed_at, changed_channel)
        VALUES (${a.titular}, ${calendarioGoogle}, ${conexao}, 'agenda-sintetica', 'Agenda sintética', now(), 'web')`.execute(
        banco,
      );
      await sql`INSERT INTO google_drive_items (owner_id, id, connection_id, external_id, created_at, changed_at, changed_channel)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${conexao}, 'arquivo-sintetico', now(), now(), 'web')`.execute(
        banco,
      );
      await sql`INSERT INTO drive_copies (owner_id, id, connection_id, item_id, generation,
          source_version, format, object_id, version_id, final_operation_id, created_at, changed_at,
          changed_channel)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${conexao}, ${ambiente.novoId()}, 1, '1',
          'original', ${ambiente.novoId()}, ${ambiente.novoId()}, ${ambiente.novoId()}, now(), now(),
          'web')`.execute(banco);
      await sql`INSERT INTO google_events (owner_id, id, calendar_id, external_id, title, start_day, end_day, changed_at)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${calendarioGoogle}, 'evento-sintetico', 'Evento sintético', '2026-03-16', '2026-03-17', now())`.execute(
        banco,
      );
      await sql`INSERT INTO agenda_google_preferences (owner_id,version,own_visible,hidden_connections,categories,changed_at,changed_channel)
        VALUES (${a.titular}, 2, true, ARRAY[${conexao}]::uuid[], '{"convite-sintetico":"work"}'::jsonb, now(), 'web')`.execute(
        banco,
      );
      await sql`INSERT INTO google_event_loads (owner_id, calendar_id, generation, connection_generation, full_reload, since_at, page_token, payload, started_at)
        VALUES (${a.titular}, ${calendarioGoogle}, ${ambiente.novoId()}, 1, true, now(), 'pagina-sintetica', '[{"title":"Evento temporário"}]'::jsonb, now())`.execute(
        banco,
      );
      await sql`INSERT INTO connection_requests (owner_id, id, service, state_hash, session_hash,
          created_at, expires_at)
        VALUES (${a.titular}, ${ambiente.novoId()}, 'x', ${Buffer.alloc(32, 1)},
          ${Buffer.alloc(32, 2)}, now(), now() + interval '10 minutes')`.execute(banco);
      await ambiente.comoAdmin(
        `INSERT INTO account_erasures (owner_id, reason, started_at, retry_at)
         VALUES ($1, 'pedido', now(), now() + interval '1 day')`,
        [a.titular],
      );
      await sql`INSERT INTO connection_request_starts (owner_id, id, session_hash, created_at)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${Buffer.alloc(32, 2)}, now())`.execute(banco);
      await sql`INSERT INTO connection_revocations (owner_id, id, service, external_id)
        VALUES (${a.titular}, ${ambiente.novoId()}, 'x', 'x')`.execute(banco);
      await sql`INSERT INTO connection_account_deletions (owner_id, started_at)
        VALUES (${a.titular}, now())`.execute(banco);
    });
    const publicacao = ambiente.novoId();
    await contexto(a, ({ banco }) =>
      sql`INSERT INTO meeting_publications (owner_id, id, session_id, client_id, notice_version, authorized_at)
        VALUES (${a.titular}, ${publicacao}, ${ambiente.novoId()}, 'cliente-sintetico', '1', now())`.execute(
        banco,
      ),
    );
    await contexto(a, async ({ banco }) => {
      const documento = ambiente.novoId();
      await sql`
        INSERT INTO drive_entries (owner_id, id, name, modified_at, channel)
        VALUES (${a.titular}, ${documento}, 'Transcrição sintética', now(), 'timbro')
      `.execute(banco);
      await sql`
        INSERT INTO drive_transcripts (owner_id, id, content, stored_size)
        VALUES (${a.titular}, ${documento}, '{}'::jsonb, 2)
      `.execute(banco);
      await sql`INSERT INTO meeting_search_entries (owner_id, transcript_id, id, source_revision, words)
        VALUES (${a.titular}, ${documento}, ${ambiente.novoId()}, 1, ' fala sintetica')`.execute(
        banco,
      );
      await sql`
        INSERT INTO meeting_summary_state (owner_id, id, source_revision, status, estimated_cents, changed_at)
        VALUES (${a.titular}, ${documento}, 1, 'pronto', 1, now())
      `.execute(banco);
      await sql`
        INSERT INTO meeting_derivatives (owner_id, id, transcript_id, source_revision, kind, content, created_at)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${documento}, 1, 'resumo',
          ${JSON.stringify({ pontos: [{ texto: "Resumo sintético de A", falas: [ambiente.novoId()] }] })}::jsonb, now())
      `.execute(banco);
      await sql`
        INSERT INTO meeting_delivery_keys (owner_id, client_id, id, publication_id, received_at)
        VALUES (${a.titular}, 'cliente-sintetico', ${ambiente.novoId()}, ${publicacao}, now())
      `.execute(banco);
      // A regra, a referência e o vínculo de calendário, sobre o calendário de A gravado acima.
      const regra = ambiente.novoId();
      await sql`
        INSERT INTO meeting_calendar_rules (owner_id, id, calendar_id, changed_at)
        SELECT owner_id, ${regra}, id, now() FROM google_calendars
         WHERE owner_id = ${a.titular} LIMIT 1
      `.execute(banco);
      await sql`
        INSERT INTO meeting_occurrence_refs (owner_id, id, rule_id, rule_version, device_id,
          occurrence_key, occurrence_version, starts_at, ends_at, expires_at)
        VALUES (${a.titular}, ${ambiente.novoId()}, ${regra}, 1, ${"a".repeat(43)},
          'ocorrencia-sintetica', 'v1', now(), now(), now())
      `.execute(banco);
      await sql`
        INSERT INTO meeting_event_links (owner_id, document_id, calendar_id, occurrence_key,
          occurrence_version, starts_at, ends_at, changed_at, changed_channel)
        SELECT owner_id, ${documento}, id, 'ocorrencia-sintetica', 'v1', now(), now(), now(), 'web'
          FROM google_calendars WHERE owner_id = ${a.titular} LIMIT 1
      `.execute(banco);
    });
    await contexto(a, async ({ banco }) => {
      await sql`INSERT INTO ai_permissions (owner_id, id, source_module, policy, enabled, version,
          changed_at, changed_channel)
        VALUES (${a.titular}, ${ambiente.novoId()}, 'tarefas', 'prova', TRUE, 1, now(), 'web')`.execute(
        banco,
      );
      await sql`INSERT INTO ai_usage (owner_id, id, month, requested_at, sources, reserved_cents)
        VALUES (${a.titular}, ${ambiente.novoId()}, '2026-03', now(), ARRAY['modulo:tarefas'], 1)`.execute(
        banco,
      );
      await sql`INSERT INTO assistant_proposals (owner_id, id, origin, action, risk, input,
          dedupe_key, title, destination, state, created_at, changed_at, changed_channel)
        VALUES (${a.titular}, ${ambiente.novoId()}, 'assistente', 'tarefas.criar', 'reversivel',
          '{}', 'ensaio', 'Proposta de A', 'Tarefas', 'pendente', now(), now(), 'assistente')`.execute(
        banco,
      );
    });
    await contexto(a, ({ banco }) =>
      sql`INSERT INTO draft_keys (owner_id, browser_hash, key_bytes, trusted, expires_at)
        VALUES (${a.titular}, ${"x".repeat(43)}, ${Buffer.alloc(32, 1)}, true, now() + interval '30 days')`.execute(
        banco,
      ),
    );
    const contaAntes = await a.consulta("minhaConta");
    const aparencia = contaAntes.corpo.data.aparencia;
    const escolha = await a.comando("mudarAparencia", {
      entity_id: a.titular,
      observed_version: aparencia.version,
      changes: { transparency: { seen: aparencia.transparency, next: !aparencia.transparency } },
    });
    expect(escolha.corpo.receipt.result).toBe("applied");
    const projetoDeA = ambiente.novoId();
    const livroDeA = ambiente.novoId();
    await semearBiblioteca(a, livroDeA);
    for (const [comando, entity_id, dados] of [
      [
        "criarEscolhaDeModulo",
        ambiente.novoId(),
        {
          changes: {
            module: { next: "habitos" },
            hidden: { next: true },
            disabled: { next: false },
          },
        },
      ],
      ["criarProjeto", projetoDeA, { changes: { name: { next: "De A" } } }],
      [
        "vincularTarefa",
        comPrazo,
        { observed_version: 1, changes: { project: { seen: null, next: projetoDeA } } },
      ],
      [
        "vincularRegistro",
        ambiente.novoId(),
        {
          changes: {
            project: { next: projetoDeA },
            kind: { next: "livro" },
            target: { next: livroDeA },
          },
        },
      ],
    ] as const) {
      const feito = await a.comando(comando, { entity_id, ...dados });
      expect(feito.corpo.receipt.result, comando).toBe("applied");
    }
    // O índice da busca nasce na fila; a linha dos abertos, no comando.
    await contexto(a, ({ banco }) =>
      sql`INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
          VALUES (${a.titular}, 'tarefa', ${comPrazo}, ' com aviso', ' com aviso', now())`.execute(
        banco,
      ),
    );
    const aberta = await a.comando("registrarAbertura", {
      changes: { record_type: { next: "tarefa" }, record_id: { next: comPrazo } },
    });
    expect(aberta.corpo.receipt.result).toBe("applied");
    await semearClickUp(a);
    // O caso dos atalhos, acima, já gravou os de A: vale a versão que está lá.
    const atalhos = (await a.consulta("atalhos")).corpo.data;
    const trocados = await a.comando("salvarAtalhos", {
      entity_id: a.titular,
      observed_version: atalhos.version,
      changes: { combos: { seen: atalhos.combos, next: '{"tarefas.nova":null}' } },
    });
    expect(trocados.corpo.receipt.result).toBe("applied");
    await semearExtrato(a);
    await semearExtrato(b);
    await ambiente.comoAdmin(EXEMPLAR_DE_RETIRADA, [a.titular]);
    for (const pessoa of [a, b])
      for (const exemplar of EXEMPLARES_DO_ASSISTENTE)
        await ambiente.comoAdmin(exemplar, [pessoa.titular]);
    // Regra, execução e item têm chaves entre si e precisam de um exemplar da titular A.
    for (const exemplar of EXEMPLARES_COMPARTILHADOS.filter((texto) =>
      texto.includes("INSERT INTO personal_rule"),
    ))
      await ambiente.comoAdmin(exemplar, [a.titular]);
    // Sessão, ligação do curso e contribuição no hábito, também de A.
    for (const exemplar of EXEMPLARES_DO_ESTUDO) await ambiente.comoAdmin(exemplar, [a.titular]);
    for (const tabela of await tabelas()) {
      const antes = await linhasDe(tabela, a.titular);
      expect(antes.length, `${tabela} sem linha de A`).toBeGreaterThan(0);

      const ler = () =>
        contexto(b, async ({ banco }) => {
          const lidas = sql`SELECT 1 FROM ${sql.id(tabela)} WHERE owner_id = ${a.titular}`;
          return (await lidas.execute(banco)).rows;
        });
      // A fila das exclusões nem abre para o papel da pessoa.
      if (tabela === "account_erasures")
        await expect(ler()).rejects.toMatchObject({ code: "42501" });
      else expect(await ler(), tabela).toEqual([]);

      // Onde o papel não tem o privilégio, o banco recusa; onde tem, a política não alcança.
      for (const escrita of [
        ...(["meeting_withdrawals", "assistant_conversation_withdrawals"].includes(tabela)
          ? []
          : [
              sql`UPDATE ${sql.id(tabela)} SET version = version + 1 WHERE owner_id = ${a.titular}`,
            ]),
        sql`DELETE FROM ${sql.id(tabela)} WHERE owner_id = ${a.titular}`,
        sql`UPDATE ${sql.id(tabela)} SET owner_id = ${a.titular}`,
      ]) {
        await contexto(b, ({ banco }) => escrita.execute(banco)).catch((erro) => {
          expect(erro.code).toMatch(/^(42501|23505)$/);
        });
      }
      expect(await linhasDe(tabela, a.titular), tabela).toEqual(antes);
    }
  });
});

it("uma referência temporária não altera a fila de remoção de outra conta", async () => {
  async function preparar(pessoa: Pessoa, pronta = true) {
    const objeto = ambiente.novoId();
    const versao = ambiente.novoId();
    const operacao = ambiente.novoId();
    const chaves = await contexto(pessoa, async ({ banco }) => {
      await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
        VALUES (${pessoa.titular}, ${objeto}, 'exemplo', 'sintetico.pdf', now())`.execute(banco);
      const resultado = await sql<{ storage_key: string }>`
        INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
        VALUES (${pessoa.titular}, ${objeto}, ${versao}, 'arrival'),
               (${pessoa.titular}, ${objeto}, ${versao}, 'final')
        RETURNING storage_key
      `.execute(banco);
      const chegada = resultado.rows[0]?.storage_key;
      const definitiva = resultado.rows[1]?.storage_key;
      if (!chegada || !definitiva) throw new Error("Chaves sintéticas ausentes.");
      await sql`INSERT INTO stored_versions
        (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size,
         declared_sha256, created_at, expires_at)
        VALUES (${pessoa.titular}, ${versao}, ${objeto}, 1, ${operacao}, 'sintetico.pdf', ${chegada}, 1,
                ${Buffer.alloc(32)}, now(), now() + interval '15 minutes')`.execute(banco);
      if (pronta) {
        await sql`UPDATE stored_versions SET status = 'ready', final_key = ${definitiva},
          stored_size = 1, stored_sha256 = ${Buffer.alloc(32)}, media_type = 'application/pdf',
          finished_at = now() WHERE owner_id = ${pessoa.titular} AND id = ${versao}`.execute(banco);
      }
      return { chegada, definitiva };
    });
    return { objeto, versao, ...chaves };
  }
  const deA = await preparar(a);
  const deB = await preparar(b);
  await expect(
    contexto(a, async ({ banco }) => {
      await sql`INSERT INTO stored_keys (owner_id, object_id, version_id, kind, created_at, cleanup_at)
      VALUES (${a.titular}, ${deA.objeto}, ${deA.versao}, 'final',
              now() - interval '3 days', now() - interval '2 days')`.execute(banco);
    }),
  ).rejects.toMatchObject({ code: "42501" });
  const filaDeB = () =>
    ambiente.comoAdmin(
      "SELECT storage_key, remove_after FROM storage_private.removal_queue WHERE storage_key = $1",
      [deB.definitiva],
    );
  const antes = await filaDeB();
  expect(antes).toHaveLength(1);
  await expect(
    contexto(a, async ({ banco }) => {
      await sql`UPDATE stored_objects SET current_version_id = ${deA.versao},
      current_key = ${deB.definitiva}, current_sequence = 1
      WHERE owner_id = ${a.titular} AND id = ${deA.objeto}`.execute(banco);
      await sql`UPDATE stored_objects SET current_version_id = NULL, current_key = NULL,
      current_sequence = NULL WHERE owner_id = ${a.titular} AND id = ${deA.objeto}`.execute(banco);
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await filaDeB()).toEqual(antes);

  const pendente = await preparar(a, false);
  await expect(
    contexto(a, async ({ banco }) => {
      await sql`UPDATE stored_versions SET status = 'ready', final_key = ${deB.definitiva},
      stored_size = 1, stored_sha256 = ${Buffer.alloc(32)}, media_type = 'application/pdf',
      finished_at = now() WHERE owner_id = ${a.titular} AND id = ${pendente.versao}`.execute(banco);
      await sql`UPDATE stored_objects SET current_version_id = ${pendente.versao},
      current_key = ${deB.definitiva}, current_sequence = 1
      WHERE owner_id = ${a.titular} AND id = ${pendente.objeto}`.execute(banco);
      await sql`UPDATE stored_objects SET current_version_id = NULL, current_key = NULL,
      current_sequence = NULL WHERE owner_id = ${a.titular} AND id = ${pendente.objeto}`.execute(
        banco,
      );
      await sql`DELETE FROM stored_versions WHERE owner_id = ${a.titular} AND id = ${pendente.versao}`.execute(
        banco,
      );
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await filaDeB()).toEqual(antes);

  const chegadaAntes = await ambiente.comoAdmin<{ remove_after: Date }>(
    "SELECT remove_after FROM storage_private.removal_queue WHERE storage_key = $1",
    [deB.chegada],
  );
  await contexto(b, async ({ banco }) => {
    await sql`DELETE FROM stored_versions WHERE owner_id = ${b.titular} AND id = ${deB.versao}`.execute(
      banco,
    );
    await sql`DELETE FROM stored_keys WHERE owner_id = ${b.titular} AND version_id = ${deB.versao}`.execute(
      banco,
    );
    await sql`DELETE FROM stored_objects WHERE owner_id = ${b.titular} AND id = ${deB.objeto}`.execute(
      banco,
    );
  });
  const chegadaDepois = await ambiente.comoAdmin<{ remove_after: Date }>(
    "SELECT remove_after FROM storage_private.removal_queue WHERE storage_key = $1",
    [deB.chegada],
  );
  expect(chegadaDepois).toHaveLength(1);
  const antesDaExclusao = chegadaAntes[0];
  const depoisDaExclusao = chegadaDepois[0];
  if (!antesDaExclusao || !depoisDaExclusao) throw new Error("Prazo ausente.");
  expect(depoisDaExclusao.remove_after.getTime()).toBeGreaterThanOrEqual(
    antesDaExclusao.remove_after.getTime(),
  );
});

it("recusa registrar limpeza de chegada antes da folga de 24 horas", async () => {
  await expect(
    ambiente.comoAdmin(
      `INSERT INTO stored_keys (owner_id, object_id, version_id, kind, created_at, cleanup_at)
     VALUES ($1, $2, $3, 'arrival', now(), now() + interval '1 minute')`,
      [a.titular, ambiente.novoId(), ambiente.novoId()],
    ),
  ).rejects.toMatchObject({ code: "23514" });
});

it("a posse não altera a fila de uma chegada pertencente a outra conta", async () => {
  const objetoB = ambiente.novoId();
  const versaoB = ambiente.novoId();
  const chaveB = await contexto(b, async ({ banco }) => {
    await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
      VALUES (${b.titular}, ${objetoB}, 'exemplo', 'sintetico.pdf', now())`.execute(banco);
    const chaves = await sql<{
      storage_key: string;
    }>`INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
      VALUES (${b.titular}, ${objetoB}, ${versaoB}, 'arrival') RETURNING storage_key`.execute(
      banco,
    );
    const chave = chaves.rows[0]?.storage_key;
    if (!chave) throw new Error("Chave ausente.");
    await sql`INSERT INTO stored_versions (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size, declared_sha256, created_at, expires_at)
      VALUES (${b.titular}, ${versaoB}, ${objetoB}, 1, ${ambiente.novoId()}, 'sintetico.pdf', ${chave}, 1, ${Buffer.alloc(32)}, now(), now() + interval '15 minutes')`.execute(
      banco,
    );
    return chave;
  });
  const fila = () =>
    ambiente.comoAdmin("SELECT * FROM storage_private.removal_queue WHERE storage_key = $1", [
      chaveB,
    ]);
  const antes = await fila();
  const objetoA = ambiente.novoId();
  const versaoA = ambiente.novoId();
  await expect(
    contexto(a, async ({ banco }) => {
      await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
      VALUES (${a.titular}, ${objetoA}, 'exemplo', 'sintetico.pdf', now())`.execute(banco);
      await sql`INSERT INTO stored_versions (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size, declared_sha256, created_at, expires_at)
      VALUES (${a.titular}, ${versaoA}, ${objetoA}, 1, ${ambiente.novoId()}, 'sintetico.pdf', ${chaveB}, 1, ${Buffer.alloc(32)}, now(), now() + interval '15 minutes')`.execute(
        banco,
      );
      await sql`UPDATE stored_versions SET status = 'checking', checking_token = gen_random_uuid(), checking_until = now() + interval '2 minutes'
      WHERE owner_id = ${a.titular} AND id = ${versaoA}`.execute(banco);
      await sql`DELETE FROM stored_versions WHERE owner_id = ${a.titular} AND id = ${versaoA}`.execute(
        banco,
      );
      await sql`DELETE FROM stored_objects WHERE owner_id = ${a.titular} AND id = ${objetoA}`.execute(
        banco,
      );
    }),
  ).rejects.toMatchObject({ code: "23503" });
  expect(await fila()).toEqual(antes);
});

it("o prazo mínimo da chegada acompanha o vencimento definido pelo banco", async () => {
  const objeto = ambiente.novoId();
  const versao = ambiente.novoId();
  const chave = await contexto(a, async ({ banco }) => {
    await sql`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
      VALUES (${a.titular}, ${objeto}, 'exemplo', 'sintetico.pdf', now())`.execute(banco);
    const chaves = await sql<{
      storage_key: string;
    }>`INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
      VALUES (${a.titular}, ${objeto}, ${versao}, 'arrival') RETURNING storage_key`.execute(banco);
    const key = chaves.rows[0]?.storage_key;
    if (!key) throw new Error("Chave ausente.");
    await sql`INSERT INTO stored_versions (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size, declared_sha256, created_at, expires_at)
      VALUES (${a.titular}, ${versao}, ${objeto}, 1, ${ambiente.novoId()}, 'sintetico.pdf', ${key}, 1, ${Buffer.alloc(32)}, now() + interval '1 year', now() + interval '1 year 15 minutes')`.execute(
      banco,
    );
    return key;
  });
  const linhas = await ambiente.comoAdmin<{ expires_at: Date; not_before: Date; created_at: Date }>(
    `SELECT v.expires_at, q.not_before, k.created_at FROM stored_versions v
     JOIN stored_keys k ON k.owner_id = v.owner_id AND k.storage_key = v.arrival_key
     JOIN storage_private.removal_queue q ON q.storage_key = k.storage_key WHERE v.owner_id = $1 AND v.id = $2 AND k.storage_key = $3`,
    [a.titular, versao, chave],
  );
  const linha = linhas[0];
  if (!linha) throw new Error("Prazo ausente.");
  expect(linha.expires_at.getTime()).toBe(linha.created_at.getTime() + 15 * 60_000);
  expect(linha.not_before.getTime()).toBeGreaterThanOrEqual(linha.expires_at.getTime() + 120_000);
});

async function semearBiblioteca(
  pessoa: Pessoa,
  obra = ambiente.novoId(),
  registro = ambiente.novoId(),
) {
  const livro = await pessoa.comando("criarLivro", {
    entity_id: obra,
    changes: {
      title: { next: "Livro sintético" },
      author: { next: null },
      edition: { next: null },
      page_count: { next: 200 },
      initial_page: { next: null },
    },
  });
  expect(livro.corpo.receipt.result).toBe("applied");
  const leitura = await pessoa.comando("registrarLeitura", {
    entity_id: registro,
    changes: {
      work_id: { next: obra },
      page: { next: 20 },
      minutes: { next: 10 },
      confirmed_rewind: { next: false },
    },
  });
  expect(leitura.corpo.receipt.result).toBe("applied");
  return { obra, registro };
}

it("isola filme, registro assistido e a estante entre as contas", async () => {
  const obra = ambiente.novoId();
  const criado = await a.comando("criarFilme", {
    entity_id: obra,
    changes: {
      title: { next: "Filme sintético" },
      release_year: { next: null },
      duration_minutes: { next: 100 },
      initial_minute: { next: 10 },
    },
  });
  expect(criado.corpo.receipt.result).toBe("applied");
  const assistir = await b.comando("registrarAssistido", {
    changes: {
      work_id: { next: obra },
      season: { next: null },
      episode: { next: null },
      minute: { next: 20 },
      confirmed_rewind: { next: false },
    },
  });
  expect(assistir.corpo.receipt.code).toBe("nao_encontrado");
  const excluir = await b.comando("excluirObra", {
    entity_id: obra,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(excluir.corpo.receipt.code).toBe("nao_encontrado");
  expect((await b.consulta("estanteDaBiblioteca")).corpo.data.obras).toEqual([]);
});

it("isola livro e registro, inclusive com os mesmos identificadores nas duas contas", async () => {
  const { obra, registro } = await semearBiblioteca(a);
  const editarComoB = () =>
    b.comando("corrigirRegistroDeLeitura", {
      entity_id: registro,
      observed_version: 1,
      changes: { minutes: { seen: 10, next: 25 } },
    });
  expect((await b.consulta("historicoDeLeitura", { id: obra })).status).toBe(404);
  expect((await editarComoB()).corpo.receipt).toMatchObject({
    result: "rejected",
    code: "nao_encontrado",
  });
  await semearBiblioteca(b, obra, registro);
  expect((await editarComoB()).corpo.receipt.result).toBe("applied");
  expect((await a.consulta("historicoDeLeitura", { id: obra })).corpo.data.registros).toMatchObject(
    [{ id: registro, minutes: 10, version: 1 }],
  );
  expect((await b.consulta("historicoDeLeitura", { id: obra })).corpo.data.registros).toMatchObject(
    [{ id: registro, minutes: 25, version: 2 }],
  );
});

it("isola os vínculos externos e as delegações entre A e B", async () => {
  async function semear(pessoa: Pessoa) {
    const projeto = ambiente.novoId();
    const tarefa = ambiente.novoId();
    const operacao = ambiente.novoId();
    const conexao = ambiente.novoId();
    const criado = await pessoa.comando("criarProjeto", {
      entity_id: projeto,
      changes: { name: { next: "Projeto sintético" } },
    });
    expect(criado.corpo.receipt.result).toBe("applied");
    await contexto(pessoa, async ({ banco, titular }) => {
      await sql`INSERT INTO project_clickup_tasks
        (owner_id, task_id, project_id, version, changed_at, changed_channel)
        VALUES (${titular}, ${tarefa}, ${projeto}, 1, now(), 'web')`.execute(banco);
      await sql`INSERT INTO project_delegations
        (owner_id, id, task_id, connection_id, project_id, recipients, removed_self, created_at, version)
        VALUES (${titular}, ${operacao}, ${tarefa}, ${conexao}, ${projeto}, '["Pessoa sintética"]'::jsonb, true, now(), 1)`.execute(
        banco,
      );
    });
    return { tarefa, operacao };
  }
  const deA = await semear(a);
  await semear(b);
  await contexto(b, async ({ banco }) => {
    const vinculos =
      await sql`SELECT task_id FROM project_clickup_tasks WHERE task_id = ${deA.tarefa}`.execute(
        banco,
      );
    const delegacoes =
      await sql`SELECT id FROM project_delegations WHERE id = ${deA.operacao}`.execute(banco);
    expect(vinculos.rows).toEqual([]);
    expect(delegacoes.rows).toEqual([]);
  });
  const exclusao = await contexto(b, ({ banco }) =>
    sql`DELETE FROM project_delegations WHERE id = ${deA.operacao}`.execute(banco),
  );
  expect(exclusao.numAffectedRows).toBe(0n);
  const alteracao = await contexto(b, ({ banco }) =>
    sql`UPDATE project_clickup_tasks SET version = 2 WHERE task_id = ${deA.tarefa}`.execute(banco),
  );
  expect(alteracao.numAffectedRows).toBe(0n);
  await expect(
    contexto(b, ({ banco }) =>
      sql`INSERT INTO project_delegations
      (owner_id, id, task_id, connection_id, recipients, removed_self, created_at, version)
      VALUES (${a.titular}, ${ambiente.novoId()}, ${deA.tarefa}, ${ambiente.novoId()}, '[]'::jsonb, true, now(), 1)`.execute(
        banco,
      ),
    ),
  ).rejects.toThrow();
  expect(
    (await linhasDe("project_delegations", a.titular)).some((linha) => linha.id === deA.operacao),
  ).toBe(true);
});
