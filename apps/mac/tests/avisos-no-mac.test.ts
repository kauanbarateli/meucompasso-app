// @vitest-environment node
/** Avisos como a janela do app local os monta: sem fila e sem relógio próprio, o macOS agenda. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  respostaCentral,
  respostaDoItem,
  respostaPreferencias,
  respostaPrevia,
} from "../../../modules/avisos/contrato.ts";
import { ids } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

// Segunda-feira, 9h em São Paulo.
const AGORA = "2026-03-02T12:00:00.000Z";
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
  vi.stubEnv("TZ", "America/Sao_Paulo");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Dados = ReturnType<ReturnType<typeof aparelho>["abrir"]>;
type Campos = Record<string, unknown>;

interface Notificacao {
  id: string;
  tipo: string;
  item: string;
  dia?: string;
  disparo: string;
  titulo: string;
  corpo: string;
}

const passarPara = (momento: string) => vi.setSystemTime(new Date(momento));
const mudarFuso = (nome: string) => vi.stubEnv("TZ", nome);

const novos = (campos: Campos) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }])) as never;
const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as never;

async function valer(
  dados: Dados,
  comando: string,
  id: string,
  versao: number | null,
  changes: never,
) {
  expect(await enviar(dados, comando, id, versao, changes)).toMatchObject({ result: "applied" });
}

async function criar(dados: Dados, comando: string, campos: Campos) {
  const id = ids.novo();
  await valer(dados, comando, id, null, novos(campos));
  return id;
}

const marcar = (dados: Dados, item: string, lead: string, hour: string | null = null) =>
  valer(dados, "marcarAviso", item, null, novos({ item_type: "tarefa", lead, hour }));

async function tarefaComAviso(
  dados: Dados,
  title: string,
  due_on: string,
  due_time: string | null,
  lead = "na_hora",
) {
  const id = await criar(dados, "criarTarefa", {
    title,
    description: "",
    due_on,
    ...(due_time && { due_time }),
  });
  await marcar(dados, id, lead);
  return id;
}

const conta = (dados: Dados, name: string, due_on: string, alert_time: string | null = "10:00") =>
  criar(dados, "criarContaAPagar", { name, amount_cents: 12_345, due_on, alert_time });

const evento = (
  dados: Dados,
  title: string,
  date: string,
  time: string,
  { zona = "America/Sao_Paulo", repete = false } = {},
) =>
  criar(dados, "criarEvento", {
    title,
    category: "work",
    location: "",
    description: "",
    quando: {
      schedule: { date, time, time_zone: zona, duration_minutes: 30 },
      recurrence: repete ? { frequency: "daily", until: null } : null,
    },
  });

async function lista(dados: Dados) {
  const resposta = (await dados.consultar("proximasNotificacoes")) as {
    notificacoes: Notificacao[];
  };
  return resposta.notificacoes;
}
const disparos = async (dados: Dados) => (await lista(dados)).map(({ disparo }) => disparo);
const central = async (dados: Dados) =>
  respostaCentral.parse(await dados.consultar("centralDeAvisos"));

/** O disco agora, como uma cópia de segurança o levaria. */
const copiar = (mac: ReturnType<typeof aparelho>) =>
  mac.disco.conteudo().map(([id, valor]) => [id, JSON.parse(valor)] as const);

