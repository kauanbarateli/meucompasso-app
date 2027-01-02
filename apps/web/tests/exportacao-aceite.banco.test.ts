import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { criarProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import { moduloDeConexoes } from "@app/conexoes/servidor";
import { aceitar } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import { criarApi } from "@app/servidor/api";
import { calcularPessoasAtivas, definirAtividade } from "@app/servidor/atividade";
import { criarApiDeExportacao, criarExportacao } from "@app/servidor/exportacao";
import { inventarioDoServico } from "@app/servidor/inventario";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { criarSegredos } from "@app/servidor/segredos";
import { criarExecutor } from "@app/servidor/trabalhos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { FORA_DA_EXPORTACAO } from "../exportacao-configuracao.ts";
import { textosAtuais } from "../legal/textos.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { INVENTARIO } from "../servidor/inventario.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";

const ROTA = "/api/v1/exportacao";

interface RegistroExportado {
  modulo: string;
  tipo: string;
  registro: Record<string, unknown>;
}

function lerRegistrosDoTar(parte: Buffer): RegistroExportado[] {
  const registros: RegistroExportado[] = [];
  let posicao = 0;
  while (posicao < parte.length && parte[posicao] !== 0) {
    const cabecalho = parte.subarray(posicao, posicao + 512);
    const nome = cabecalho.toString("ascii", 0, 100).split("\0")[0];
    const tamanho = Number.parseInt(cabecalho.toString("ascii", 124, 136), 8);
    const inicio = posicao + 512;
    if (nome?.startsWith("dados/") && nome.endsWith(".json")) {
      registros.push(JSON.parse(parte.toString("utf8", inicio, inicio + tamanho)));
    }
    posicao = inicio + Math.ceil(tamanho / 512) * 512;
  }
  return registros;
}

const VINCULO_INTERNO = "Vínculo de titularidade já representado pela própria cópia da conta.";
const VERSAO_INTERNA = "Controla concorrência e sincronização no serviço.";

const PROJECOES = [
  {
    modulo: "estudos",
    tipo: "cursos",
    tabela: "public.study_courses",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      created_at: "Controle de criação.",
      changed_at: "Controle de alteração.",
      changed_channel: "Canal da alteração.",
    },
  },
  {
    modulo: "estudos",
    tipo: "planos",
    tabela: "public.study_plans",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      created_at: "Controle de criação.",
      changed_at: "Controle de alteração.",
      changed_channel: "Canal da alteração.",
    },
  },
  {
    modulo: "estudos",
    tipo: "sessoes",
    tabela: "public.study_sessions",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      created_at: "Controle de criação.",
      changed_at: "Controle de alteração.",
      changed_channel: "Canal da alteração.",
    },
  },
  {
    modulo: "estudos",
    tipo: "preferencia",
    tabela: "public.study_preferences",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      changed_at: "Controle de alteração.",
      changed_channel: "Canal da alteração.",
    },
  },
  {
    modulo: "painel",
    tipo: "perfis",
    tabela: "public.panel_profiles",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      changed_at: "Controle de alteração.",
      changed_channel: "Canal da alteração.",
    },
  },
  {
    modulo: "conta",
    tipo: "aparelhos",
    tabela: "identity.device",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      id: "Resumo da instalação usado para vincular o aparelho às concessões.",
      generation: "Geração que determina quais concessões ainda dão acesso ao aparelho.",
    },
  },
  {
    modulo: "conexoes",
    tipo: "conexoes",
    tabela: "public.connections",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      external_id: "Identificador interno que vincula a conta ao serviço conectado.",
      generation: "Descarta resultados de uma conexão que já perdeu a autorização.",
      retry_count: "Controla as tentativas de encerrar o acesso.",
      deletion_started_at: "Relógio interno da revogação durante a exclusão da conta.",
      events_read_at: "Relógio técnico da última leitura de eventos pela tela.",
    },
    complementares: [
      "permissions",
      "disabled_permissions",
      "service_name",
      "permission_names",
      "disabled_permission_names",
    ],
  },
  {
    modulo: "conexoes",
    tipo: "calendarios",
    tabela: "public.google_calendars",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      external_id: "Identificador da origem que pode correlacionar contas externas.",
      is_owner: "Marca técnica de permissão de escrita informada pela origem.",
      sync_cursor: "Cursor técnico da sincronização com a origem.",
      synced_at: "Momento técnico da última sincronização.",
      sync_failures: "Contador técnico de novas tentativas.",
    },
  },
  {
    modulo: "conexoes",
    tipo: "arquivos_google",
    tabela: "public.google_drive_items",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      google_identity_hash:
        "Resumo da conta Google de origem, que só serve para religar o arquivo.",
    },
  },
  {
    modulo: "conexoes",
    tipo: "eventos_google",
    tabela: "public.google_events",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      source_etag: "Versão técnica da origem usada para conferir alterações.",
      organizer_self: "Marca técnica usada para determinar permissão de escrita.",
      guests_can_modify: "Marca técnica usada para determinar permissão de escrita.",
      next_retention_check: "Data técnica da próxima conferência de retenção.",
      attendees_verified:
        "Marca técnica da conferência dos participantes na origem; sem ela a lista não sai.",
    },
  },
  {
    modulo: "busca",
    tipo: "acessados_recentemente",
    tabela: "public.search_recents",
    omitidas: { owner_id: VINCULO_INTERNO, version: VERSAO_INTERNA },
  },
  {
    modulo: "tarefas",
    tipo: "tarefas",
    tabela: "public.tasks",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "conta",
    tipo: "atividade",
    tabela: "activity_private.useful_activity",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "conta",
    tipo: "conta",
    tabela: "public.accounts",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      deletion_requested_at: "A conta suspensa só pode desistir, e uma conta ativa não tem pedido.",
      deletion_due_at: "O prazo só existe durante a suspensão, quando a cópia não é acessível.",
      changed_at: "Controle interno de quando o fuso mudou.",
      changed_channel: "Controle interno de onde o fuso mudou.",
      diagnostic_ref: "Referência interna de falha que ligaria o diagnóstico à conta.",
    },
  },
  {
    modulo: "conta",
    tipo: "aceites",
    tabela: "public.policy_acceptances",
    omitidas: { owner_id: VINCULO_INTERNO, version: VERSAO_INTERNA },
  },
  // ClickUp: saem os dados que a pessoa reconhece; o que está em andamento é técnico, abaixo.
  {
    modulo: "clickup",
    tipo: "posicoes",
    tabela: "public.clickup_task_positions",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      position: "Chave interna de ordenação; a cópia leva a ordem relativa.",
    },
    complementares: ["order"],
  },
  {
    modulo: "clickup",
    tipo: "situacoes",
    tabela: "public.clickup_status_groups",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "clickup",
    tipo: "anotacoesParticulares",
    tabela: "public.clickup_private_notes",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "clickup",
    tipo: "vinculos",
    tabela: "public.clickup_task_links",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "clickup",
    tipo: "acessos",
    tabela: "public.clickup_task_access",
    omitidas: { owner_id: VINCULO_INTERNO, version: VERSAO_INTERNA },
  },
  {
    modulo: "clickup",
    tipo: "escolhas",
    tabela: "public.clickup_catalog",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  ...(
    [
      ["canaisDeAviso", "public.clickup_notice_channels"],
      ["avisosRecebidos", "public.clickup_notice_events"],
      ["sequenciasDeAviso", "public.clickup_notice_watermarks"],
      ["avisosPendentes", "public.clickup_notice_pending"],
      ["tarefasIndisponiveis", "public.clickup_notice_losses"],
    ] as const
  ).map(([tipo, tabela]) => ({
    modulo: "clickup",
    tipo,
    tabela,
    omitidas: { owner_id: VINCULO_INTERNO, version: VERSAO_INTERNA },
  })),
  {
    modulo: "biblioteca",
    tipo: "obras",
    tabela: "public.works",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "biblioteca",
    tipo: "registros",
    tabela: "public.progress_entries",
    omitidas: { owner_id: VINCULO_INTERNO },
    complementares: ["work_title"],
  },
  {
    modulo: "biblioteca",
    tipo: "vinculos",
    tabela: "public.work_notes",
    omitidas: { owner_id: VINCULO_INTERNO },
    complementares: ["work_title"],
  },
  {
    modulo: "arquivos",
    tipo: "rascunhos-gmail",
    tabela: "public.gmail_drafts",
    omitidas: { owner_id: VINCULO_INTERNO, channel: "Canal da alteração." },
  },
  {
    modulo: "arquivos",
    tipo: "itens-do-drive",
    tabela: "public.drive_entries",
    omitidas: { owner_id: VINCULO_INTERNO },
    complementares: ["kind", "folder_path"],
  },
  {
    modulo: "arquivos",
    tipo: "transcricoes",
    tabela: "public.drive_transcripts",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "arquivos",
    tipo: "copias-do-google-drive",
    tabela: "public.drive_copies",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      version: VERSAO_INTERNA,
      item_id: "Referência interna ao arquivo escolhido no Google.",
      generation: "Contador técnico da permissão da conexão.",
      source_version: "Versão técnica do arquivo na origem.",
      parent_id: "Referência interna à pasta escolhida.",
      version_id: "Referência interna à versão guardada.",
      final_operation_id: "Número técnico que impede finalizar duas vezes.",
      refused_at:
        "Relógio interno do prazo para renovar o acesso; a situação e o motivo da cópia saem.",
    },
  },
  {
    modulo: "reunioes",
    tipo: "publicacoes",
    tabela: "public.meeting_publications",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      digest: "Resumo técnico usado para identificar reenvios.",
      occurrence_ref: "Referência transitória usada para validar a ocorrência.",
    },
  },
  {
    modulo: "reunioes",
    tipo: "retiradas",
    tabela: "public.meeting_withdrawals",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      session_id: "Identificador da sessão representado como id.",
    },
    complementares: ["id"],
  },
  {
    modulo: "reunioes",
    tipo: "regras_de_transcricao_por_calendario",
    tabela: "public.meeting_calendar_rules",
    omitidas: { owner_id: VINCULO_INTERNO, changed_channel: "Canal técnico da última alteração." },
  },
  {
    modulo: "reunioes",
    tipo: "vinculos_de_reunioes",
    tabela: "public.meeting_event_links",
    omitidas: {
      owner_id: VINCULO_INTERNO,
      document_id: "Identificador da transcrição, representado como id.",
      changed_channel: "Canal técnico da última alteração.",
    },
    complementares: ["id"],
  },
  {
    modulo: "reunioes",
    tipo: "derivados-de-transcricoes",
    tabela: "public.meeting_derivatives",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "reunioes",
    tipo: "sugestoes-decididas",
    tabela: "public.meeting_suggestion_decisions",
    omitidas: { owner_id: VINCULO_INTERNO },
  },
  {
    modulo: "identidade",
    tipo: "perfil",
    tabela: "identity.user",
    omitidas: {
      id: VINCULO_INTERNO,
      image: "Campo próprio da biblioteca de identidade, sem uso como foto guardada do perfil.",
      emailVerified: "Estado interno da verificação do acesso.",
      createdAt: "Data interna do acesso. A data da conta sai em accounts.created_at.",
      updatedAt: "Data interna de atualização do acesso.",
    },
  },
];

