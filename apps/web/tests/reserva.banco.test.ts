import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;

const horario = {
  date: "2026-03-16",
  time: "14:00",
  time_zone: "America/Sao_Paulo",
  duration_minutes: 30,
};
const dadosDaTarefa = {
  title: { next: "Enviar a proposta" },
  description: { next: "" },
  due_on: { next: "2026-03-20" },
  due_time: { next: "18:00" },
};

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

async function criarTarefa(
  pessoa: Pessoa,
  id = ambiente.novoId(),
  titulo = dadosDaTarefa.title.next,
) {
  const resposta = await pessoa.comando("criarTarefa", {
    entity_id: id,
    changes: { ...dadosDaTarefa, title: { next: titulo } },
  });
  expect(resposta.corpo).toMatchObject({ receipt: { result: "applied", version: 1 } });
  return id;
}

const reservar = (pessoa: Pessoa, tarefa: string, id = ambiente.novoId()) =>
  pessoa.comando("criarReserva", {
    entity_id: id,
    changes: { task_id: { next: tarefa }, quando: { next: horario } },
  });

async function criarReserva(tarefa: string) {
  const id = ambiente.novoId();
  expect((await reservar(a, tarefa, id)).corpo).toMatchObject({
    receipt: { result: "applied", version: 1 },
  });
  return id;
}

const mover = (pessoa: Pessoa, id: string) =>
  pessoa.comando("moverReserva", {
    entity_id: id,
    observed_version: 1,
    changes: { quando: { seen: horario, next: { ...horario, time: "15:30" } } },
  });

const semana = () => a.consulta("semanaDaAgenda", { date: horario.date });
const painel = () => a.consulta("agendaDoPainel");

it("guarda a ligação e lê o título atualizado da tarefa na semana e no Painel", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  const [linha] = await ambiente.comoAdmin(
    "SELECT definition FROM agenda_events WHERE owner_id = $1 AND id = $2",
    [a.titular, reserva],
  );
  expect(linha?.definition).toEqual({ task_id: tarefa, schedule: horario });
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    {
      event_id: reserva,
      task_id: tarefa,
      title: "Enviar a proposta",
      starts_at: "2026-03-16T17:00:00.000Z",
    },
  ]);

  const edicao = await a.comando("editarTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { title: { seen: "Enviar a proposta", next: "Preparar a proposta" } },
  });
  expect(edicao.corpo.receipt.result).toBe("applied");
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { event_id: reserva, title: "Preparar a proposta" },
  ]);
  expect((await painel()).corpo.data).toMatchObject({
    starts_on: "2026-03-16",
    ends_before: "2026-03-23",
    today: "2026-03-16",
    occurrences: [{ event_id: reserva, title: "Preparar a proposta", task_id: tarefa }],
  });
});

it("mover a reserva conserva o prazo, a hora do prazo e a versão da tarefa", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  const antes = await a.consulta("detalheDaTarefa", { id: tarefa });
  const mudanca = await mover(a, reserva);
  expect(mudanca.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect((await a.consulta("detalheDaTarefa", { id: tarefa })).corpo.data).toEqual(
    antes.corpo.data,
  );
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    {
      event_id: reserva,
      starts_at: "2026-03-16T18:30:00.000Z",
      ends_at: "2026-03-16T19:00:00.000Z",
    },
  ]);
});

it("concluir mantém a reserva, excluir a tarefa esconde e restaurar devolve a mesma reserva", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  const concluida = await a.comando("concluirTarefa", {
    entity_id: tarefa,
    observed_version: 1,
    changes: { status: { seen: "open", next: "done" } },
  });
  expect(concluida.corpo.receipt.result).toBe("applied");
  expect((await semana()).corpo.data.occurrences).toMatchObject([{ event_id: reserva }]);

  const excluida = await a.comando("excluirTarefa", { entity_id: tarefa, observed_version: 2 });
  expect(excluida.corpo.receipt.result).toBe("applied");
  expect((await semana()).corpo.data.occurrences).toEqual([]);
  expect((await painel()).corpo.data.occurrences).toEqual([]);
  expect((await a.consulta("detalheDaReserva", { id: reserva })).status).toBe(404);
  expect((await mover(a, reserva)).corpo.receipt.result).toBe("rejected");

  const restaurada = await a.comando("restaurarTarefa", {
    entity_id: tarefa,
    observed_version: 3,
    changes: { deleted: { seen: true, next: false } },
  });
  expect(restaurada.corpo.receipt.result).toBe("applied");
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { event_id: reserva, task_id: tarefa },
  ]);
  expect((await painel()).corpo.data.occurrences).toMatchObject([
    { event_id: reserva, task_id: tarefa },
  ]);
  expect((await a.consulta("detalheDaReserva", { id: reserva })).corpo.data.version).toBe(1);
});