describe("a lista para o macOS agendar", () => {
  it("traz instante em UTC, título, texto e um identificador que não muda", async () => {
    const mac = aparelho();
    const dados = mac.abrir();
    const tarefa = await tarefaComAviso(
      dados,
      "Entregar relatório",
      "2026-03-02",
      "15:00",
      "1_hora",
    );

    const [um, ...resto] = await lista(dados);
    expect(resto).toEqual([]);
    expect(um).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-/),
      tipo: "tarefa",
      item: tarefa,
      disparo: "2026-03-02T17:00:00.000Z",
      titulo: "Entregar relatório",
      corpo: "Prazo: hoje às 15:00",
    });
    // Outra janela, o mesmo disco.
    expect(await lista(mac.abrir())).toEqual([um]);
  });

  it("junta conta a pagar e compromisso, dos mais próximos para os mais distantes", async () => {
    const dados = aparelho().abrir();
    await conta(dados, "Luz", "2026-03-05");
    await tarefaComAviso(dados, "Revisar contrato", "2026-03-04", null);
    await evento(dados, "Dentista", "2026-03-03", "14:00");

    expect(
      (await lista(dados)).map(({ tipo, titulo, corpo, disparo, dia }) => ({
        tipo,
        titulo,
        corpo,
        disparo,
        dia,
      })),
    ).toEqual([
      {
        tipo: "compromisso",
        titulo: "Dentista",
        corpo: "Começa hoje às 14:00",
        disparo: "2026-03-03T16:50:00.000Z",
        dia: "2026-03-03",
      },
      {
        tipo: "tarefa",
        titulo: "Revisar contrato",
        corpo: "Prazo: hoje",
        disparo: "2026-03-04T12:00:00.000Z",
        dia: undefined,
      },
      {
        tipo: "contaapagar",
        titulo: "Luz",
        corpo: "Vence hoje",
        disparo: "2026-03-05T13:00:00.000Z",
        dia: undefined,
      },
    ]);
  });

  it("não passa de 64, e são os mais próximos", async () => {
    const dados = aparelho().abrir();
    await evento(dados, "Manhã", "2026-03-02", "10:00", { repete: true });
    await evento(dados, "Tarde", "2026-03-02", "15:00", { repete: true });
    await evento(dados, "Noite", "2026-03-02", "20:00", { repete: true });

    const todos = await disparos(dados);
    expect(todos).toHaveLength(64);
    expect(todos).toEqual([...todos].sort());
    expect(todos[0]).toBe("2026-03-02T12:50:00.000Z");
    // Três por dia: o 64º é o da manhã, vinte e um dias depois.
    expect(todos.at(-1)).toBe("2026-03-23T12:50:00.000Z");
  });

  it("alcança compromisso de semanas adiante, e o de mais longe entra quando chega perto", async () => {
    const mac = aparelho();
    const dados = mac.abrir();
    await evento(dados, "Daqui a três semanas", "2026-03-23", "09:00");
    await evento(dados, "Daqui a dois meses", "2026-05-04", "09:00");
    expect(await disparos(dados)).toEqual(["2026-03-23T11:50:00.000Z"]);
    // A central mostra os próximos dois dias, como no serviço.
    expect((await central(dados)).proximos).toEqual([]);

    passarPara("2026-04-20T12:00:00.000Z");
    expect(await disparos(mac.abrir())).toEqual(["2026-05-04T11:50:00.000Z"]);
  });

  it("com os valores ocultos, não traz valor", async () => {
    const dados = aparelho().abrir();
    await conta(dados, "Parcela R$ 450,00", "2026-03-05");

    const [aVista] = await lista(dados);
    expect(aVista?.titulo).toBe("Parcela R$ 450,00");
    // O valor cadastrado nunca entra no texto.
    expect(JSON.stringify(aVista)).not.toContain("123,45");

    await valer(dados, "mudarValoresOcultos", ESTE_MAC, 1, visto("hidden", false, true));
    const [oculto] = await lista(dados);
    expect(oculto).toMatchObject({ titulo: "Conta a pagar", corpo: "Vence hoje" });
    expect(JSON.stringify(oculto)).not.toMatch(/450|123/);
  });
});