const TABELAS_TECNICAS = {
  "operation_diagnostics.account_usage":
    "Contagens por referência técnica, fora da cópia da conta.",
  "public.google_event_loads":
    "Páginas temporárias, ainda não publicadas, de uma atualização em andamento.",
  "operation_diagnostics.events": "Falhas técnicas com referência interna, fora da cópia da conta.",
  "operation_diagnostics.episodes": "Estado dos alertas de operação, sem dados da conta.",
  "operation_diagnostics.alerts": "Alertas agregados da operação, sem dados da conta.",
  "operation_diagnostics.usage_totals": "Totais de uso agregados, sem referência à conta.",
  "public.meeting_search_entries": "Índice derivado de falas, refeito a partir da transcrição.",
  "public.meeting_summary_state": "Estado técnico transitório da geração do resumo.",
  "public.meeting_suggestion_state": "Estado técnico transitório da procura de tarefas.",
  "public.clickup_discoveries": "Pedidos temporários de descoberta de espaços.",
  "public.clickup_loads": "Andamento de uma carga ainda não concluída.",
  "public.clickup_load_items": "Páginas temporárias, ainda não publicadas, de uma carga.",
  "public.meeting_delivery_keys": "Chaves técnicas de repetição e recibos de envio.",
  "public.meeting_occurrence_refs": "Referências transitórias vinculadas à instalação.",
  "public.connection_requests": "Autorização transitória com marcas internas de estado e sessão.",
  "public.connection_request_starts": "Contagem de abuso por sessão, que vale por minutos.",
  "public.connection_revocations": "Fila técnica de revogação dos acessos.",
  "public.connection_account_deletions": "Controle técnico da etapa de desconexão na exclusão.",
  "connection_private.connection_secrets": "Credenciais de acesso a serviços externos.",
  "public.account_exports": "Andamento e retomada do próprio pedido de cópia.",
  "public.search_entries": "Índice da busca: cópia derivada, que se refaz dos originais.",
  "public.account_export_files": "Endereços privados das partes temporárias e prontas da cópia.",
  "public.account_export_file_plan":
    "Plano transitório das versões selecionadas para montar a cópia.",
};

function conferirTabelas(modulos: readonly ModuloNoServidor[]) {
  const tabelas = [
    ...modulos.flatMap(({ inventario, dadosDaConta }) =>
      dadosDaConta.soNoAplicativo ? [] : inventario.map(({ tabela }) => tabela),
    ),
    ...inventarioDoServico
      .filter(({ tabela }) => tabela.startsWith("operation_diagnostics."))
      .map(({ tabela }) => tabela),
  ];
  expect(tabelas.sort()).toEqual(
    [
      ...PROJECOES.filter(
        ({ tabela }) => !inventarioDoServico.some((item) => item.tabela === tabela),
      ).map(({ tabela }) => tabela),
      "public.appearance",
      "public.menu_preferences",
      "public.shortcut_choices",
      "public.connection_permissions",
      "public.account_profiles",
      "public.account_onboarding",
      "public.habits",
      "public.habit_characters",
      "public.habit_contributions",
      "public.habit_goals",
      "public.habit_marks",
      "public.habit_pauses",
      "public.notices",
      "public.notice_choices",
      "public.notice_types",
      "public.bills",
      "public.bill_series",
      "public.bill_payments",
      "public.bank_accounts",
      "public.ledger_entries",
      "public.budgets",
      "public.savings_goals",
      "public.goal_contributions",
      "public.credit_cards",
      "public.card_purchases",
      "public.card_items",
      "public.card_payments",
      "public.card_payment_parts",
      "public.statement_import_maps",
      "public.statement_import_batches",
      "public.statement_import_rows",
      "public.money_preferences",
      "public.module_settings",
      "public.agenda_events",
      "public.agenda_google_preferences",
      "public.task_positions",
      "public.study_habit_links",
      "public.projects",
      "public.project_tasks",
      "public.project_clickup_tasks",
      "public.project_delegations",
      "public.project_links",
      "public.ai_permissions",
      "public.ai_usage",
      "public.assistant_conversations",
      "public.assistant_conversation_withdrawals",
      "public.assistant_proposals",
      "public.personal_rules",
      "public.personal_rule_runs",
      "public.personal_rule_items",
      "public.captures",
      "public.notebooks",
      "public.notes",
      "public.note_versions",
      "public.external_operations",
      ...Object.keys(TABELAS_TECNICAS),
    ].sort(),
  );
}

