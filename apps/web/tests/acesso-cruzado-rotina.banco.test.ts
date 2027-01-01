/** Pedidos válidos da dona, tentados antes por outra conta e por um alvo inexistente. */
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { identificadoresEm, linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let tabelas: string[];
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  tabelas = await tabelasComTitular(ambiente);
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
async function criar(pessoa: Pessoa, comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando(comando, { entity_id: id, changes: novos(campos) });
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
  return id;
}

/** O identificador só substitui o alvo; o resto do pedido permanece igual. */
async function provar(
  comando: string,
  alvo: string,
  pedido: (id: string) => Record<string, unknown>,
) {
  const inexistente = await b.comando(comando, pedido(ambiente.novoId()));
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const alheio = await b.comando(comando, pedido(alvo));
  expect(alheio.status).toBe(inexistente.status);
  expect(alheio.corpo.receipt).toMatchObject({
    result: inexistente.corpo.receipt.result,
    code: inexistente.corpo.receipt.code,
  });
  expect(alheio.corpo.receipt.result).not.toBe("applied");
  const corpo = JSON.stringify(alheio.corpo);
  expect(corpo).not.toContain("Segredo sintético de A");
  const enviados = new Set(identificadoresEm(JSON.stringify(pedido(alvo))));
  const deA = new Set(identificadoresEm(JSON.stringify(antes)));
  expect(identificadoresEm(corpo).filter((id) => deA.has(id) && !enviados.has(id))).toEqual([]);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  const proprio = await a.comando(comando, pedido(alvo));
  expect(proprio.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

it("marcarDia não marca o hábito de outra conta", async () => {
  const habito = await criar(a, "criarHabito", {
    name: "Segredo sintético de A",
    weekly_target: 3,
    icon: "target",
  });
  await provar("marcarDia", habito, (id) => ({
    entity_id: id,
    observed_version: 1,
    changes: { day_2026_03_16: { seen: false, next: true } },
  }));
});

async function livro() {
  return criar(a, "criarLivro", {
    title: "Segredo sintético de A",
    author: null,
    edition: null,
    page_count: 200,
    initial_page: null,
  });
}
async function leitura(obra: string) {
  return criar(a, "registrarLeitura", {
    work_id: obra,
    page: 84,
    minutes: 20,
    confirmed_rewind: false,
  });
}

it("excluirRegistroDeLeitura não exclui leitura alheia", async () => {
  const id = await leitura(await livro());
  await provar("excluirRegistroDeLeitura", id, (entity_id) => ({
    entity_id,
    observed_version: 1,
    changes: {
      deleted: { seen: false, next: true },
      page: { seen: 84, next: 84 },
      minutes: { seen: 20, next: 20 },
    },
  }));
});

it("desfazerExclusaoDeLeitura não restaura leitura alheia", async () => {
  const id = await leitura(await livro());
  const excluida = await a.comando("excluirRegistroDeLeitura", {
    entity_id: id,
    observed_version: 1,
    changes: {
      deleted: { seen: false, next: true },
      page: { seen: 84, next: 84 },
      minutes: { seen: 20, next: 20 },
    },
  });
  expect(excluida.corpo.receipt.result).toBe("applied");
  await provar("desfazerExclusaoDeLeitura", id, (entity_id) => ({
    entity_id,
    observed_version: 2,
    changes: { deleted: { seen: true, next: false } },
  }));
});

it("desfazerAssistido não altera filme alheio", async () => {
  const obra = await criar(a, "criarFilme", {
    title: "Segredo sintético de A",
    release_year: null,
    duration_minutes: 108,
    initial_minute: null,
  });
  const id = await criar(a, "registrarAssistido", {
    work_id: obra,
    season: null,
    episode: null,
    minute: 50,
    confirmed_rewind: false,
  });
  await provar("desfazerAssistido", id, (entity_id) => ({
    entity_id,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  }));
});

it("alterarObra não edita obra alheia", async () => {
  const id = await livro();
  await provar("alterarObra", id, (entity_id) => ({
    entity_id,
    observed_version: 1,
    changes: { title: { seen: "Segredo sintético de A", next: "Outro título sintético" } },
  }));
});

it("desfazerExclusaoDeObra não restaura obra alheia", async () => {
  const id = await livro();
  const excluida = await a.comando("excluirObra", {
    entity_id: id,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(excluida.corpo.receipt.result).toBe("applied");
  await provar("desfazerExclusaoDeObra", id, (entity_id) => ({
    entity_id,
    observed_version: 2,
    changes: { deleted: { seen: true, next: false } },
  }));
});

async function curso() {
  const materia = ambiente.novoId();
  const id = await criar(a, "aceitarCurso", {
    state: JSON.stringify({
      name: "Segredo sintético de A",
      project_id: null,
      notebook_id: null,
      subjects: [
        {
          id: materia,
          name: "Matéria sintética",
          subject: "",
          status: "a_comecar",
          icon: "book",
          exam_name: "Prova",
          exam_on: "2026-03-24",
          lessons: [
            { id: ambiente.novoId(), name: "Aula sintética", minutes: 30, completed: false },
          ],
        },
      ],
    }),
    notebook_name: null,
  });
  return { id, materia };
}
function estado(cursoId: string, materia: string, status: "andando" | "pausada" | "concluida") {
  return {
    course_id: cursoId,
    subject_id: materia,
    lesson_id: null,
    plan_id: null,
    planned_id: null,
    day: "2026-03-16",
    status,
    accumulated_ms: 0,
    started_at: status === "andando" ? "2026-03-16T14:00:00Z" : null,
    minutes: status === "concluida" ? 30 : null,
    complete_lesson: false,
    note: "Segredo sintético de A",
  };
}
for (const comando of ["iniciarSessaoEstudo", "registrarSessaoEstudo"] as const) {
  it(`${comando} não usa curso alheio`, async () => {
    const { id, materia } = await curso();
    const sessao = ambiente.novoId();
    const status = comando === "iniciarSessaoEstudo" ? "andando" : "concluida";
    await provar(comando, id, (course_id) => ({
      entity_id: sessao,
      changes: novos({ state: JSON.stringify(estado(course_id, materia, status)) }),
    }));
  });
}
for (const [comando, inicial, destino] of [
  ["pausarSessaoEstudo", "andando", "pausada"],
  ["retomarSessaoEstudo", "pausada", "andando"],
  ["encerrarSessaoEstudo", "andando", "concluida"],
  ["corrigirSessaoEstudo", "concluida", "concluida"],
] as const) {
  it(`${comando} não muda sessão alheia`, async () => {
    const { id: cursoId, materia } = await curso();
    const andando = estado(cursoId, materia, "andando");
    const sessao = await criar(
      a,
      inicial === "concluida" ? "registrarSessaoEstudo" : "iniciarSessaoEstudo",
      {
        state: JSON.stringify(
          inicial === "concluida" ? estado(cursoId, materia, "concluida") : andando,
        ),
      },
    );
    if (inicial === "pausada") {
      const pausada = estado(cursoId, materia, "pausada");
      const resposta = await a.comando("pausarSessaoEstudo", {
        entity_id: sessao,
        observed_version: 1,
        changes: { state: { seen: JSON.stringify(andando), next: JSON.stringify(pausada) } },
      });
      expect(resposta.corpo.receipt.result).toBe("applied");
    }
    const [linha] = await ambiente.comoAdmin<{ state: string; version: number }>(
      "SELECT state, version FROM study_sessions WHERE owner_id = $1 AND id = $2",
      [a.titular, sessao],
    );
    if (!linha) throw new Error("Sessão sintética ausente.");
    const novo = {
      ...JSON.parse(linha.state),
      ...estado(cursoId, materia, destino),
      note: "Correção sintética",
    };
    await provar(comando, sessao, (entity_id) => ({
      entity_id,
      observed_version: linha.version,
      changes: { state: { seen: linha.state, next: JSON.stringify(novo) } },
    }));
  });
}

function janelaDoPlano(course_id: string, subject_id: string) {
  return {
    course_id,
    subject_id,
    exam_on: "2026-03-24",
    minutes_per_day: 60,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: 1080,
    to: 1320,
    removed: [],
  };
}
async function previa(pessoa: Pessoa, janela: object, plan_id: string | null) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/previaDoPlano`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ pedido: JSON.stringify({ ...janela, plan_id }) }),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}
function sessoesDaPrevia(resposta: { corpo: { data: { sessions: Record<string, unknown>[] } } }) {
  return resposta.corpo.data.sessions.map(({ title: _titulo, ...sessao }) => ({
    id: ambiente.novoId(),
    ...sessao,
  }));
}
it("previaDoPlano não revela o curso de outra conta", async () => {
  const { id, materia } = await curso();
  const janela = janelaDoPlano(id, materia);
  const ausente = await previa(b, janelaDoPlano(ambiente.novoId(), materia), null);
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const alheia = await previa(b, janela, null);
  expect(alheia.status).toBe(ausente.status);
  expect(alheia.corpo.error?.code).toBe(ausente.corpo.error?.code);
  expect(alheia.corpo.data).toEqual(ausente.corpo.data);
  const corpo = JSON.stringify(alheia.corpo);
  expect(corpo).not.toContain("Segredo sintético de A");
  const enviados = new Set(identificadoresEm(JSON.stringify(janela)));
  const deA = new Set(identificadoresEm(JSON.stringify(antes)));
  expect(identificadoresEm(corpo).filter((id) => deA.has(id) && !enviados.has(id))).toEqual([]);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  const propria = await previa(a, janela, null);
  expect(propria.status).toBe(200);
  expect(propria.corpo.data.status).toBe("calculada");
  expect(propria.corpo.data.sessions.length).toBeGreaterThan(0);
});

it("aceitarPlano não aceita curso de outra conta", async () => {
  const { id, materia } = await curso();
  const janela = janelaDoPlano(id, materia);
  const calculada = await previa(a, janela, null);
  expect(calculada.corpo.data.status).toBe("calculada");
  const sessions = sessoesDaPrevia(calculada);
  const plano = ambiente.novoId();
  await provar("aceitarPlano", id, (course_id) => ({
    entity_id: plano,
    changes: novos({ state: JSON.stringify({ ...janela, course_id, sessions }) }),
  }));
});

it("replanejarPlano não altera plano alheio", async () => {
  const { id, materia } = await curso();
  const janela = janelaDoPlano(id, materia);
  const calculada = await previa(a, janela, null);
  expect(calculada.corpo.data.status).toBe("calculada");
  const plano = await criar(a, "aceitarPlano", {
    state: JSON.stringify({ ...janela, sessions: sessoesDaPrevia(calculada) }),
  });
  const nova = await previa(a, janela, plano);
  expect(nova.corpo.data.status).toBe("calculada");
  const [linha] = await ambiente.comoAdmin<{ state: string; version: number }>(
    "SELECT state, version FROM study_plans WHERE owner_id = $1 AND id = $2",
    [a.titular, plano],
  );
  if (!linha) throw new Error("Plano sintético ausente.");
  const state = JSON.stringify({ ...janela, sessions: sessoesDaPrevia(nova) });
  await provar("replanejarPlano", plano, (entity_id) => ({
    entity_id,
    observed_version: linha.version,
    changes: { state: { seen: linha.state, next: state } },
  }));
});

it("acertarOcorrencia não altera ocorrência alheia", async () => {
  const serie = await criar(a, "criarRepeticao", {
    name: "Segredo sintético de A",
    amount_cents: 1190,
    frequency: "mensal",
    starts_on: "2026-03-18",
    until_on: null,
    alert_time: null,
  });
  await criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "financas" || id === "avisos"),
  }).executar();
  const [linha] = await ambiente.comoAdmin<{ id: string; version: number; series_mark: string }>(
    "SELECT id, version, series_mark FROM bills WHERE owner_id = $1 AND series_id = $2 ORDER BY due_on LIMIT 1",
    [a.titular, serie],
  );
  if (!linha) throw new Error("Ocorrência sintética ausente.");
  await provar("acertarOcorrencia", linha.id, (entity_id) => ({
    entity_id,
    observed_version: linha.version,
    changes: { rule_mark: { seen: linha.series_mark, next: `${linha.series_mark}!` } },
  }));
});

it("lancarNaFatura não usa cartão alheio", async () => {
  const cartao = await criar(a, "criarCartao", {
    name: "Segredo sintético de A",
    closing_day: 25,
    due_day: 5,
  });
  const item = ambiente.novoId();
  await provar("lancarNaFatura", cartao, (card_id) => ({
    entity_id: item,
    changes: novos({
      card_id,
      description: "Acerto sintético",
      kind: "juros",
      category: "juros",
      amount_cents: 1800,
      invoice_month: "2026-04",
    }),
  }));
});

it("pagarFatura não usa cartão alheio", async () => {
  const cartao = await criar(a, "criarCartao", {
    name: "Segredo sintético de A",
    closing_day: 25,
    due_day: 5,
  });
  await criar(a, "criarCompra", {
    card_id: cartao,
    description: "Compra sintética",
    category: "outros",
    amount_cents: 10000,
    installments: 1,
    bought_on: "2026-03-10",
  });
  const pagamento = ambiente.novoId();
  await provar("pagarFatura", cartao, (card_id) => ({
    entity_id: pagamento,
    changes: novos({
      card_id,
      amount_cents: 10000,
      paid_on: "2026-03-16",
      account_id: null,
      ledger_id: null,
      open_cents: 10000,
    }),
  }));
});

it("criarLancamento não usa conta bancária alheia", async () => {
  const conta = await criar(a, "criarContaBancaria", {
    name: "Segredo sintético de A",
    kind: "corrente",
    initial_cents: 0,
  });
  const lancamento = ambiente.novoId();
  await provar("criarLancamento", conta, (account_id) => ({
    entity_id: lancamento,
    changes: novos({
      kind: "saida",
      amount_cents: 500,
      occurred_on: "2026-03-16",
      description: "Saída sintética",
      category: null,
      account_id,
      destination_id: null,
    }),
  }));
});

it("criarOrcamento mantém os orçamentos de A e B separados", async () => {
  const anteriorA = await criar(a, "criarOrcamento", {
    month: "2026-02",
    limits: { moradia: 3000 },
  });
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const idB = await criar(b, "criarOrcamento", { month: "2026-03", limits: { moradia: 2000 } });
  const deB = await b.consulta("orcamentoDoMes", { mes: "2026-03" });
  expect(JSON.stringify(deB.corpo)).not.toContain(anteriorA);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  const idA = await criar(a, "criarOrcamento", { month: "2026-03", limits: { moradia: 1000 } });
  const deA = await a.consulta("orcamentoDoMes", { mes: "2026-03" });
  expect(JSON.stringify(deA.corpo)).toContain(idA);
  expect(JSON.stringify(deA.corpo)).not.toContain(idB);
  expect(JSON.stringify(deB.corpo)).toContain(idB);
  const deBDepois = await b.consulta("orcamentoDoMes", { mes: "2026-03" });
  expect(JSON.stringify(deBDepois.corpo)).not.toContain(idA);
  expect(JSON.stringify(deBDepois.corpo)).toContain(idB);
});
