/** A Agenda gravada no aparelho pelo executor comum, sem serviço e sem Google. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { diaCivil, fuso, instante, somarDias } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { montarAreaDeTarefas } from "../../tarefas/local.ts";
import {
  respostaAgendaDoPainel,
  respostaAgendaDoSeuDia,
  respostaDetalheDaReserva,
  respostaDetalheDoEvento,
  respostaDosExcluidos,
  respostaMesDaAgenda,
  respostaReservasDaTarefa,
  respostaSemanaDaAgenda,
} from "../contrato.ts";
import { montarAreaDeAgenda } from "../local.ts";

const DIA = 24 * 60 * 60 * 1000;
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";
const SP = "America/Sao_Paulo";
const NY = "America/New_York";

function aparelho(disco = armazemDoMac()) {
  // Segunda-feira, 11h em São Paulo.
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  let zona = SP;
  /** Cada chamada é o app aberto de novo, sobre o mesmo banco. */
  const abrir = () =>
    abrirDadosLocais({
      conta: ESTE_MAC,
      armazem: disco.porta,
      areas: [montarAreaDeTarefas({ excluidasVencem: false }), montarAreaDeAgenda()],
      relogio,
      fuso: () => fuso(zona),
    });
  /** O fuso do Mac muda sem o app saber de antemão. */
  const viajar = (destino: string) => {
    zona = destino;
  };
  const operacao = (
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) => criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio });
  const enviar = (porta: PortaDeDados, ...pedido: Parameters<typeof operacao>) =>
    porta.enviar(operacao(...pedido));
  async function criado(porta: PortaDeDados, command: string, campos: Record<string, unknown>) {
    const id = ids.novo();
    const recibo = await enviar(porta, command, id, null, novos(campos));
    expect(recibo).toMatchObject({ result: "applied", version: 1 });
    // Cada registro nasce numa hora própria, para a ordem não depender do identificador.
    relogio.avancar(1000);
    return id;
  }
  const evento = (porta: PortaDeDados, title: string, quando: unknown, extra: object = {}) =>
    criado(porta, "criarEvento", { title, category: "work", quando, ...extra });
  const tarefa = (porta: PortaDeDados, title: string, due_on: string | null = null) =>
    criado(porta, "criarTarefa", { title, description: "", due_on });
  const reserva = (porta: PortaDeDados, task_id: string, quando: unknown) =>
    criado(porta, "criarReserva", { task_id, quando });
  const excluir = async (porta: PortaDeDados, command: string, id: string, versao: number) => {
    relogio.avancar(1000);
    return enviar(porta, command, id, versao, troca("delete_version", versao, null));
  };
  const restaurar = (porta: PortaDeDados, command: string, id: string, versao: number) =>
    enviar(porta, command, id, versao, troca("deleted_version", versao, null));
  const esvaziar = (porta: PortaDeDados) =>
    enviar(porta, "esvaziarEventosExcluidos", ESTE_MAC, null);
  return {
    relogio,
    ids,
    disco,
    abrir,
    viajar,
    operacao,
    enviar,
    criado,
    evento,
    tarefa,
    reserva,
    excluir,
    restaurar,
    esvaziar,
  };
}

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const troca = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];

const as = (date: string, time = "15:00", time_zone = SP, duration_minutes = 60) => ({
  date,
  time_zone,
  time,
  duration_minutes,
});
const oDiaTodo = (date: string, time_zone = SP) => ({
  date,
  time_zone,
  time: null,
  duration_minutes: null,
});
const umaVez = (schedule: object) => ({ schedule, recurrence: null });
const todoDia = (schedule: object, until: string | null = null) => ({
  schedule,
  recurrence: { frequency: "daily", until },
});
const toda = (schedule: object, weekdays: number[], until: string | null = null) => ({
  schedule,
  recurrence: { frequency: "weekly", weekdays, until },
});

const semana = async (porta: PortaDeDados, date?: string) =>
  respostaSemanaDaAgenda.parse(await porta.consultar("semanaDaAgenda", date ? { date } : {}));