function conferirColunas(dados: readonly RegistroExportado[]) {
  const modulos: readonly ModuloNoServidor[] = MODULOS;
  conferirTabelas(modulos);
  for (const { modulo, tipo, tabela, omitidas, complementares = [] } of PROJECOES) {
    const inventario = INVENTARIO.find((entrada) => entrada.tabela === tabela);
    if (!inventario) throw new Error(`Inventário ausente para ${tabela}.`);
    for (const coluna of Object.keys(omitidas)) {
      expect(inventario.colunas, tabela).toHaveProperty(coluna);
    }
    const esperadas = [
      ...Object.keys(inventario.colunas).filter((coluna) => !Object.hasOwn(omitidas, coluna)),
      ...complementares,
    ];
    const registros = dados.filter((entrada) => entrada.modulo === modulo && entrada.tipo === tipo);
    expect(registros, tabela).not.toHaveLength(0);
    for (const { registro } of registros) {
      expect(Object.keys(registro).sort(), tabela).toEqual(esperadas.sort());
    }
  }

  // O perfil separa o nome e a foto dos três atalhos ordenados na cópia.
  const inventarioDoPerfil = INVENTARIO.find(({ tabela }) => tabela === "public.account_profiles");
  expect(Object.keys(inventarioDoPerfil?.colunas ?? {}).sort()).toEqual(
    [
      "owner_id",
      "version",
      "display_name",
      "preferred_name",
      "photo_id",
      "panel_cover_id",
      "panel_cover_choice",
      "panel_cover_scene",
      "panel_focus_x",
      "panel_focus_y",
      "links",
      "changed_at",
      "changed_channel",
    ].sort(),
  );
  const perfil = dados.filter((entrada) => entrada.modulo === "conta" && entrada.tipo === "perfil");
  expect(perfil).toHaveLength(1);
  expect(Object.keys(perfil[0]?.registro ?? {}).sort()).toEqual(
    [
      "name",
      "preferred_name",
      "photo_id",
      "panel_cover_id",
      "panel_cover_choice",
      "panel_focus_x",
      "panel_focus_y",
    ].sort(),
  );
  const atalhos = dados.filter(
    (entrada) => entrada.modulo === "conta" && entrada.tipo === "atalhos",
  );
  expect(atalhos).toHaveLength(3);
  for (const { registro } of atalhos) expect(Object.keys(registro).sort()).toEqual(["type", "url"]);

  // A permissão sai agrupada pela conexão; owner, connection_id e version são vínculos e controle.
  const permissoes = INVENTARIO.find(({ tabela }) => tabela === "public.connection_permissions");
  expect(Object.keys(permissoes?.colunas ?? {}).sort()).toEqual(
    ["owner_id", "connection_id", "permission", "version", "disabled_at", "granted"].sort(),
  );

  // O módulo dos pacotes guarda apenas andamento, retomada e referências privadas da própria cópia.
  const modulosFora = modulos.filter(
    ({ id, dadosDaConta }) => id === "exportacao" || dadosDaConta.soNoAplicativo,
  );
  for (const { id } of modulosFora)
    expect(
      dados.some(({ modulo }) => modulo === id),
      id,
    ).toBe(false);
}
let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: CONTA,
    modulos: MODULOS,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
});
afterAll(() => ambiente?.fechar());