describe("a origem muda", () => {
  it("tarefa concluída, reaberta, excluída e restaurada", async () => {
    const dados = aparelho().abrir();
    const tarefa = await tarefaComAviso(dados, "Pagar IPTU", "2026-03-10", "09:00");
    const antes = await lista(dados);
    expect(antes).toHaveLength(1);

    await valer(dados, "concluirTarefa", tarefa, 1, visto("status", "open", "done"));
    expect(await lista(dados)).toEqual([]);
    expect((await central(dados)).proximos).toEqual([]);

    await valer(dados, "reabrirTarefa", tarefa, 2, visto("status", "done", "open"));
    expect(await lista(dados)).toEqual(antes);

    await valer(dados, "excluirTarefa", tarefa, 3, {} as never);
    expect(await lista(dados)).toEqual([]);

    await valer(dados, "restaurarTarefa", tarefa, 4, visto("deleted", true, false));
    expect(await lista(dados)).toEqual(antes);
  });

  it("restaurada depois da hora, o aviso não volta", async () => {
    const dados = aparelho().abrir();
    const tarefa = await tarefaComAviso(dados, "Renovar seguro", "2026-03-03", "09:00");
    await valer(dados, "excluirTarefa", tarefa, 1, {} as never);
    expect(await lista(dados)).toEqual([]);

    passarPara("2026-03-04T12:00:00.000Z");
    await valer(dados, "restaurarTarefa", tarefa, 2, visto("deleted", true, false));
    expect(await lista(dados)).toEqual([]);
    expect((await central(dados)).historico).toEqual([]);
  });

  it("prazo e título novos mudam o aviso; voltando o prazo, volta o mesmo", async () => {
    const dados = aparelho().abrir();
    const tarefa = await tarefaComAviso(dados, "Enviar proposta", "2026-03-10", "09:00");
    const [primeiro] = await lista(dados);

    await valer(dados, "editarTarefa", tarefa, 1, visto("due_on", "2026-03-10", "2026-03-12"));
    const movido = await lista(dados);
    expect(movido.map(({ disparo }) => disparo)).toEqual(["2026-03-12T12:00:00.000Z"]);
    expect(movido[0]?.id).not.toBe(primeiro?.id);

    await valer(dados, "editarTarefa", tarefa, 2, visto("title", "Enviar proposta", "Proposta"));
    expect(await lista(dados)).toEqual([{ ...movido[0], titulo: "Proposta" }]);

    await valer(dados, "editarTarefa", tarefa, 3, visto("due_on", "2026-03-12", "2026-03-10"));
    expect(await lista(dados)).toEqual([{ ...primeiro, titulo: "Proposta" }]);
  });

  it("conta paga, excluída e restaurada", async () => {
    const dados = aparelho().abrir();
    const luz = await conta(dados, "Luz", "2026-03-05");
    const agua = await conta(dados, "Água", "2026-03-06");
    const antes = await lista(dados);
    expect(antes.map(({ item }) => item)).toEqual([luz, agua]);

    await valer(dados, "pagarConta", luz, 1, visto("paid_on", null, "2026-03-02"));
    await valer(dados, "excluirContaAPagar", agua, 1, {} as never);
    expect(await lista(dados)).toEqual([]);

    await valer(dados, "restaurarContaAPagar", agua, 2, visto("deleted", true, false));
    expect(await lista(dados)).toEqual([antes[1]]);
  });

  it("compromisso movido, excluído e restaurado", async () => {
    const dados = aparelho().abrir();
    const consulta = await evento(dados, "Consulta", "2026-03-04", "14:00");
    const antes = await lista(dados);
    expect(antes.map(({ disparo }) => disparo)).toEqual(["2026-03-04T16:50:00.000Z"]);

    await valer(dados, "excluirEvento", consulta, 1, visto("excluido", false, true));
    expect(await lista(dados)).toEqual([]);

    await valer(dados, "restaurarEvento", consulta, 2, visto("deleted_version", 2, null));
    expect(await lista(dados)).toEqual(antes);
  });

  it("tipo desligado tira só os dele, e religado devolve", async () => {
    const dados = aparelho().abrir();
    await tarefaComAviso(dados, "Estudar", "2026-03-10", "09:00");
    await conta(dados, "Luz", "2026-03-05");
    await evento(dados, "Reunião", "2026-03-04", "14:00");
    const antes = await lista(dados);
    expect(antes).toHaveLength(3);

    const preferencia = await criar(dados, "criarPreferenciaDeAviso", {
      item_type: "tarefa",
      enabled: false,
    });
    expect((await lista(dados)).map(({ tipo }) => tipo)).toEqual(["compromisso", "contaapagar"]);
    await valer(dados, "editarPreferenciaDeAviso", preferencia, 1, visto("enabled", false, true));
    expect(await lista(dados)).toEqual(antes);

    const lidas = respostaPreferencias.parse(await dados.consultar("preferenciasDeAvisos"));
    expect(lidas).toMatchObject({ emailDisponivel: false, emailConfirmado: false });
    expect(lidas.tipos.map(({ tipo, ligado }) => [tipo, ligado])).toEqual([
      ["tarefa", true],
      ["contaapagar", true],
      ["compromisso", true],
    ]);
  });

  it("antecedência dos compromissos muda a hora, e não o aviso", async () => {
    const dados = aparelho().abrir();
    await evento(dados, "Reunião", "2026-03-04", "14:00");
    const [antes] = await lista(dados);

    await criar(dados, "criarPreferenciaDeAviso", {
      item_type: "compromisso",
      enabled: true,
      lead: "30_minutos",
    });
    expect(await lista(dados)).toEqual([{ ...antes, disparo: "2026-03-04T16:30:00.000Z" }]);
  });
});