const mes = async (porta: PortaDeDados, date?: string) =>
  respostaMesDaAgenda.parse(await porta.consultar("mesDaAgenda", date ? { date } : {}));
const painel = async (porta: PortaDeDados) =>
  respostaAgendaDoPainel.parse(await porta.consultar("agendaDoPainel", {}));
const seuDia = async (porta: PortaDeDados) =>
  respostaAgendaDoSeuDia.parse(await porta.consultar("agendaDoSeuDia", {}));
const detalhe = async (porta: PortaDeDados, id: string) =>
  respostaDetalheDoEvento.parse(await porta.consultar("detalheDoEvento", { id }));
const daReserva = async (porta: PortaDeDados, id: string) =>
  respostaDetalheDaReserva.parse(await porta.consultar("detalheDaReserva", { id }));
const dasReservas = async (porta: PortaDeDados, id: string) =>
  respostaReservasDaTarefa.parse(await porta.consultar("reservasDaTarefa", { id }));
const excluidos = async (porta: PortaDeDados) =>
  respostaDosExcluidos.parse(await porta.consultar("eventosExcluidos", {})).eventos;

type Lidas = { occurrences: readonly object[] };
const titulos = ({ occurrences }: Lidas) =>
  occurrences.map((uma) => ("title" in uma ? uma.title : "ocupado"));
const quandoCai = ({ occurrences }: Lidas) =>
  occurrences.map((uma) => (uma as { starts_at: string }).starts_at.slice(0, 16));

function codigo(erro: unknown) {
  return (erro as { codigo?: string }).codigo;
}