it("B não reserva sobre tarefa de A, não vê nem move a reserva e pode usar seu próprio identificador", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  const b = await ambiente.pessoa();
  const alheia = await reservar(b, tarefa);
  const inexistente = await reservar(b, ambiente.novoId());
  expect(alheia.corpo.receipt).toMatchObject({
    result: "rejected",
    code: inexistente.corpo.receipt.code,
    message: inexistente.corpo.receipt.message,
  });
  expect(inexistente.corpo.receipt.result).toBe("rejected");
  expect(
    (await b.consulta("semanaDaAgenda", { date: horario.date })).corpo.data.occurrences,
  ).toEqual([]);
  expect((await b.consulta("detalheDaReserva", { id: reserva })).status).toBe(404);
  expect((await mover(b, reserva)).corpo.receipt).toMatchObject({
    result: "rejected",
    code: "nao_encontrado",
  });
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { event_id: reserva, starts_at: "2026-03-16T17:00:00.000Z" },
  ]);
  await criarTarefa(b, tarefa, "Proposta da outra conta");
  expect((await reservar(b, tarefa, reserva)).corpo.receipt.result).toBe("applied");
  expect((await b.consulta("detalheDaReserva", { id: reserva })).corpo.data.title).toBe(
    "Proposta da outra conta",
  );
  expect((await a.consulta("detalheDaReserva", { id: reserva })).corpo.data.title).toBe(
    "Enviar a proposta",
  );
});

it("separa reservas de eventos e devolve a reserva quando se desfaz a própria exclusão", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  expect((await a.consulta("detalheDoEvento", { id: reserva })).status).toBe(404);
  const eventoAtrasado = await a.comando("criarEvento", {
    entity_id: reserva,
    changes: {
      title: { next: "Evento sintético" },
      category: { next: "work" },
      quando: { next: { schedule: horario, recurrence: null } },
    },
  });
  expect(eventoAtrasado.corpo.receipt.result).toBe("rejected");
  const excluida = await a.comando("excluirReserva", {
    entity_id: reserva,
    observed_version: 1,
    changes: { delete_version: { seen: 1, next: null } },
  });
  expect(excluida.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  expect((await semana()).corpo.data.occurrences).toEqual([]);
  expect((await a.consulta("detalheDaTarefa", { id: tarefa })).corpo.data.version).toBe(1);
  const restaurada = await a.comando("restaurarReserva", {
    entity_id: reserva,
    observed_version: 2,
    changes: { deleted_version: { seen: 2, next: null } },
  });
  expect(restaurada.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  expect((await semana()).corpo.data.occurrences).toMatchObject([
    { event_id: reserva, task_id: tarefa },
  ]);
});

it("o Painel mostra os três próximos horários da semana e deixa fora o que já terminou", async () => {
  const tarefa = await criarTarefa(a);
  const horarios = ["17:00", "15:00", "10:30", "12:00", "14:00"];
  for (const time of horarios) {
    const resposta = await a.comando("criarReserva", {
      changes: { task_id: { next: tarefa }, quando: { next: { ...horario, time } } },
    });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }

  expect((await semana()).corpo.data.occurrences).toHaveLength(5);
  expect(
    (await painel()).corpo.data.occurrences.map(
      (ocorrencia: { schedule: { time: string } }) => ocorrencia.schedule.time,
    ),
  ).toEqual(["12:00", "14:00", "15:00"]);
});

it("cliente com apenas agenda.ler vê o horário ocupado, sem título nem identificadores", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  const soAgenda = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        doAplicativo: false,
        cliente: "agenda-sintetica",
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  const consultar = async (nome: string) => {
    const resposta = await soAgenda.tratar(new Request(`${ORIGEM}/api/v1/consultas/${nome}`));
    expect(resposta.status).toBe(200);
    const { data } = await resposta.json();
    expect(JSON.stringify(data)).not.toContain(tarefa);
    expect(JSON.stringify(data)).not.toContain(reserva);
    expect(JSON.stringify(data)).not.toContain("Enviar a proposta");
    return data;
  };
  const ocupado = {
    busy: true,
    starts_at: "2026-03-16T17:00:00.000Z",
    ends_at: "2026-03-16T17:30:00.000Z",
  };
  expect((await consultar("semanaDaAgenda")).occurrences).toEqual([ocupado]);
  expect((await consultar("agendaDoPainel")).occurrences).toEqual([ocupado]);
  expect(await consultar(`detalheDaReserva?id=${reserva}`)).toEqual(ocupado);
});