describe("nunca duas vezes o mesmo", () => {
  it("abrir e consultar de novo não grava nada", async () => {
    const mac = aparelho();
    const dados = mac.abrir();
    await tarefaComAviso(dados, "Estudar", "2026-03-10", "09:00");
    await conta(dados, "Luz", "2026-03-05");
    await evento(dados, "Reunião", "2026-03-04", "14:00", { repete: true });
    const antes = await lista(dados);
    const gravacoes = mac.disco.gravacoes.length;

    const outra = mac.abrir();
    expect(await lista(outra)).toEqual(antes);
    expect(await lista(outra)).toEqual(antes);
    expect(mac.disco.gravacoes).toHaveLength(gravacoes);
    expect(new Set(antes.map(({ id }) => id)).size).toBe(antes.length);
  });

  it("app fechado por dias: o que tocou vai para o histórico, uma vez", async () => {
    const mac = aparelho();
    const dados = mac.abrir();
    await tarefaComAviso(dados, "Estudar", "2026-03-03", "09:00");
    await conta(dados, "Luz", "2026-03-05");
    await evento(dados, "Reunião", "2026-03-04", "14:00");
    const marcados = await lista(dados);

    passarPara("2026-03-09T12:00:00.000Z");
    const depois = mac.abrir();
    expect(await lista(depois)).toEqual([]);
    const { historico, naoVistos } = await central(depois);
    expect(historico.map(({ id }) => id)).toEqual(marcados.map(({ id }) => id).reverse());
    // O macOS tocou na hora: não é atraso.
    expect(historico.every(({ atrasado, visto: lido }) => !atrasado && !lido)).toBe(true);
    expect(naoVistos).toBe(3);
  });

  it("o que tocou não volta com o fuso nem com o item editado", async () => {
    const dados = aparelho().abrir();
    const tarefa = await tarefaComAviso(dados, "Estudar", "2026-03-03", "09:00");
    passarPara("2026-03-03T12:01:00.000Z");
    expect(await lista(dados)).toEqual([]);

    // Em Los Angeles ainda são 4h: as 9h de lá não chegaram.
    mudarFuso("America/Los_Angeles");
    expect(await lista(dados)).toEqual([]);
    await valer(dados, "editarTarefa", tarefa, 1, visto("title", "Estudar", "Estudar mais"));
    expect(await lista(dados)).toEqual([]);
    expect((await central(dados)).historico).toHaveLength(1);
  });

  it("adiar usa o mesmo aviso, e só o que já tocou", async () => {
    const dados = aparelho().abrir();
    await tarefaComAviso(dados, "Estudar", "2026-03-02", "10:00");
    const [marcado] = await lista(dados);
    const pedido = visto("snooze", null, "1_hora");
    expect(await enviar(dados, "adiarAviso", marcado?.id ?? "", 1, pedido)).toMatchObject({
      result: "rejected",
      code: "ainda_nao_tocou",
    });

    passarPara("2026-03-02T13:05:00.000Z");
    const [linha] = (await central(dados)).historico;
    await valer(
      dados,
      "marcarAvisoVisto",
      linha?.id ?? "",
      linha?.version ?? 0,
      visto("seen", false, true),
    );
    const [vista] = (await central(dados)).historico;
    await valer(dados, "adiarAviso", vista?.id ?? "", vista?.version ?? 0, pedido);
    expect(await lista(dados)).toEqual([
      { ...marcado, disparo: "2026-03-02T14:05:00.000Z", corpo: "Prazo: hoje às 10:00" },
    ]);
  });

  it("cópia antiga restaurada não repete o que já tocou", async () => {
    const mac = aparelho();
    const dados = mac.abrir();
    await tarefaComAviso(dados, "Estudar", "2026-03-03", "09:00");
    const [marcado] = await lista(dados);
    const copia = copiar(mac);

    passarPara("2026-03-04T12:00:00.000Z");
    expect(await lista(dados)).toEqual([]);

    const restaurado = aparelho(copia).abrir();
    expect(await lista(restaurado)).toEqual([]);
    expect((await central(restaurado)).historico.map(({ id }) => id)).toEqual([marcado?.id]);
  });

  it("cópia de antes dos avisos abre igual; cópia com eles os leva", async () => {
    const mac = aparelho();
    const dados = mac.abrir();
    const tarefa = await criar(dados, "criarTarefa", {
      title: "Estudar",
      description: "",
      due_on: "2026-03-10",
    });
    expect(await lista(dados)).toEqual([]);
    const semAvisos = copiar(mac);
    await marcar(dados, tarefa, "na_hora");
    const marcados = await lista(dados);
    const comAvisos = copiar(mac);

    expect(await lista(aparelho(semAvisos).abrir())).toEqual([]);
    expect(await lista(aparelho(comAvisos).abrir())).toEqual(marcados);
  });
});