describe("Agenda no aparelho", () => {
  it("cria e mostra na semana, no mês, no Painel, no Seu dia e no detalhe, e reabre", async () => {
    const { abrir, evento } = aparelho();
    const porta = abrir();
    const id = await evento(porta, "Revisão do orçamento", umaVez(as("2026-03-16")), {
      location: "Sala 2",
      description: "Levar o caderno",
    });

    const daSemana = await semana(porta);
    expect(daSemana).toMatchObject({
      starts_on: "2026-03-16",
      ends_before: "2026-03-23",
      today: "2026-03-16",
      time_zone: SP,
      limited: false,
      unsupported_time_zone: false,
      occurrences: [
        {
          event_id: id,
          original_date: "2026-03-16",
          title: "Revisão do orçamento",
          category: "work",
          location: "Sala 2",
          has_description: true,
          starts_at: "2026-03-16T18:00:00.000Z",
          ends_at: "2026-03-16T19:00:00.000Z",
        },
      ],
    });
    const doMes = await mes(porta, "2026-03-05");
    expect(doMes.mes).toMatchObject({ starts_on: "2026-02-23", ends_before: "2026-04-06" });
    expect(titulos(doMes.mes ?? { occurrences: [] })).toEqual(["Revisão do orçamento"]);
    expect(titulos(doMes.hoje)).toEqual(["Revisão do orçamento"]);
    expect(titulos(await painel(porta))).toEqual(["Revisão do orçamento"]);
    expect(titulos(await seuDia(porta))).toEqual(["Revisão do orçamento"]);
    expect(await detalhe(porta, id)).toEqual({
      version: 1,
      exceptions_version: 0,
      definition: {
        title: "Revisão do orçamento",
        category: "work",
        location: "Sala 2",
        description: "Levar o caderno",
        schedule: as("2026-03-16"),
        recurrence: null,
        exceptions: [],
      },
    });

    // Sem Google: a tela recebe vazio, e nada oferece conta ou convite.
    const crua = (await porta.consultar("semanaDaAgenda", {})) as object;
    expect(crua).toMatchObject({ google_write_available: false });
    expect(crua).not.toHaveProperty("google");
    expect(crua).not.toHaveProperty("google_series_pending");
    expect(await porta.consultar("agendaDoPainel", {})).not.toHaveProperty("google");

    expect(await semana(abrir())).toEqual(daSemana);
  });

  it("guarda e mostra o que está a anos de hoje", async () => {
    const { abrir, evento } = aparelho();
    const porta = abrir();
    await evento(porta, "Mudança antiga", umaVez(as("2024-01-10")));
    await evento(porta, "Casamento", umaVez(oDiaTodo("2029-07-20")));

    expect(titulos(await semana(porta, "2024-01-10"))).toEqual(["Mudança antiga"]);
    expect(titulos(await semana(porta, "2029-07-20"))).toEqual(["Casamento"]);
    const julho = await mes(porta, "2029-07-01");
    expect(titulos(julho.mes ?? { occurrences: [] })).toEqual(["Casamento"]);
  });

  it("repete o pedido com o mesmo recibo, junta o que não colide e acusa versão antiga", async () => {
    const { abrir, enviar, operacao, ids, excluir } = aparelho();
    const porta = abrir();
    const id = ids.novo();
    const pedido = operacao(
      "criarEvento",
      id,
      null,
      novos({ title: "Consulta", category: "personal", quando: umaVez(as("2026-03-17")) }),
    );
    const recibo = await porta.enviar(pedido);
    expect(await porta.enviar(pedido)).toEqual(recibo);
    expect((await semana(porta)).occurrences).toHaveLength(1);

    await enviar(porta, "editarEvento", id, 1, troca("title", "Consulta", "Retorno"));
    expect(
      await enviar(porta, "editarEvento", id, 1, troca("title", "Consulta", "Exame")),
    ).toMatchObject({ result: "conflict", conflicts: [{ field: "title", current: "Retorno" }] });
    expect(
      await enviar(porta, "editarEvento", id, 1, troca("location", "", "Clínica")),
    ).toMatchObject({ result: "applied", version: 3 });
    expect(await excluir(porta, "excluirEvento", id, 1)).toMatchObject({ result: "conflict" });

    expect(await detalhe(porta, id)).toMatchObject({
      version: 3,
      definition: { title: "Retorno", location: "Clínica" },
    });
  });

  it("recusa o que o serviço recusa", async () => {
    const { abrir, enviar, ids, evento, tarefa, reserva } = aparelho();
    const porta = abrir();
    const criar = (command: string, id: string, campos: Record<string, unknown>) =>
      enviar(porta, command, id, null, novos(campos));
    const comum = { title: "Aula", category: "study" };

    expect(
      await criar("criarEvento", ids.novo(), {
        ...comum,
        quando: toda(as("2026-03-16"), [3], "2026-03-17"),
      }),
    ).toMatchObject({
      result: "rejected",
      code: "invalido",
      message: "A repetição precisa ter uma ocorrência até a data de término.",
    });

    const doEvento = await evento(porta, "Aula", umaVez(as("2026-03-16", "08:00")));
    const estudo = await tarefa(porta, "Estudar");
    const daTarefa = await reserva(porta, estudo, as("2026-03-16", "20:00"));
    const ocupado = {
      result: "rejected",
      code: "invalido",
      message: "Já existe um compromisso com esse identificador.",
    };
    expect(
      await criar("criarEvento", daTarefa, { ...comum, quando: umaVez(as("2026-03-18")) }),
    ).toMatchObject(ocupado);
    expect(
      await criar("criarReserva", doEvento, { task_id: estudo, quando: as("2026-03-18") }),
    ).toMatchObject(ocupado);
    expect(
      await criar("criarReserva", ids.novo(), { task_id: ids.novo(), quando: as("2026-03-18") }),
    ).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    expect(
      await enviar(porta, "editarEvento", ids.novo(), 1, troca("title", "Aula", "Outra")),
    ).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    expect(await detalhe(porta, ids.novo()).catch(codigo)).toBe("nao_encontrado");

    expect(titulos(await semana(porta))).toEqual(["Aula", "Estudar"]);
  });

  it("repete, muda uma ocorrência, cancela, desfaz e muda todas", async () => {
    const { abrir, enviar, evento } = aparelho();
    const porta = abrir();
    const serie = toda(as("2026-03-16"), [1, 3]);
    const id = await evento(porta, "Inglês", serie, { category: "study" });
    const ocorrencia = (versao: number, chave: string, seen: unknown, next: unknown) =>
      enviar(porta, "editarOcorrencia", id, versao, {
        ...troca("quando", serie, serie),
        ...troca(chave, seen, next),
      });

    expect(quandoCai(await semana(porta))).toEqual(["2026-03-16T18:00", "2026-03-18T18:00"]);
    const reposicao = {
      replacement: {
        title: "Inglês (reposição)",
        category: "study",
        schedule: as("2026-03-19", "16:00"),
      },
    };
    expect(await ocorrencia(1, "exception_2026_03_18", null, reposicao)).toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(titulos(await semana(porta))).toEqual(["Inglês", "Inglês (reposição)"]);
    expect((await semana(porta)).occurrences[1]).toMatchObject({
      original_date: "2026-03-18",
      starts_at: "2026-03-19T19:00:00.000Z",
    });

    await ocorrencia(2, "exception_2026_03_16", null, { replacement: null });
    expect(titulos(await semana(porta))).toEqual(["Inglês (reposição)"]);
    await ocorrencia(3, "exception_2026_03_16", { replacement: null }, null);
    expect(await detalhe(porta, id)).toMatchObject({
      version: 4,
      exceptions_version: 4,
      definition: { exceptions: [{ original_date: "2026-03-18" }] },
    });
    expect((await semana(porta)).occurrences).toHaveLength(2);

    const maisTarde = toda(as("2026-03-16", "17:00"), [1, 3]);
    const todas = (exceptions_version: number) =>
      enviar(porta, "editarEvento", id, 4, {
        ...troca("quando", serie, maisTarde),
        ...troca("exceptions_version", exceptions_version, null),
      });
    expect(await todas(2)).toMatchObject({ result: "conflict" });
    expect(await todas(4)).toMatchObject({ result: "applied", version: 5 });
    expect(await detalhe(porta, id)).toMatchObject({
      exceptions_version: 5,
      definition: { exceptions: [] },
    });
    expect(quandoCai(await semana(porta))).toEqual(["2026-03-16T20:00", "2026-03-18T20:00"]);
    expect(quandoCai(await semana(porta, "2026-03-23"))).toEqual([
      "2026-03-23T20:00",
      "2026-03-25T20:00",
    ]);
  });

  it("não cria exceção fora da série nem sobre uma ocorrência que mudou", async () => {
    const { abrir, enviar, evento } = aparelho();
    const porta = abrir();
    const serie = toda(as("2026-03-16"), [1, 3]);
    const id = await evento(porta, "Treino", serie);
    const cancelar = (chave: string, vista?: object) =>
      enviar(porta, "editarOcorrencia", id, 1, {
        ...troca("quando", serie, serie),
        ...troca(chave, null, { replacement: null }),
        ...(vista && troca("ocorrencia_vista", null, vista)),
      });

    expect(await cancelar("exception_2026_03_17")).toMatchObject({
      result: "rejected",
      code: "invalido",
      message: "Confira a ocorrência e tente de novo.",
    });
    expect(
      await cancelar("exception_2026_03_18", {
        original_date: "2026-03-18",
        schedule: as("2026-03-18", "09:00"),
      }),
    ).toMatchObject({ result: "conflict", conflicts: [{ field: "quando" }] });
    expect(await detalhe(porta, id)).toMatchObject({ version: 1 });
  });

  it("guarda até 100 exceções numa série", { timeout: 30_000 }, async () => {
    const { abrir, enviar, evento } = aparelho();
    const porta = abrir();
    const serie = todoDia(as("2026-03-16"));
    const id = await evento(porta, "Remédio", serie);
    const cancelar = (indice: number) => {
      const dia = somarDias(diaCivil("2026-03-16"), indice).replaceAll("-", "_");
      return enviar(porta, "editarOcorrencia", id, indice + 1, {
        ...troca("quando", serie, serie),
        ...troca(`exception_${dia}`, null, { replacement: null }),
      });
    };
    for (let indice = 0; indice < 100; indice++) {
      expect(await cancelar(indice)).toMatchObject({ result: "applied" });
    }
    expect(await cancelar(100)).toMatchObject({
      result: "rejected",
      code: "invalido",
      message: "A série já tem 100 exceções. Desfaça uma exceção existente para alterar outro dia.",
    });
  });

  it("restaura sem prazo, e esvaziar apaga só o que está em Excluídas", async () => {
    const { abrir, relogio, evento, tarefa, reserva, excluir, restaurar, esvaziar } = aparelho();
    const porta = abrir();
    const jantar = await evento(porta, "Jantar", umaVez(as("2026-03-17")));
    await evento(porta, "Fica", umaVez(as("2026-03-18")));
    const relatorio = await tarefa(porta, "Fechar o relatório");
    const bloco = await reserva(porta, relatorio, as("2026-03-19"));
    await excluir(porta, "excluirEvento", jantar, 1);
    await excluir(porta, "excluirReserva", bloco, 1);

    relogio.avancar(400 * DIA);
    expect(await excluidos(porta)).toEqual([
      { id: bloco, nome: "Fechar o relatório", tipo: "reserva", version: 2 },
      { id: jantar, nome: "Jantar", tipo: "evento", version: 2 },
    ]);
    expect(await detalhe(porta, jantar).catch(codigo)).toBe("nao_encontrado");
    expect(titulos(await semana(porta, "2026-03-16"))).toEqual(["Fica"]);
    expect(await restaurar(porta, "restaurarEvento", jantar, 2)).toMatchObject({
      result: "applied",
      version: 3,
    });
    expect(titulos(await semana(porta, "2026-03-16"))).toEqual(["Jantar", "Fica"]);
    await excluir(porta, "excluirEvento", jantar, 3);

    expect(await esvaziar(porta)).toMatchObject({ result: "applied" });
    expect(await excluidos(porta)).toEqual([]);
    expect(titulos(await semana(porta, "2026-03-16"))).toEqual(["Fica"]);
    expect(await restaurar(porta, "restaurarEvento", jantar, 4)).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect(await porta.consultar("detalheDaTarefa", { id: relatorio })).toMatchObject({
      title: "Fechar o relatório",
    });
  });

  it("esvaziar não leva a reserva de tarefa na lixeira, só a de tarefa apagada de vez", async () => {
    const { abrir, disco, enviar, tarefa, reserva, excluir, restaurar, esvaziar } = aparelho();
    const porta = abrir();
    const planta = await tarefa(porta, "Regar as plantas");
    const bloco = await reserva(porta, planta, as("2026-03-19"));
    await excluir(porta, "excluirReserva", bloco, 1);
    await enviar(porta, "excluirTarefa", planta, 1);
    const reservasNoDisco = () =>
      disco.conteudo().filter(([id]) => id.startsWith("copia.reserva~")).length;

    expect(await excluidos(porta)).toEqual([]);
    await esvaziar(porta);
    expect(reservasNoDisco()).toBe(1);
    await enviar(porta, "restaurarTarefa", planta, 2, troca("deleted", true, false));
    expect(await excluidos(porta)).toMatchObject([{ id: bloco }]);
    expect(await restaurar(porta, "restaurarReserva", bloco, 2)).toMatchObject({
      result: "applied",
    });

    await excluir(porta, "excluirReserva", bloco, 3);
    await enviar(porta, "excluirTarefa", planta, 3);
    await enviar(porta, "esvaziarTarefasExcluidas", planta, null);
    await esvaziar(porta);
    expect(reservasNoDisco()).toBe(0);
  });

  it("só recolhe a reserva ativa sem tarefa ao esvaziar a Agenda", async () => {
    const { abrir, disco, enviar, tarefa, reserva, esvaziar } = aparelho();
    const porta = abrir();
    const gone = await tarefa(porta, "Folheto");
    const orphan = await reserva(porta, gone, as("2026-03-17"));
    await enviar(porta, "excluirTarefa", gone, 1);
    await enviar(porta, "esvaziarTarefasExcluidas", gone, null);
    const live = await tarefa(porta, "Cartaz");
    const keep = await reserva(porta, live, as("2026-03-18"));
    const trashed = await tarefa(porta, "Convite");
    const hidden = await reserva(porta, trashed, as("2026-03-19"));
    await enviar(porta, "excluirTarefa", trashed, 1);
    const saved = () =>
      disco.conteudo().flatMap(([k]) => (k.startsWith("copia.reserva~") ? [k.split("~")[1]] : []));
    expect(await excluidos(abrir())).toEqual([]);
    expect(saved().sort()).toEqual([orphan, keep, hidden].sort());
    disco.falharNaProximaGravacao("no_meio");
    await expect(esvaziar(porta)).rejects.toThrow();
    expect(saved()).toHaveLength(3);
    expect(await esvaziar(abrir())).toMatchObject({ result: "applied" });
    expect(saved().sort()).toEqual([keep, hidden].sort());
    await enviar(abrir(), "restaurarTarefa", trashed, 2, troca("deleted", true, false));
    expect(titulos(await semana(abrir(), "2026-03-16"))).toEqual(["Cartaz", "Convite"]);
  });

  it("esvazia milhares em lotes, e o que caiu no meio sai no pedido repetido", {
    timeout: 60_000,
  }, async () => {
    const { ids } = aparelho();
    const em = "2026-03-01T12:00:00.000Z";
    const linhas = Array.from({ length: 4501 }, (_, indice) => {
      const id = ids.novo();
      return [
        `copia.evento~${id}`,
        { type: "evento", entity_id: id, version: 2, fields: gravado(indice, indice ? em : null) },
      ] as const;
    });
    const { abrir, disco, operacao, ids: novosIds } = aparelho(armazemDoMac(linhas));
    const porta = abrir();
    const gravar = disco.porta.gravar;
    let gravacao = 0;
    disco.porta.gravar = (...pedido) => {
      gravacao += 1;
      if (gravacao === 2) disco.falharNaProximaGravacao("antes");
      return gravar(...pedido);
    };
    const pedido = operacao("esvaziarEventosExcluidos", novosIds.novo(), null);

    await expect(porta.enviar(pedido)).rejects.toMatchObject({ codigo: "falha_no_disco" });
    expect(await excluidos(porta)).toHaveLength(2500);
    expect(await porta.enviar(pedido)).toMatchObject({ result: "applied" });
    expect(await excluidos(porta)).toEqual([]);
    expect(disco.conteudo().filter(([id]) => id.startsWith("copia.evento~"))).toHaveLength(1);
  });

  it("reserva tempo para a tarefa sem mexer no prazo dela", async () => {
    const { abrir, enviar, tarefa, reserva, excluir, restaurar } = aparelho();
    const porta = abrir();
    const relatorio = await tarefa(porta, "Escrever o relatório", "2026-03-20");
    const id = await reserva(porta, relatorio, as("2026-03-16"));

    expect((await semana(porta)).occurrences).toMatchObject([
      { event_id: id, task_id: relatorio, title: "Escrever o relatório", category: "work" },
    ]);
    expect(titulos(await painel(porta))).toEqual(["Escrever o relatório"]);
    expect(titulos(await seuDia(porta))).toEqual(["Escrever o relatório"]);
    expect(await daReserva(porta, id)).toEqual({
      version: 1,
      task_id: relatorio,
      title: "Escrever o relatório",
      schedule: as("2026-03-16"),
    });

    const depois = as("2026-03-16", "16:30", SP, 90);
    expect(
      await enviar(porta, "moverReserva", id, 1, troca("quando", as("2026-03-16"), depois)),
    ).toMatchObject({ result: "applied", version: 2 });
    expect(await dasReservas(porta, relatorio)).toEqual({
      time_zone: SP,
      limited: false,
      occurrences: [
        {
          event_id: id,
          starts_at: "2026-03-16T19:30:00.000Z",
          ends_at: "2026-03-16T21:00:00.000Z",
        },
      ],
    });

    await enviar(porta, "concluirTarefa", relatorio, 1, troca("status", "open", "done"));
    expect(titulos(await semana(porta))).toEqual(["Escrever o relatório"]);
    expect(titulos(await seuDia(porta))).toEqual([]);

    await enviar(porta, "excluirTarefa", relatorio, 2);
    expect(titulos(await semana(porta))).toEqual([]);
    expect(await daReserva(porta, id).catch(codigo)).toBe("nao_encontrado");
    expect(await dasReservas(porta, relatorio).catch(codigo)).toBe("nao_encontrado");
    expect(await excluidos(porta)).toEqual([]);

    await enviar(porta, "restaurarTarefa", relatorio, 3, troca("deleted", true, false));
    expect(quandoCai(await semana(porta))).toEqual(["2026-03-16T19:30"]);
    expect(await porta.consultar("detalheDaTarefa", { id: relatorio })).toMatchObject({
      due_on: "2026-03-20",
    });

    await excluir(porta, "excluirReserva", id, 2);
    expect(titulos(await semana(porta))).toEqual([]);
    expect(await dasReservas(porta, relatorio)).toMatchObject({ occurrences: [] });
    await restaurar(porta, "restaurarReserva", id, 3);
    expect(quandoCai(await semana(porta))).toEqual(["2026-03-16T19:30"]);
  });

  it("lista até dez reservas da tarefa, as mais novas primeiro", async () => {
    const { abrir, tarefa, reserva } = aparelho();
    const porta = abrir();
    const leitura = await tarefa(porta, "Ler");
    const criadas: string[] = [];
    for (let dia = 10; dia <= 20; dia++) {
      criadas.push(await reserva(porta, leitura, as(`2026-04-${dia}`)));
    }

    const lidas = await dasReservas(porta, leitura);
    expect(lidas.limited).toBe(true);
    expect(lidas.occurrences.map((uma) => uma.event_id)).toEqual(criadas.slice(1).reverse());
  });

  it("queda na gravação não deixa metade, e a confirmação perdida é reconhecida", async () => {
    const { abrir, disco, enviar, ids, evento, tarefa, reserva } = aparelho();
    const porta = abrir();
    const id = await evento(porta, "Reunião", umaVez(as("2026-03-17")));
    const estudo = await tarefa(porta, "Estudar");
    const antes = disco.conteudo();
    for (const pedir of [
      () => enviar(porta, "editarEvento", id, 1, troca("title", "Reunião", "Outra")),
      () => reserva(porta, estudo, as("2026-03-18")),
    ]) {
      disco.falharNaProximaGravacao("no_meio");
      await expect(pedir()).rejects.toMatchObject({ codigo: "falha_no_disco" });
      expect(disco.conteudo()).toEqual(antes);
    }

    disco.falharNaProximaGravacao("sem_resposta");
    const novo = ids.novo();
    expect(
      await enviar(
        porta,
        "criarEvento",
        novo,
        null,
        novos({ title: "Entrega", category: "work", quando: umaVez(as("2026-03-19")) }),
      ),
    ).toMatchObject({ result: "applied", version: 1 });
    expect(titulos(await semana(abrir()))).toEqual(["Reunião", "Entrega"]);
  });

  it("no relógio que pula uma hora, adianta só naquele dia", async () => {
    const { abrir, viajar, evento } = aparelho();
    viajar(NY);
    const porta = abrir();
    // Em Nova York, 2h30 de 8 de março de 2026 não existe.
    await evento(porta, "Madrugada", todoDia(as("2026-03-07", "02:30", NY), "2026-03-09"));

    expect(quandoCai(await semana(porta, "2026-03-07"))).toEqual([
      "2026-03-07T07:30",
      "2026-03-08T07:30",
    ]);
    expect(quandoCai(await semana(porta, "2026-03-09"))).toEqual(["2026-03-09T06:30"]);
  });

  it("na hora que acontece duas vezes, vale a primeira", async () => {
    const { abrir, viajar, evento } = aparelho();
    viajar(NY);
    const porta = abrir();
    await evento(porta, "Plantão", umaVez(as("2026-11-01", "01:30", NY)));

    expect(quandoCai(await semana(porta, "2026-11-01"))).toEqual(["2026-11-01T05:30"]);
  });

  it("depois de viajar, o instante fica e o dia inteiro continua no mesmo dia", async () => {
    const { abrir, relogio, viajar, evento } = aparelho();
    const porta = abrir();
    await evento(porta, "Feriado", umaVez(oDiaTodo("2026-03-20")));
    await evento(porta, "Ligação", umaVez(as("2026-03-20", "22:00")));
    relogio.avancar(2 * 60 * 60 * 1000);
    expect((await semana(porta)).today).toBe("2026-03-16");

    viajar("Asia/Tokyo");
    const la = await semana(porta, "2026-03-20");
    expect(la).toMatchObject({ today: "2026-03-17", time_zone: "Asia/Tokyo" });
    expect(la.occurrences).toMatchObject([
      {
        title: "Feriado",
        starts_at: "2026-03-19T15:00:00.000Z",
        ends_at: "2026-03-20T15:00:00.000Z",
        schedule: oDiaTodo("2026-03-20"),
      },
      { title: "Ligação", starts_at: "2026-03-21T01:00:00.000Z", schedule: { time: "22:00" } },
    ]);
  });

  it("grava em até 200 ms com 10 mil eventos", { timeout: 60_000 }, async () => {
    const { ids } = aparelho();
    const linhas = Array.from({ length: 10_000 }, (_, indice) => {
      const id = ids.novo();
      return [
        `copia.evento~${id}`,
        { type: "evento", entity_id: id, version: 1, fields: gravado(indice, null) },
      ] as const;
    });
    const cheio = aparelho(armazemDoMac(linhas));
    const porta = cheio.abrir();
    const medidas: Record<string, number> = { eventos: 10_000 };
    const medir = async <T>(nome: string, trabalho: () => Promise<T>) => {
      const inicio = performance.now();
      const resultado = await trabalho();
      medidas[nome] = Math.round(performance.now() - inicio);
      return resultado;
    };

    await medir("semana_ms", () => semana(porta));
    await medir("mes_ms", () => mes(porta));
    await medir("painel_ms", () => painel(porta));
    const estudo = await cheio.tarefa(porta, "Estudar");
    const id = await medir("criar_ms", () => cheio.evento(porta, "Novo", umaVez(as("2026-03-17"))));
    await medir("editar_ms", () =>
      cheio.enviar(porta, "editarEvento", id, 1, troca("title", "Novo", "Mudado")),
    );
    await medir("excluir_ms", () => cheio.excluir(porta, "excluirEvento", id, 2));
    await medir("reservar_ms", () => cheio.reserva(porta, estudo, as("2026-03-18")));
    await medir("excluidas_ms", () => excluidos(porta));
    console.log(JSON.stringify(medidas));
    for (const nome of ["criar_ms", "editar_ms", "excluir_ms", "reservar_ms"]) {
      expect(medidas[nome]).toBeLessThanOrEqual(200);
    }
  });
});

/** Um evento como o aparelho o guarda, espalhado por dez anos; um em cada cinquenta repete. */
function gravado(indice: number, deleted_at: string | null) {
  const em = "2026-03-01T12:00:00.000Z";
  const date = somarDias(diaCivil("2021-01-01"), indice % 3650);
  return {
    title: `Evento inventado ${indice}`,
    category: "work",
    location: "",
    description: "Texto inventado para medir. ".repeat(4),
    schedule: as(date, "09:00"),
    recurrence: indice % 50 === 0 ? { frequency: "weekly", weekdays: [1], until: null } : null,
    exceptions: [],
    exceptions_version: 0,
    deleted_at,
    created_at: em,
    changed_at: em,
    changed_channel: "mac",
  };
}