it("agenda.escrever só cria uma reserva com leitura de Tarefas e pode mover ou excluir uma própria", async () => {
  const tarefa = await criarTarefa(a);
  const id = await criarReserva(tarefa);
  const cliente = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        doAplicativo: false,
        cliente: "agenda-sintetica",
        capacidades: new Set(["agenda.escrever"]),
      }),
    },
  });
  async function enviar(pedido: ReturnType<Pessoa["envelope"]>) {
    const resposta = await cliente.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(pedido),
      }),
    );
    const texto = await resposta.text();
    expect(texto).not.toContain(tarefa);
    expect(texto).not.toContain(dadosDaTarefa.title.next);
    return JSON.parse(texto).receipt;
  }
  for (const task_id of [tarefa, ambiente.novoId()]) {
    expect(
      await enviar(
        a.envelope("criarReserva", {
          changes: { task_id: { next: task_id }, quando: { next: horario } },
        }),
      ),
    ).toMatchObject({ result: "rejected", code: "sem_permissao" });
  }
  expect(
    await enviar(
      a.envelope("moverReserva", {
        entity_id: id,
        observed_version: 1,
        changes: { quando: { seen: horario, next: { ...horario, time: "15:30" } } },
      }),
    ),
  ).toMatchObject({ result: "applied", version: 2 });
  expect(
    await enviar(
      a.envelope("excluirReserva", {
        entity_id: id,
        observed_version: 2,
        changes: { delete_version: { seen: 2, next: null } },
      }),
    ),
  ).toMatchObject({ result: "applied", version: 3 });
  expect((await semana()).corpo.data.occurrences).toEqual([]);
});

it("repete o mesmo pedido de reserva sem criar outro horário", async () => {
  const tarefa = await criarTarefa(a);
  const id = ambiente.novoId();
  const pedido = a.envelope("criarReserva", {
    entity_id: id,
    changes: { task_id: { next: tarefa }, quando: { next: horario } },
  });
  const primeira = await a.enviar(pedido);
  expect(primeira.corpo.receipt).toMatchObject({
    operation_id: pedido.operation_id,
    entity_id: id,
    result: "applied",
  });
  const repeticoes = await Promise.all([a.enviar(pedido), a.enviar(pedido)]);
  for (const resposta of repeticoes) expect(resposta.corpo.receipt).toEqual(primeira.corpo.receipt);
  expect((await semana()).corpo.data.occurrences).toHaveLength(1);
  expect((await semana()).corpo.data.occurrences[0]).toMatchObject({
    event_id: id,
    task_id: tarefa,
  });
});

it("localiza pela tarefa a reserva gravada, para uma janela que perdeu seu pedido", async () => {
  const tarefa = await criarTarefa(a);
  const reserva = await criarReserva(tarefa);
  const b = await ambiente.pessoa();
  const propria = await a.consulta("reservasDaTarefa", { id: tarefa });
  expect(propria.status).toBe(200);
  expect(propria.corpo.data.occurrences).toEqual([
    {
      event_id: reserva,
      starts_at: "2026-03-16T17:00:00.000Z",
      ends_at: "2026-03-16T17:30:00.000Z",
    },
  ]);
  expect((await b.consulta("reservasDaTarefa", { id: tarefa })).status).toBe(404);

  const soAgenda = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "agente",
        doAplicativo: false,
        cliente: "agenda-sintetica",
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  for (const id of [tarefa, ambiente.novoId()]) {
    const resposta = await soAgenda.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/reservasDaTarefa?id=${id}`),
    );
    expect(resposta.status).toBe(404);
    expect(await resposta.text()).not.toContain(id);
  }
});

it("a reserva reage com conflito ao mover o horário visto antes de uma mudança concorrente", async () => {
  const id = await criarReserva(await criarTarefa(a));
  const atual = { ...horario, date: "2026-03-18", time: "15:00" };
  expect(
    (
      await a.comando("moverReserva", {
        entity_id: id,
        observed_version: 1,
        changes: { quando: { seen: horario, next: atual } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");

  const recibo = (
    await a.comando("moverReserva", {
      entity_id: id,
      observed_version: 2,
      changes: {
        quando: { seen: horario, next: atual },
        ocorrencia_vista: { seen: null, next: { original_date: horario.date, schedule: horario } },
      },
    })
  ).corpo.receipt;
  expect(recibo).toMatchObject({ result: "conflict", version: 2, change_number: null });
  expect((await a.consulta("detalheDaReserva", { id })).corpo.data).toMatchObject({
    version: 2,
    schedule: atual,
  });
});