describe("fuso e horário de verão", () => {
  it("trocar o fuso muda o instante da tarefa e não o do compromisso", async () => {
    const dados = aparelho().abrir();
    await tarefaComAviso(dados, "Estudar", "2026-03-10", "15:00");
    await evento(dados, "Reunião", "2026-03-04", "15:00");
    const antes = await lista(dados);
    expect(antes.map(({ disparo }) => disparo)).toEqual([
      "2026-03-04T17:50:00.000Z",
      "2026-03-10T18:00:00.000Z",
    ]);

    const previa = respostaPrevia.parse(
      await dados.consultar("previaDosAvisos", { fuso: "Europe/Lisbon" }),
    );
    expect(previa.avisos).toEqual([
      {
        titulo: "Estudar",
        antes: "2026-03-10T18:00:00.000Z",
        depois: "2026-03-10T15:00:00.000Z",
      },
    ]);

    mudarFuso("Europe/Lisbon");
    const depois = await lista(dados);
    expect(depois.map(({ disparo }) => disparo)).toEqual([
      "2026-03-04T17:50:00.000Z",
      "2026-03-10T15:00:00.000Z",
    ]);
    expect(depois.map(({ id }) => id)).toEqual(antes.map(({ id }) => id));
  });

  it("atravessa o horário de verão pela hora do relógio", async () => {
    mudarFuso("America/New_York");
    const dados = aparelho().abrir();
    await tarefaComAviso(dados, "Sábado", "2026-03-07", "09:00");
    await tarefaComAviso(dados, "Segunda", "2026-03-09", "09:00");
    // 2h30 de 8 de março não existe em Nova York.
    await tarefaComAviso(dados, "Salto", "2026-03-08", "02:30");
    await tarefaComAviso(dados, "Véspera", "2026-03-08", "09:00", "1_dia");

    const porTitulo = Object.fromEntries(
      (await lista(dados)).map(({ titulo, disparo }) => [titulo, disparo]),
    );
    expect(porTitulo).toEqual({
      Sábado: "2026-03-07T14:00:00.000Z",
      Véspera: "2026-03-07T14:00:00.000Z",
      Salto: "2026-03-08T07:30:00.000Z",
      Segunda: "2026-03-09T13:00:00.000Z",
    });
  });

  it("compromisso que repete mantém a hora local na mudança", async () => {
    mudarFuso("America/New_York");
    const dados = aparelho().abrir();
    await evento(dados, "Caminhada", "2026-03-07", "09:00", {
      zona: "America/New_York",
      repete: true,
    });
    expect((await disparos(dados)).slice(0, 3)).toEqual([
      "2026-03-07T13:50:00.000Z",
      "2026-03-08T12:50:00.000Z",
      "2026-03-09T12:50:00.000Z",
    ]);
  });
});

describe("a central no app", () => {
  it("responde ao item e recusa o que não dá para avisar", async () => {
    const dados = aparelho().abrir();
    const tarefa = await tarefaComAviso(dados, "Estudar", "2026-03-10", "09:00");
    expect(
      respostaDoItem.parse(await dados.consultar("avisoDoItem", { tipo: "tarefa", id: tarefa })),
    ).toMatchObject({
      escolha: { version: 1, antecedencia: "na_hora" },
      item: { temPrazo: true, temHora: true, ativo: true },
      proximo: "2026-03-10T12:00:00.000Z",
      ligado: true,
      fuso: "America/Sao_Paulo",
    });

    const semPrazo = await criar(dados, "criarTarefa", {
      title: "Um dia",
      description: "",
      due_on: null,
    });
    const passada = await criar(dados, "criarTarefa", {
      title: "Ontem",
      description: "",
      due_on: "2026-03-01",
    });
    const pedido = novos({ item_type: "tarefa", lead: "na_hora", hour: null });
    expect(await enviar(dados, "marcarAviso", semPrazo, null, pedido)).toMatchObject({
      code: "sem_prazo",
    });
    expect(await enviar(dados, "marcarAviso", passada, null, pedido)).toMatchObject({
      code: "horario_passado",
    });

    await valer(dados, "mudarAviso", tarefa, 1, visto("lead", "na_hora", null));
    expect(await lista(dados)).toEqual([]);
  });
});