it("entrega a cópia com aceite pendente e mantém as demais consultas bloqueadas", async () => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const perfis = JSON.stringify({
    selected: "01990000-0000-7000-8000-000000000001",
    profiles: [
      { id: "01990000-0000-7000-8000-000000000001", name: "Visão geral", blocks: [], defaults: [] },
    ],
  });
  expect(
    (
      await pessoa.comando("mudarPainel", {
        entity_id: "01990000-0000-7000-8000-000000000002",
        observed_version: 1,
        changes: { state: { seen: null, next: perfis } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const curso = ambiente.novoId();
  const estado = JSON.stringify({
    name: "Curso sintético na cópia",
    project_id: null,
    notebook_id: null,
    subjects: [],
  });
  expect(
    (
      await pessoa.comando("aceitarCurso", {
        entity_id: curso,
        changes: { state: { next: estado }, notebook_name: { next: null } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    (
      await pessoa.comando("selecionarCurso", {
        entity_id: "01990000-0000-7000-8000-000000000004",
        observed_version: 1,
        changes: { selected: { seen: null, next: curso } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await ambiente.comoAdmin(
    `INSERT INTO study_plans (owner_id, id, version, state, deleted, created_at, changed_at, changed_channel)
     VALUES ($1, $2, 1, $3, false, now(), now(), 'web')`,
    [pessoa.titular, ambiente.novoId(), JSON.stringify({ course_id: curso, sessions: [] })],
  );
  await ambiente.comoAdmin(
    `INSERT INTO study_sessions (owner_id, id, version, state, created_at, changed_at, changed_channel) VALUES ($1, $2, 1, $3, now(), now(), 'web')`,
    [
      pessoa.titular,
      ambiente.novoId(),
      JSON.stringify({
        course_id: curso,
        subject_id: ambiente.novoId(),
        lesson_id: null,
        plan_id: null,
        planned_id: null,
        day: "2026-12-22",
        status: "concluida",
        accumulated_ms: 0,
        started_at: null,
        minutes: 30,
        note: "Sintética",
      }),
    ],
  );
  const tarefa = ambiente.novoId();
  const instanteDaCriacao = ambiente.relogio.agora();
  const criada = await pessoa.comando("criarTarefa", {
    entity_id: tarefa,
    changes: {
      title: { next: "Conferir a cópia" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(criada.corpo.receipt.result).toBe("applied");
  ambiente.relogio.avancar(60_000);
  const concluida = await pessoa.comando("concluirTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  expect(concluida.corpo.receipt.result).toBe("applied");
  const instanteDaConclusao = ambiente.relogio.agora();
  const aberta = await pessoa.comando("registrarAbertura", {
    changes: { record_type: { next: "tarefa" }, record_id: { next: tarefa } },
  });
  expect(aberta.corpo.receipt.result).toBe("applied");

  const obra = ambiente.novoId();
  const livro = await pessoa.comando("criarLivro", {
    entity_id: obra,
    changes: {
      title: { next: "Livro sintético na cópia" },
      author: { next: null },
      edition: { next: null },
      page_count: { next: 200 },
      initial_page: { next: null },
    },
  });
  expect(livro.corpo.receipt.result).toBe("applied");
  const leituraRegistrada = await pessoa.comando("registrarLeitura", {
    changes: {
      work_id: { next: obra },
      page: { next: 20 },
      minutes: { next: 10 },
      confirmed_rewind: { next: false },
    },
  });
  expect(leituraRegistrada.corpo.receipt.result).toBe("applied");
  const notaDaObra = ambiente.novoId();
  const notaEscrita = await pessoa.comando("criarNota", {
    entity_id: notaDaObra,
    changes: {
      title: { next: "Nota sintética sobre a obra" },
      content: { next: documentoDoTexto("Anotação sintética") },
      notebook_id: { next: null },
    },
  });
  expect(notaEscrita.corpo.receipt.result).toBe("applied");
  const notaLigada = await pessoa.comando("ligarNotaAObra", {
    changes: {
      work_id: { next: obra },
      note_id: { next: notaDaObra },
      chapter: { next: null },
      page: { next: 20 },
      season: { next: null },
      episode: { next: null },
    },
  });
  expect(notaLigada.corpo.receipt.result).toBe("applied");
  const pasta = await pessoa.comando("criarPasta", {
    changes: { name: { next: "Pasta sintética na cópia" }, parent_id: { next: null } },
  });
  expect(pasta.corpo.receipt.result).toBe("applied");
  const outra = await ambiente.pessoa();
  await aceitar(ambiente.banco, outra.titular, textosAtuais());
  const referencias = await ambiente.comoAdmin<{ referencia: string }>(
    "SELECT diagnostic_ref::text AS referencia FROM accounts WHERE owner_id IN ($1, $2)",
    [pessoa.titular, outra.titular],
  );
  expect(referencias).toHaveLength(2);
  for (const { referencia } of referencias) {
    await ambiente.comoAdmin(
      `INSERT INTO operation_diagnostics.account_usage (day, account_ref, event, count)
       VALUES (current_date, $1::uuid, 'consulta', 1)`,
      [referencia],
    );
    await ambiente.comoAdmin(
      `INSERT INTO operation_diagnostics.events
        (request_id, event, code, observed_at, server_error, record)
       VALUES (gen_random_uuid(), 'consulta', 'indisponivel', now(), true,
         jsonb_build_object('account_ref', $1::text))`,
      [referencia],
    );
  }
  for (const [titular, texto] of [
    [pessoa.titular, "Transcrição sintética de A"],
    [outra.titular, "Transcrição sintética de B"],
  ]) {
    const documento = ambiente.novoId();
    await ambiente.comoAdmin(
      "INSERT INTO drive_entries (owner_id, id, name, modified_at, channel) VALUES ($1, $2, 'Reunião sintética', now(), 'timbro')",
      [titular, documento],
    );
    await ambiente.comoAdmin(
      "INSERT INTO drive_transcripts (owner_id, id, content, stored_size) VALUES ($1, $2, $3::jsonb, 100)",
      [titular, documento, JSON.stringify({ text: texto })],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_search_entries (owner_id, transcript_id, id, source_revision, words)
       VALUES ($1, $2, $3, 1, $4)`,
      [
        titular,
        documento,
        ambiente.novoId(),
        titular === pessoa.titular ? " indicederivadoexclusivoa" : " indicederivadoexclusivob",
      ],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_derivatives (owner_id, id, transcript_id, source_revision, kind, content, created_at)
       VALUES ($1, $2, $3, 1, 'resumo', $4::jsonb, now())`,
      [titular, ambiente.novoId(), documento, JSON.stringify({ pontos: [texto] })],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_suggestion_decisions (owner_id, id, version, transcript_id, utterance_id,
         utterance_print, ordinal, status, source_revision, changed_at, changed_channel)
       VALUES ($1, $2, 2, $3, 'fala-sintetica', repeat('a', 64), 0, 'recusada', 1, now(), 'web')`,
      [titular, ambiente.novoId(), documento],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_publications (owner_id, id, session_id, client_id, notice_version, authorized_at, document_id, digest)
       VALUES ($1, $2, $3, 'cliente-sintetico', '1', now(), $4, decode(repeat('ab', 32), 'hex'))`,
      [titular, ambiente.novoId(), ambiente.novoId(), documento],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_withdrawals (owner_id, session_id, withdrawn_at) VALUES ($1, $2, now())`,
      [titular, ambiente.novoId()],
    );
  }
  const tarefaDaOutra = ambiente.novoId();
  const criadaDaOutra = await outra.comando("criarTarefa", {
    entity_id: tarefaDaOutra,
    changes: {
      title: { next: "Tarefa sintética de B" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect(criadaDaOutra.corpo.receipt.result).toBe("applied");
  const atividade = definirAtividade(MODULOS);
  if (!atividade) throw new Error("Lista de ações ausente.");
  await calcularPessoasAtivas(
    ambiente.banco,
    atividade.versao,
    ambiente.relogio.agora(),
    atividade.comandos,
  );
  await ambiente.comoAdmin(
    `INSERT INTO task_positions (owner_id, task_id, position)
     VALUES ($1, $3, '00000000000000000000000000000001'),
            ($2, $4, '00000000000000000000000000000002')`,
    [pessoa.titular, outra.titular, tarefa, tarefaDaOutra],
  );
  const eventoA = ambiente.novoId();
  const eventoB = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO agenda_events
       (owner_id, id, version, definition, first_on, created_at, changed_at, changed_channel)
     VALUES ($1, $3, 1, '{"title":"Compromisso sintético de A","category":"personal","schedule":{"date":"2026-03-16","time_zone":"America/Sao_Paulo","time":null,"duration_minutes":null},"recurrence":null,"exceptions":[]}', '2026-03-16', $5, $5, 'web'),
            ($2, $4, 1, '{"title":"Compromisso sintético de B","category":"personal","schedule":{"date":"2026-03-16","time_zone":"America/Sao_Paulo","time":null,"duration_minutes":null},"recurrence":null,"exceptions":[]}', '2026-03-16', $5, $5, 'web')`,
    [pessoa.titular, outra.titular, eventoA, eventoB, instanteDaConclusao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO ai_permissions
       (owner_id, id, source_module, policy, enabled, version, changed_at, changed_channel)
     VALUES ($1, gen_random_uuid(), 'tarefas', 'sintetica-a', true, 1, $3, 'web'),
            ($2, gen_random_uuid(), 'tarefas', 'sintetica-b', true, 1, $3, 'web')`,
    [pessoa.titular, outra.titular, instanteDaConclusao],
  );
  const native = mac(ambiente);
  const primeiroMac = await native.entrar(pessoa, undefined, "Mac sintético de A");
  const segundoMac = await native.entrar(outra, undefined, "Mac sintético de B");
  // O índice existe no banco, mas não é uma das fontes que o Mac recebe.
  expect(
    (
      await ambiente.comoAdmin("SELECT id FROM meeting_search_entries WHERE owner_id=$1", [
        pessoa.titular,
      ])
    ).length,
  ).toBeGreaterThan(0);
  const fontesDoMac = (MODULOS as readonly ModuloNoServidor[]).flatMap(
    (modulo) => modulo.copia ?? [],
  );
  expect(
    fontesDoMac.some(
      (fonte) => fonte.vista.includes("meeting_search_entries") || fonte.tipo === "fala_reuniao",
    ),
  ).toBe(false);
  const recebimento = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${primeiroMac.acesso}`,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        request_id: ambiente.novoId(),
        cursor: null,
        types: ["tarefa", "meeting_search_entries", "fala_reuniao"],
      }),
    }),
  );
  expect(recebimento.status).toBe(200);
  const copiaDoMac = await recebimento.json();
  expect(copiaDoMac).toMatchObject({
    status: "ok",
    snapshot: true,
    changes: expect.arrayContaining([
      expect.objectContaining({ type: "tarefa", entity_id: tarefa }),
    ]),
  });
  expect(JSON.stringify(copiaDoMac)).not.toContain("indicederivadoexclusivoa");
  expect(JSON.stringify(copiaDoMac)).not.toContain("indicederivadoexclusivob");
  expect(
    copiaDoMac.changes.some(
      ({ type }: { type: string }) => type === "meeting_search_entries" || type === "fala_reuniao",
    ),
  ).toBe(false);

  const conexaoA = ambiente.novoId();
  const conexaoB = ambiente.novoId();
  await ambiente.comoAdmin(
    `
    INSERT INTO connections (
      owner_id, id, service, external_id, label, status, disconnected_at, connected_at,
      changed_at, changed_channel
    )
    VALUES ($1,$3,'servico-sintetico','externa-a','Conexão sintética de A','disconnected',$5,$5,$5,'web'),
           ($2,$4,'servico-sintetico','externa-b','Conexão sintética de B','active',NULL,$5,$5,'mac');
  `,
    [pessoa.titular, outra.titular, conexaoA, conexaoB, instanteDaConclusao],
  );
  await ambiente.comoAdmin(
    `
    INSERT INTO connection_permissions (owner_id, connection_id, permission)
    VALUES ($1,$3,'ver-a'), ($2,$4,'ver-b')
  `,
    [pessoa.titular, outra.titular, conexaoA, conexaoB],
  );
  const calendarioA = ambiente.novoId();
  const calendarioB = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars
      (owner_id, id, connection_id, external_id, name, visible, changed_at, changed_channel)
     VALUES ($1,$3,$5,'calendario-externo-a','Calendário sintético de A',true,$7,'web'),
            ($2,$4,$6,'calendario-externo-b','Calendário sintético de B',false,$7,'web')`,
    [
      pessoa.titular,
      outra.titular,
      calendarioA,
      calendarioB,
      conexaoA,
      conexaoB,
      instanteDaConclusao,
    ],
  );
  for (const [titular, calendario] of [
    [pessoa.titular, calendarioA],
    [outra.titular, calendarioB],
  ] as const) {
    await ambiente.comoAdmin(
      "INSERT INTO meeting_calendar_rules (owner_id,id,calendar_id,enabled,changed_at,changed_channel) VALUES ($1,$2,$3,true,now(),'web')",
      [titular, ambiente.novoId(), calendario],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_event_links (owner_id,document_id,calendar_id,occurrence_key,occurrence_version,starts_at,ends_at,changed_at,changed_channel)
       SELECT owner_id,id,$2,'evento-sintetico','v1',now(),now(),now(),'web' FROM drive_transcripts WHERE owner_id=$1 LIMIT 1`,
      [titular, calendario],
    );
  }
  // O evento de A guarda participante ainda não conferido, que a tela não mostra.
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_day,end_day,changed_at,attendees,attendees_incomplete)
     VALUES ($1,$3,$5,'evento-a','Evento sintético de A','2026-03-16','2026-03-17',$7,
             '[{"name":"Pessoa não conferida","email":"nao-conferida@exemplo.invalid","response":"accepted"}]'::jsonb, false),
            ($2,$4,$6,'evento-b','Evento sintético de B','2026-03-16','2026-03-17',$7,'[]'::jsonb,false)`,
    [
      pessoa.titular,
      outra.titular,
      ambiente.novoId(),
      ambiente.novoId(),
      calendarioA,
      calendarioB,
      instanteDaConclusao,
    ],
  );
  const arquivoA = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel)
     VALUES ($1,$3,$5,'arquivo-externo-a',$7,$7,'web'),
            ($2,$4,$6,'arquivo-externo-b',$7,$7,'web')`,
    [
      pessoa.titular,
      outra.titular,
      arquivoA,
      ambiente.novoId(),
      conexaoA,
      conexaoB,
      instanteDaConclusao,
    ],
  );
  for (const [titular, conexao] of [
    [pessoa.titular, conexaoA],
    [outra.titular, conexaoB],
  ] as const) {
    await ambiente.comoAdmin(
      `INSERT INTO drive_copies (owner_id,id,connection_id,item_id,generation,source_version,format,
         name,object_id,version_id,final_operation_id,status,reason,created_at,changed_at,changed_channel)
       VALUES ($1,$2,$3,$4,1,'1','original','Cópia sintética.pdf',$5,$6,$7,'falhou','origem_mudou',$8,$8,'web')`,
      [
        titular,
        ambiente.novoId(),
        conexao,
        ambiente.novoId(),
        ambiente.novoId(),
        ambiente.novoId(),
        ambiente.novoId(),
        instanteDaConclusao,
      ],
    );
  }
  // Uma linha de A em cada tabela do ClickUp: a conferência das colunas exige registro.
  const externa = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO clickup_task_links (owner_id, id, workspace_id, external_id) VALUES ($1, $2, 'espaco', 'externa')",
    [pessoa.titular, externa],
  );
  await ambiente.comoAdmin(
    "INSERT INTO clickup_task_access (owner_id, task_id, connection_id, content) VALUES ($1, $2, $3, '{}'::jsonb)",
    [pessoa.titular, externa, conexaoA],
  );
  await ambiente.comoAdmin(
    "INSERT INTO clickup_task_positions (owner_id, task_id, position) VALUES ($1, $2, repeat('4', 32))",
    [pessoa.titular, externa],
  );
  await ambiente.comoAdmin(
    "INSERT INTO clickup_private_notes (owner_id, task_id, version, text, changed_at, changed_channel) VALUES ($1, $2, 1, 'anotação sintética A', now(), 'web')",
    [pessoa.titular, externa],
  );
  for (const texto of [
    `INSERT INTO clickup_catalog (owner_id, id, connection_id, workspace_id, kind, external_id, space_id, name, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), $2, 'espaco', 'list', 'lista', 'area', 'Lista de A', now(), 'web')`,
    `INSERT INTO clickup_loads (owner_id, id, connection_id, workspace_id, generation, assignee_id, selected_lists, closed_since, started_at)
       VALUES ($1, gen_random_uuid(), $2, 'espaco', 1, 'pessoa', '["lista"]'::jsonb, now(), now())`,
    `INSERT INTO clickup_load_items (owner_id, connection_id, workspace_id, external_id, content)
       VALUES ($1, $2, 'espaco', 'externa', '{}'::jsonb)`,
    `INSERT INTO clickup_discoveries (owner_id, id, connection_id, generation, started_at)
       VALUES ($1, gen_random_uuid(), $2, 1, now())`,
    `INSERT INTO clickup_status_groups (owner_id, id, connection_id, workspace_id, original_status, local_group, changed_at, changed_channel)
       VALUES ($1, gen_random_uuid(), $2, 'espaco', 'aberta', 'open', now(), 'web')`,
  ])
    await ambiente.comoAdmin(texto, [pessoa.titular, conexaoA]);
  const canal = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO clickup_notice_channels (owner_id, id, connection_id, workspace_id, generation, health, checked_at)
       VALUES ($1, $2, $3, 'espaco', 1, 'active', now())`,
    [pessoa.titular, canal, conexaoA],
  );
  for (const texto of [
    `INSERT INTO clickup_notice_events (owner_id, channel_id, event_id, task_id, sequence, received_at)
       VALUES ($1, $2, 'aviso', 'externa', 1, now())`,
    `INSERT INTO clickup_notice_watermarks (owner_id, channel_id, task_id, sequence)
       VALUES ($1, $2, 'externa', 1)`,
    `INSERT INTO clickup_notice_pending (owner_id, channel_id, task_id, sequence)
       VALUES ($1, $2, 'externa', 1)`,
  ])
    await ambiente.comoAdmin(texto, [pessoa.titular, canal]);
  await ambiente.comoAdmin(
    "INSERT INTO clickup_notice_losses (owner_id, task_id, connection_id, lost_at) VALUES ($1, $2, $3, now())",
    [pessoa.titular, externa, conexaoA],
  );
  const segredoDeTeste = "credencial de conexão sintética A";
  await ambiente.comoAdmin(
    `
    INSERT INTO connection_private.connection_secrets (owner_id, id, key_number, sealed)
    VALUES ($1,$2,1,$3)
  `,
    [pessoa.titular, conexaoA, Buffer.from(segredoDeTeste)],
  );
  await ambiente.comoAdmin(`
    INSERT INTO identity."oauthClient" ("clientId","clientSecret",name,"redirectUris")
    VALUES ('app-exportacao-a','segredo-sintetico','Aplicativo de A','[]'),
           ('app-exportacao-b','outro-segredo','Aplicativo de B','[]')
  `);
  await ambiente.comoAdmin(
    `
    INSERT INTO identity.authorized_client (owner_id, client_id, channel)
      VALUES ($1,'app-exportacao-a','mac'), ($2,'app-exportacao-b','mac')
  `,
    [pessoa.titular, outra.titular],
  );
  await ambiente.comoAdmin(
    `
    INSERT INTO identity."oauthConsent" ("userId","clientId","scopes","createdAt","updatedAt")
      VALUES ($1,'app-exportacao-a','["escopo-interno"]',$3,$3), ($2,'app-exportacao-b','[]',$3,$3)
  `,
    [pessoa.titular, outra.titular, instanteDaConclusao],
  );
  await ambiente.comoAdmin(
    `
    INSERT INTO identity.client_capability (owner_id, client_id, capability)
      VALUES ($1,'app-exportacao-a','tarefas.ler'), ($1,'app-exportacao-a','tarefas.escrever'), ($1,'app-exportacao-a','agenda.ler'), ($1,'app-exportacao-a','zzz.permissao-antiga')
  `,
    [pessoa.titular],
  );
  await ambiente.comoAdmin(
    `
    INSERT INTO identity.approved_client_capability (owner_id, client_id, capability)
      VALUES ($1,'app-exportacao-a','tarefas.ler'), ($1,'app-exportacao-a','agenda.ler'), ($1,'app-exportacao-a','zzz.permissao-antiga')
  `,
    [pessoa.titular],
  );
  await ambiente.comoAdmin(
    `
    INSERT INTO identity."oauthAccessToken" (token, "clientId", "userId", "expiresAt", "createdAt", scopes)
      VALUES ('token-sintetico', 'app-exportacao-a', $1, $2::timestamptz + interval '1 day', $2, '[]')
  `,
    [pessoa.titular, instanteDaConclusao],
  );

  const rascunhoA = ambiente.novoId();
  const rascunhoB = ambiente.novoId();
  const conteudoRascunho = (connection: string, body: string) => ({
    connection,
    to: ["pessoa@exemplo.invalid"],
    cc: [],
    subject: "Rascunho sintético",
    body,
    attachments: [],
    thread: null,
    message_id: null,
    references: [],
  });
  const conteudoA = conteudoRascunho(conexaoA, "Texto sintético exclusivo de A");
  const conteudoB = conteudoRascunho(conexaoB, "Texto sintético exclusivo de B");
  for (const [titular, id, conteudo] of [
    [pessoa.titular, rascunhoA, conteudoA],
    [outra.titular, rascunhoB, conteudoB],
  ] as const) {
    await ambiente.comoAdmin(
      `INSERT INTO gmail_drafts (owner_id, id, content, version, changed_at, channel)
       VALUES ($1, $2, $3::jsonb, 1, now(), 'web')`,
      [titular, id, JSON.stringify(conteudo)],
    );
  }

  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const moduloDasConexoes = moduloDeConexoes({
    chaveDosResumos: "chave-sintetica",
    provedores: [
      {
        servico: "servico-sintetico",
        nome: "Agenda de teste",
        descricao: "Agenda sintética",
        permissoes: [
          { id: "ver-a", nome: "Ver compromissos", escopos: ["agenda.ler"], acesso: "consultar" },
        ],
        autorizador: criarProvedorSimulado({ endereco: `${ORIGEM}/simulacao-conexoes` }),
      },
    ],
    segredos: criarSegredos(null),
    ids: ambiente.fontes.ids,
    registrar: () => {},
  });
  const registrar = vi.fn();
  const fontes = {
    ...ambiente.fontes,
    registrar,
    modulos: comConfigurados(ambiente.fontes.modulos, [moduloDasConexoes]),
    aceitesExigidos: { ...textosAtuais(), privacidade: (textosAtuais().privacidade ?? 0) + 1 },
  };
  const consultaComum = await criarApi(fontes).tratar(
    new Request(`${ORIGEM}/api/v1/consultas/minhaConta`, {
      headers: pessoa.cabecalhos,
    }),
  );
  expect(consultaComum.status).toBe(403);
  expect(await consultaComum.json()).toMatchObject({ error: { code: "aceite_pendente" } });
  const pacote = criarExportacao(fontes, { armazenamento, exclusoes: FORA_DA_EXPORTACAO });
  // A porta real de senha, incluindo a recusa sem sessão, é provada na suíte de identidade.
  const api = criarApiDeExportacao(fontes, { confirmarSenha: async () => true }, pacote);
  const pedir = (tratar: typeof api, titular = pessoa) =>
    tratar(
      new Request(`${ORIGEM}${ROTA}`, {
        method: "POST",
        headers: { ...titular.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ password: "somente a prova do aceite" }),
      }),
    );
  expect((await pedir(api)).status).toBe(200);
  await criarExecutor({ ...fontes, modulos: [pacote.modulo] }).executar();

  const ver = (tratar: typeof api, caminho: string, titular = pessoa) =>
    tratar(new Request(`${ORIGEM}${caminho}`, { headers: titular.cabecalhos }));
  const pronta = await ver(api, ROTA);
  const situacao = (await pronta.json()) as { data: { parts: { url: string }[] } };
  const primeiraParte = situacao.data.parts[0];
  expect(primeiraParte).toBeDefined();
  if (!primeiraParte) throw new Error("A parte esperada não existe.");
  // Saber o endereço da parte de A não permite a B baixá-la nem descobrir se ela existe.
  const estadoDaExportacao = () =>
    ambiente.comoAdmin("SELECT * FROM account_exports WHERE owner_id = $1 ORDER BY id", [
      pessoa.titular,
    ]);
  const antesDaTentativa = await estadoDaExportacao();
  expect(antesDaTentativa.length).toBeGreaterThan(0);
  vi.doMock("../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../servidor/montagem.ts")>()),
    montagem: () => ({ apiDeExportacao: api }),
  }));
  try {
    const { GET } = await import("../app/api/v1/exportacao/[[...parte]]/route.ts");
    const deAParaB = await ver(GET, primeiraParte.url, outra);
    const inexistenteParaB = await ver(GET, `${ROTA}/${ambiente.novoId()}/1`, outra);
    expect(deAParaB.status).toBe(404);
    expect(inexistenteParaB.status).toBe(404);
    expect(await deAParaB.json()).toEqual(await inexistenteParaB.json());
    expect(await estadoDaExportacao()).toEqual(antesDaTentativa);
  } finally {
    vi.doUnmock("../servidor/montagem.ts");
  }
  const dados: RegistroExportado[] = [];
  const leitura: string[] = [];
  for (const { url } of situacao.data.parts) {
    const arquivo = await ver(api, url);
    expect(arquivo.status).toBe(200);
    const bytes = Buffer.from(await arquivo.arrayBuffer());
    dados.push(...lerRegistrosDoTar(bytes));
    leitura.push(bytes.toString("utf8"));
  }
  const apps = dados.filter(({ tipo }) => tipo === "aplicativos-autorizados");
  expect(apps).toContainEqual(
    expect.objectContaining({
      registro: expect.objectContaining({ name: "Aplicativo para Mac" }),
    }),
  );
  expect(apps.filter(({ registro }) => registro.name === "Aplicativo de A")).toEqual([
    {
      modulo: "identidade",
      tipo: "aplicativos-autorizados",
      registro: {
        name: "Aplicativo de A",
        capabilities: ["agenda.ler", "tarefas.ler", "zzz.permissao-antiga"],
        authorized_at: instanteDaConclusao,
      },
    },
  ]);
  expect(
    leitura.some((parte) => /segredo-sintetico|token-sintetico|Aplicativo de B/.test(parte)),
  ).toBe(false);
  conferirColunas(dados);
  expect(
    dados.filter(({ modulo, tipo }) => modulo === "arquivos" && tipo === "rascunhos-gmail"),
  ).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({ id: rascunhoA, content: conteudoA }),
    }),
  ]);
  expect(JSON.stringify(dados)).not.toContain("Texto sintético exclusivo de B");
  // Há linha de A nas três, e nenhuma sai: são material de trabalho da sincronização.
  expect(
    [...new Set(dados.filter(({ modulo }) => modulo === "clickup").map(({ tipo }) => tipo))].sort(),
  ).toEqual([
    "acessos",
    "anotacoesParticulares",
    "avisosPendentes",
    "avisosRecebidos",
    "canaisDeAviso",
    "escolhas",
    "posicoes",
    "sequenciasDeAviso",
    "situacoes",
    "tarefasIndisponiveis",
    "vinculos",
  ]);
  for (const { referencia } of referencias) expect(JSON.stringify(dados)).not.toContain(referencia);
  expect(JSON.stringify(dados)).not.toContain("diagnostic_ref");
  expect(JSON.stringify(dados)).not.toContain("indicederivadoexclusivoa");
  expect(JSON.stringify(dados)).not.toContain("indicederivadoexclusivob");
  expect(leitura.some((parte) => parte.includes("indicederivadoexclusivo"))).toBe(false);
  expect(JSON.stringify(dados)).toContain("Transcrição sintética de A");
  expect(JSON.stringify(dados)).not.toContain("Transcrição sintética de B");
  expect(dados.filter(({ modulo, tipo }) => modulo === "agenda" && tipo === "eventos")).toEqual([
    expect.objectContaining({ registro: expect.objectContaining({ id: eventoA }) }),
  ]);
  expect(dados.filter(({ modulo, tipo }) => modulo === "tarefas" && tipo === "posicoes")).toEqual([
    expect.objectContaining({ registro: { task_id: tarefa, order: 1 } }),
  ]);
  expect(
    dados.filter(({ modulo, tipo }) => modulo === "assistente" && tipo === "permissoes"),
  ).toEqual([
    expect.objectContaining({ registro: expect.objectContaining({ policy: "sintetica-a" }) }),
  ]);
  expect(
    dados.filter(({ modulo, tipo }) => modulo === "conexoes" && tipo === "calendarios"),
  ).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({
        id: calendarioA,
        name: "Calendário sintético de A",
        visible: true,
      }),
    }),
  ]);
  expect(
    dados.filter(({ modulo, tipo }) => modulo === "conexoes" && tipo === "eventos_google"),
  ).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({
        title: "Evento sintético de A",
        start_day: "2026-03-16",
        end_day: "2026-03-17",
        attendees: [],
        attendees_incomplete: true,
      }),
    }),
  ]);
  expect(JSON.stringify(dados)).not.toContain("nao-conferida@exemplo.invalid");
  expect(leitura.join("")).not.toContain("nao-conferida@exemplo.invalid");
  expect(
    dados.filter(({ modulo, tipo }) => modulo === "conexoes" && tipo === "arquivos_google"),
  ).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({ id: arquivoA, external_id: "arquivo-externo-a" }),
    }),
  ]);
  expect(JSON.stringify(dados)).not.toContain("arquivo-externo-b");
  expect(JSON.stringify(dados)).not.toContain("Evento sintético de B");
  const conexoes = dados.filter(({ tipo }) => tipo === "conexoes");
  expect(conexoes).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({
        id: conexaoA,
        label: "Conexão sintética de A",
        permissions: ["ver-a"],
      }),
    }),
  ]);
  expect(dados.filter(({ tipo }) => tipo === "aparelhos")).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({ name: "Mac sintético de A", app_version: "0.1.0" }),
    }),
  ]);
  const textoDaCopia = leitura.join("");
  expect(textoDaCopia).toContain("Mac sintético de A");
  expect(textoDaCopia).toContain("Conexão sintética de A");
  expect(textoDaCopia).toContain("<dd>Desconectando</dd>");
  expect(textoDaCopia).toContain("<dd>Agenda de teste</dd>");
  expect(textoDaCopia).toContain("<dd>Ver compromissos</dd>");
  expect(textoDaCopia).not.toContain("<dd>servico-sintetico</dd>");
  expect(textoDaCopia).not.toContain("<dd>ver-a</dd>");
  expect(textoDaCopia).toContain("O identificador interno da conta no serviço conectado.");
  for (const ausente of [
    "Calendário sintético de B",
    "calendario-externo-a",
    "calendario-externo-b",
    calendarioB,
    "Compromisso sintético de B",
    "Tarefa sintética de B",
    "sintetica-b",
    eventoB,
    tarefaDaOutra,
    "Mac sintético de B",
    "Conexão sintética de B",
    "externa-a",
    "externa-b",
    "ver-b",
    conexaoB,
    segredoDeTeste,
    Buffer.from(segredoDeTeste).toString("base64"),
    primeiroMac.acesso,
    primeiroMac.renovacao,
    primeiroMac.aparelho,
    segundoMac.acesso,
    segundoMac.renovacao,
    segundoMac.aparelho,
  ]) {
    expect(ausente).not.toBe("");
    expect(textoDaCopia).not.toContain(ausente);
  }
  expect(
    leitura.some((parte) => parte.includes("Ler a agenda, Ler tarefas, zzz.permissao-antiga")),
  ).toBe(true);
  const avisos = registrar.mock.calls
    .map(([registro]) => registro)
    .filter(
      (registro) =>
        typeof registro?.codigo === "string" && registro.codigo.startsWith("valor_sem_rotulo."),
    );
  expect(avisos).toEqual([expect.objectContaining({ codigo: "valor_sem_rotulo.capabilities" })]);
  expect(JSON.stringify(avisos)).not.toContain("zzz.permissao-antiga");
  expect(leitura.some((parte) => parte.includes("Falhas, alertas e totais de diagnóstico."))).toBe(
    true,
  );
  expect(leitura.some((parte) => parte.includes("historico-de-leitura.html"))).toBe(true);
  expect(leitura.some((parte) => parte.includes("organizacao-do-drive.html"))).toBe(true);
  expect(leitura.some((parte) => parte.includes('"storage_key"'))).toBe(false);
  const tarefaExportada = dados.find(
    ({ modulo, tipo }) => modulo === "tarefas" && tipo === "tarefas",
  );
  expect(tarefaExportada?.registro).toMatchObject({
    id: tarefa,
    completed_at: instanteDaConclusao,
    created_at: instanteDaCriacao,
    changed_at: instanteDaConclusao,
    changed_channel: "web",
  });

  expect(
    leitura.some((parte) => parte.includes("inicio.html")),
    "índice no TAR",
  ).toBe(true);
  expect(
    leitura.some((parte) => parte.includes(">Concluída<")),
    "situação legível",
  ).toBe(true);

  expect((await pedir(api, outra)).status).toBe(200);
  await criarExecutor({ ...fontes, modulos: [pacote.modulo] }).executar();
  const prontaDaOutra = await ver(api, ROTA, outra);
  const situacaoDaOutra = (await prontaDaOutra.json()) as { data: { parts: { url: string }[] } };
  expect(situacaoDaOutra.data.parts.length).toBeGreaterThan(0);
  const dadosDaOutra: RegistroExportado[] = [];
  for (const { url } of situacaoDaOutra.data.parts) {
    const arquivo = await ver(api, url, outra);
    expect(arquivo.status).toBe(200);
    dadosDaOutra.push(...lerRegistrosDoTar(Buffer.from(await arquivo.arrayBuffer())));
  }
  expect(
    dadosDaOutra.filter(({ modulo, tipo }) => modulo === "arquivos" && tipo === "rascunhos-gmail"),
  ).toEqual([
    expect.objectContaining({
      registro: expect.objectContaining({ id: rascunhoB, content: conteudoB }),
    }),
  ]);
  expect(JSON.stringify(dadosDaOutra)).not.toContain("Texto sintético exclusivo de A");
});

it("explica o que sai e o que fica no inventário do serviço", () => {
  const projecoes = [
    // Identidade e autorização. São mantidos somente nome, e-mail e autorização que vale hoje.
    [
      "identity.user",
      "name email",
      "id image emailVerified createdAt updatedAt",
      "Vínculo, verificação e datas técnicas do acesso.",
    ],
    [
      "identity.pending_email_change",
      "address requested_at",
      "owner_id",
      "A cópia mostra o endereço pendente e quando foi solicitado; o vínculo interno fica no serviço.",
    ],
    [
      "identity.separated_access",
      "separated_at expires_at expired_at",
      "user_id",
      "A cópia mostra a separação e seus prazos; o vínculo interno fica no serviço.",
    ],
    [
      "identity.oauthClient",
      "name",
      "id clientId clientSecret clientDiscoveryId disabled skipConsent enableEndSession subjectType scopes clientCredentialsScopes createdAt updatedAt uri icon tos policy softwareId softwareVersion softwareStatement redirectUris postLogoutRedirectUris backchannelLogoutUri backchannelLogoutSessionRequired tokenEndpointAuthMethod applicationType jwks jwksUri grantTypes responseTypes requirePKCE dpopBoundAccessTokens referenceId metadata userId contacts",
      "Cadastro técnico do aplicativo e credenciais.",
    ],
    [
      "identity.authorized_client",
      "",
      "owner_id client_id channel version revoked_at generation",
      "Vínculo e controles internos que identificam a autorização vigente para a cópia.",
    ],
    [
      "identity.oauthConsent",
      "updatedAt",
      "id clientId userId referenceId resources requestedUserInfoClaims scopes createdAt",
      "Vínculos e escopos internos do protocolo. A cópia usa as capacidades efetivamente aceitas.",
    ],
    [
      "identity.approved_client_capability",
      "capability",
      "owner_id client_id version",
      "Vínculo interno com o aplicativo e versão de controle.",
    ],
    [
      "identity.device",
      "client_id name app_version created_at last_contact_at ended_at",
      "owner_id id generation",
      "Vínculo interno com o titular e controle das concessões do aparelho.",
    ],
    // Arquivos. O caminho legível é calculado e o ponteiro atual sai como indicação na versão.
    [
      "public.stored_objects",
      "id current_version_id",
      "owner_id version purpose original_name current_key current_status current_sequence last_sequence created_at",
      "Nome da versão já sai. Os outros campos controlam vínculo, finalidade e estado operacional da guarda.",
    ],
    [
      "public.stored_versions",
      "id original_name media_type",
      "owner_id object_id version sequence operation_id arrival_key arrival_kind final_key final_kind declared_size declared_sha256 stored_size stored_sha256 quota_reserved_size status created_at expires_at finished_at checking_token checking_until",
      "Campos internos para localizar, conferir e entregar bytes. A cópia leva os bytes guardados e o seu estado legível.",
    ],
  ] as const;
  const excluidas = [
    {
      motivo:
        "Chave e escolha técnicas para retomar rascunhos cifrados no navegador; o texto não fica no serviço.",
      tabelas: ["public.draft_keys"],
    },
    {
      motivo: "Segredo de recuperação de acesso, válido por uma hora.",
      tabelas: [
        "identity.password_recovery",
        "identity.email_confirmation",
        "identity.unconfirmed_recovery",
      ],
    },
    {
      motivo:
        "Envio dos e-mails da conta: a mensagem com o link ainda por sair, resumos do endereço e a contagem sem pessoa.",
      tabelas: [
        "identity.email_delivery_rate",
        "identity.email_outbox",
        "identity.email_sent",
        "identity.email_suppression",
        "identity.email_count",
      ],
    },
    {
      motivo: "Registro de quem opera o serviço, sem dado de quem usa o produto.",
      tabelas: ["operation_switches.changes", "operation_switches.overdue_alerts"],
    },
    {
      motivo: "Credenciais, tokens e material de autenticação ou assinatura.",
      tabelas: [
        "identity.account",
        "identity.session",
        "identity.verification",
        "identity.jwks",
        "identity.oauthClientAssertion",
        "identity.oauthAccessToken",
        "identity.oauthRefreshToken",
        "identity.authorization_code_grant",
        "identity.answered_consent",
        "identity.deleted_account_tokens",
      ],
    },
    {
      motivo: "Configuração do protocolo e capacidades pedidas antes da aprovação.",
      tabelas: [
        "identity.oauthResource",
        "identity.oauthClientResource",
        "identity.client_capability",
      ],
    },
    {
      motivo:
        "Controle técnico de tentativas e autorizações de acesso privado, sem provas nem passes em claro.",
      tabelas: [
        "public.private_access_attempts",
        "public.private_access_epochs",
        "public.private_access_passes",
      ],
    },
    {
      motivo:
        "Falhas, alertas e totais técnicos da operação, que podem reunir informações de várias contas.",
      tabelas: [
        "operation_diagnostics.account_usage",
        "operation_diagnostics.alerts",
        "operation_diagnostics.episodes",
        "operation_diagnostics.events",
        "operation_diagnostics.usage_totals",
      ],
    },
    {
      motivo: "Controle técnico da sincronização, da fila de trabalhos e das chaves da guarda.",
      tabelas: [
        "identity.agent_call_rate",
        "identity.daily_network_key",
        "identity.password_attempt",
        "identity.password_denial",
        "identity.recovery_network_rate_limit",
        "identity.recovery_rate_limit",
        "identity.registration_daily_slot",
        "identity.registration_rate_limit",
        "identity.used_challenge",
        "public.change_counters",
        "public.operation_receipts",
        "public.change_log",
        "public.used_identifiers",
        "public.jobs",
        "public.account_erasures",
        "public.stored_keys",
        "storage_private.removal_queue",
        "sync_meta.journal_epoch",
        "activity_private.test_accounts",
        "activity_private.action_series",
        "activity_private.active_people_daily",
      ],
    },
    {
      motivo:
        "Controle técnico da cópia de segurança: chaves do que mudou, sem conteúdo, e avisos.",
      tabelas: [
        "recovery.changes",
        "recovery.state",
        "recovery.origin",
        "recovery.copy_control",
        "recovery.copy_episodes",
        "recovery.copy_alerts",
      ],
    },
  ];
  const declaradas = [
    ...projecoes.map(([tabela]) => tabela),
    ...excluidas.flatMap(({ tabelas }) => tabelas),
  ];
  expect(declaradas.sort()).toEqual(inventarioDoServico.map(({ tabela }) => tabela).sort());
  for (const [tabela, sai, fica, motivo] of projecoes) {
    const inventario = inventarioDoServico.find((item) => item.tabela === tabela);
    if (!inventario) throw new Error(`Inventário ausente para ${tabela}.`);
    expect([sai, fica].join(" ").trim().split(" ").sort(), motivo).toEqual(
      Object.keys(inventario.colunas).sort(),
    );
  }
});
