/** O aviso antes de compromisso, pela API e pela fila, com o relógio controlado (MC28-05). */
import { respostaCentral } from "@app/avisos/contrato";
import { fuso } from "@app/base/tempo";
import {
  eventosGoogleDoCalendarioParaTranscricao,
  eventosGoogleDoIntervalo,
} from "@app/conexoes/servidor";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let comeco: number;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
// Cada teste parte de 16/03/2026, 11h em São Paulo.
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

const ate = (momento: string) =>
  ambiente.relogio.avancar(Date.parse(momento) - Date.parse(ambiente.relogio.agora()));
const fila = () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "avisos"),
  }).executar();

/** 10h de 17/03 em São Paulo. */
const AS_10 = "2026-03-17T13:00:00.000Z";
const AS_9H50 = "2026-03-17T12:50:00.000Z";

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

const central = async (pessoa: Pessoa) =>
  respostaCentral.parse((await pessoa.consulta("centralDeAvisos")).corpo.data);
const horarios = async (pessoa: Pessoa) =>
  (await central(pessoa)).proximos.map(({ horario }) => horario);

/** Cria a preferência de compromissos, o que já faz os avisos olharem adiante. */
async function ligar(pessoa: Pessoa, lead = "10_minutos") {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarPreferenciaDeAviso", {
    entity_id: id,
    changes: {
      item_type: { next: "compromisso" },
      enabled: { next: true },
      lead: { next: lead },
    },
  });
  return id;
}

/** O que o gancho de Conexões faz quando uma leitura de eventos muda algo. */
async function calendarioMudou(pessoa: Pessoa) {
  await ambiente.comoAdmin(
    "INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,created_at) VALUES ($1,$2,'avisos','compromissos',$1,$3)",
    [pessoa.titular, ambiente.novoId(), ambiente.relogio.agora()],
  );
  await fila();
}

async function contaGoogle(pessoa: Pessoa, rotulo: string) {
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  const agora = ambiente.relogio.agora();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google',$3,$3,$4,$4,'web')",
    [pessoa.titular, conexao, rotulo, agora],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,visible,changed_at,changed_channel,synced_at) VALUES ($1,$2,$3,'principal',true,$4,'web',$4)",
    [pessoa.titular, calendario, conexao, agora],
  );
  return { conexao, calendario };
}

async function convite(
  pessoa: Pessoa,
  calendario: string,
  {
    externo = "evento-sintetico",
    reuniao = "reuniao@sintetico.invalid",
    inicio = AS_10 as string | null,
    dia = null as string | null,
    resposta = "accepted",
    titulo = "Alinhamento sintético",
  } = {},
) {
  const fim = inicio && new Date(Date.parse(inicio) + 3_600_000).toISOString();
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,ical_uid,title,self_response,
       start_at,end_at,start_zone,end_zone,start_day,end_day,changed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'America/Sao_Paulo','America/Sao_Paulo',$10,$10,$11)`,
    [
      pessoa.titular,
      ambiente.novoId(),
      calendario,
      externo,
      reuniao,
      titulo,
      resposta,
      inicio,
      fim,
      dia,
      ambiente.relogio.agora(),
    ],
  );
}

const horario = (date: string, time: string) => ({
  date,
  time,
  time_zone: "America/Sao_Paulo",
  duration_minutes: 60,
});

async function eventoProprio(pessoa: Pessoa, date: string, time: string, ateDia?: string) {
  const id = ambiente.novoId();
  const quando = {
    schedule: horario(date, time),
    recurrence: ateDia ? { frequency: "daily", until: ateDia } : null,
  };
  await aplicar(pessoa, "criarEvento", {
    entity_id: id,
    changes: {
      title: { next: "Revisão sintética" },
      category: { next: "work" },
      location: { next: "" },
      description: { next: "" },
      quando: { next: quando },
    },
  });
  await fila();
  return { id, quando };
}

describe("convites de contas conectadas", () => {
  it("o mesmo convite em duas contas gera um aviso, que toca às 9h50 e leva ao dia", async () => {
    const pessoal = await contaGoogle(a, "pessoal");
    const trabalho = await contaGoogle(a, "trabalho");
    await convite(a, pessoal.calendario);
    await convite(a, trabalho.calendario);
    await ligar(a);

    expect(await central(a)).toMatchObject({
      proximos: [{ titulo: "Alinhamento sintético", horario: AS_9H50, dia: "2026-03-17" }],
    });
    ate(AS_9H50);
    await fila();
    expect(await central(a)).toMatchObject({
      proximos: [],
      historico: [{ horario: AS_9H50, atrasado: false }],
      naoVistos: 1,
    });
    // A e B: o convite de A não existe para B.
    await ligar(b);
    expect(await central(b)).toMatchObject({ proximos: [], historico: [] });
  });

  it("remarcada para as 11h, o aviso das 9h50 some e surge o das 10h50", async () => {
    const conta = await contaGoogle(a, "pessoal");
    await convite(a, conta.calendario);
    await ligar(a);
    await ambiente.comoAdmin(
      "UPDATE google_events SET start_at=start_at + interval '1 hour', end_at=end_at + interval '1 hour' WHERE owner_id=$1",
      [a.titular],
    );
    await calendarioMudou(a);

    expect(await horarios(a)).toEqual(["2026-03-17T13:50:00.000Z"]);
  });

  it.each([
    ["recusada", "UPDATE google_events SET self_response='declined' WHERE owner_id=$1"],
    ["cancelada", "UPDATE google_events SET cancelled=true WHERE owner_id=$1"],
  ])("reunião %s não avisa", async (_, mudanca) => {
    const conta = await contaGoogle(a, "pessoal");
    await convite(a, conta.calendario);
    await ligar(a);
    await ambiente.comoAdmin(mudanca, [a.titular]);
    await calendarioMudou(a);

    ate(AS_10);
    await fila();
    expect(await central(a)).toMatchObject({ proximos: [], historico: [] });
  });

  it("recusada em uma conta e aceita na outra ainda avisa; dia inteiro não", async () => {
    const pessoal = await contaGoogle(a, "pessoal");
    const trabalho = await contaGoogle(a, "trabalho");
    await convite(a, pessoal.calendario, { resposta: "declined" });
    await convite(a, trabalho.calendario);
    await convite(a, trabalho.calendario, {
      externo: "feriado",
      reuniao: "feriado@sintetico.invalid",
      inicio: null,
      dia: "2026-03-17",
    });
    await ligar(a);

    expect(await horarios(a)).toEqual([AS_9H50]);
  });

  it("desconectar uma conta cancela os avisos só dos eventos dela", async () => {
    const pessoal = await contaGoogle(a, "pessoal");
    const trabalho = await contaGoogle(a, "trabalho");
    await convite(a, pessoal.calendario);
    await convite(a, trabalho.calendario);
    await convite(a, pessoal.calendario, {
      externo: "so-da-pessoal",
      reuniao: "outra@sintetico.invalid",
      inicio: "2026-03-17T18:00:00.000Z",
    });
    await ligar(a);
    expect(await horarios(a)).toHaveLength(2);

    await aplicar(a, "desconectarServico", {
      entity_id: pessoal.conexao,
      observed_version: 1,
      changes: { connected: { seen: true, next: false } },
    });
    await fila();

    expect(await horarios(a)).toEqual([AS_9H50]);
  });
});

describe("eventos próprios", () => {
  it("mover uma ocorrência da série muda só o aviso dela", async () => {
    await ligar(a);
    const { id, quando } = await eventoProprio(a, "2026-03-16", "15:00", "2026-03-20");
    expect(await horarios(a)).toEqual(["2026-03-16T17:50:00.000Z", "2026-03-17T17:50:00.000Z"]);
    const antes = await central(a);

    await aplicar(a, "editarOcorrencia", {
      entity_id: id,
      observed_version: 1,
      changes: {
        quando: { seen: quando, next: quando },
        exception_2026_03_17: {
          seen: null,
          next: {
            replacement: {
              title: "Revisão sintética",
              category: "work",
              schedule: horario("2026-03-17", "16:00"),
            },
          },
        },
      },
    });
    await fila();

    const depois = await central(a);
    expect(depois.proximos.map(({ horario }) => horario)).toEqual([
      "2026-03-16T17:50:00.000Z",
      "2026-03-17T18:50:00.000Z",
    ]);
    expect(depois.proximos[0]).toEqual(antes.proximos[0]);
  });

  it("trocar a antecedência recalcula os próximos e não repete o que já tocou", async () => {
    const preferencia = await ligar(a);
    await eventoProprio(a, "2026-03-16", "15:00", "2026-03-20");
    ate("2026-03-16T17:50:00.000Z");
    await fila();

    await aplicar(a, "editarPreferenciaDeAviso", {
      entity_id: preferencia,
      observed_version: 1,
      changes: { lead: { seen: "10_minutos", next: "30_minutos" } },
    });
    await fila();

    const tela = await central(a);
    expect(tela.historico).toHaveLength(1);
    // O de hoje, já tocado, não volta; o de amanhã anda.
    expect(tela.proximos.map(({ horario }) => horario)).toEqual(["2026-03-17T17:30:00.000Z"]);
  });

  it("compromisso que já começou não gera aviso atrasado", async () => {
    await ligar(a);
    await eventoProprio(a, "2026-03-16", "15:00");
    ate("2026-03-16T18:05:00.000Z");
    await fila();

    expect(await central(a)).toMatchObject({ proximos: [], historico: [] });
  });

  it("o evento pode ficar sem aviso e voltar a seguir os Ajustes", async () => {
    await ligar(a);
    const { id } = await eventoProprio(a, "2026-03-16", "15:00");
    await aplicar(a, "marcarAviso", {
      entity_id: id,
      changes: { item_type: { next: "compromisso" }, lead: { next: null }, hour: { next: null } },
    });
    await fila();
    expect(await horarios(a)).toEqual([]);

    await aplicar(a, "mudarAviso", {
      entity_id: id,
      observed_version: 1,
      changes: { lead: { seen: null, next: "padrao" } },
    });
    await fila();
    expect(await horarios(a)).toEqual(["2026-03-16T17:50:00.000Z"]);

    // A e B: B não escolhe nada no evento de A.
    const deB = await b.comando("marcarAviso", {
      entity_id: id,
      changes: {
        item_type: { next: "compromisso" },
        lead: { next: "5_minutos" },
        hour: { next: null },
      },
    });
    expect(deB.corpo.receipt).toMatchObject({ result: "rejected", code: "item_indisponivel" });
  });

  it("o evento que já existia entra pela limpeza diária, numa visita só por pessoa", async () => {
    await eventoProprio(a, "2026-03-17", "10:00");
    await eventoProprio(a, "2026-03-17", "15:00");
    // Como se os eventos fossem de antes dos avisos: nada deles na fila.
    const naFila = () =>
      ambiente.comoAdmin("SELECT id FROM jobs WHERE owner_id = $1 AND kind = 'avisos'", [
        a.titular,
      ]);
    await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND kind = 'avisos'", [
      a.titular,
    ]);
    const limpar = () =>
      criarExecutor({
        ...ambiente.fontes,
        modulos: MODULOS.filter(({ id }) => id === "avisos"),
      }).limpar();
    await limpar();
    await limpar();
    expect(await naFila()).toHaveLength(1);
    await fila();
    expect(await horarios(a)).toEqual([AS_9H50, "2026-03-17T17:50:00.000Z"]);
    expect(await horarios(b)).toEqual([]);
  });

  it("desligar o tipo cancela os próximos", async () => {
    const preferencia = await ligar(a);
    await eventoProprio(a, "2026-03-16", "15:00");
    await aplicar(a, "editarPreferenciaDeAviso", {
      entity_id: preferencia,
      observed_version: 1,
      changes: { enabled: { seen: true, next: false } },
    });

    expect(await horarios(a)).toEqual([]);
  });
});

it("quem só lê a agenda vê a hora, e não o título", async () => {
  await ligar(a);
  await eventoProprio(a, "2026-03-16", "15:00");
  const registro: readonly ModuloNoServidor[] = MODULOS;
  const consulta = registro.find((modulo) => modulo.id === "avisos")?.consultas.centralDeAvisos;
  if (!consulta) throw new Error("Módulo de avisos ausente.");
  const lida = await ambiente.banco.comoPessoa(a.titular, async (banco) =>
    consulta.montar(
      await consulta.carregar(
        {
          banco,
          titular: a.titular,
          fuso: fuso("America/Sao_Paulo"),
          agora: ambiente.relogio.agora(),
          temCapacidade: (nome) => nome === "agenda.ler",
        },
        {},
      ),
      {},
    ),
  );

  expect(lida).toMatchObject({ proximos: [{ titulo: "Compromisso às 15h" }] });
  expect(JSON.stringify(lida)).not.toContain("Revisão sintética");
});

it("a leitura de transcrição não usa a visibilidade da Agenda e isola a conta", async () => {
  const { calendario, conexao } = await contaGoogle(a, "conta-sintetica");
  await convite(a, calendario);
  await ambiente.comoAdmin(
    "UPDATE google_calendars SET visible = false WHERE owner_id = $1 AND id = $2",
    [a.titular, calendario],
  );
  const ler = (pessoa: Pessoa) =>
    ambiente.banco.lerComoPessoa(pessoa.titular, async (banco) => {
      const contexto = {
        banco,
        titular: pessoa.titular,
        agora: ambiente.relogio.agora(),
        fuso: fuso("America/Sao_Paulo"),
      };
      return {
        avisos: await eventosGoogleDoIntervalo(contexto, AS_9H50, "2026-03-17T14:30:00.000Z"),
        transcricao: await eventosGoogleDoCalendarioParaTranscricao(
          contexto,
          calendario,
          AS_9H50,
          "2026-03-17T14:30:00.000Z",
        ),
      };
    });
  expect((await ler(a)).avisos).toEqual([]);
  expect((await ler(a)).transcricao).toHaveLength(1);
  expect((await ler(b)).transcricao).toEqual([]);
  await ambiente.comoAdmin(
    "UPDATE connection_permissions SET disabled_at = now() WHERE owner_id = $1 AND connection_id = $2",
    [a.titular, conexao],
  );
  expect((await ler(a)).transcricao).toEqual([]);
});

it("regras de transcrição e suas referências são isoladas pelo titular", async () => {
  const { calendario } = await contaGoogle(a, "regra-sintetica");
  const regra = ambiente.novoId();
  const referencia = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO meeting_calendar_rules (owner_id,id,calendar_id,enabled,changed_at) VALUES ($1,$2,$3,true,now())",
    [a.titular, regra, calendario],
  );
  await ambiente.comoAdmin(
    `INSERT INTO meeting_occurrence_refs (owner_id,id,rule_id,rule_version,device_id,occurrence_key,occurrence_version,starts_at,ends_at,expires_at)
     VALUES ($1,$2,$3,1,$4,'ocorrencia-sintetica','versao-sintetica',now(),now(),now() + interval '30 days')`,
    [a.titular, referencia, regra, "a".repeat(43)],
  );
  const ler = (pessoa: Pessoa) =>
    ambiente.banco.lerComoPessoa(pessoa.titular, async (banco) => ({
      regras: (await sql`SELECT id FROM meeting_calendar_rules`.execute(banco)).rows,
      referencias: (await sql`SELECT id FROM meeting_occurrence_refs`.execute(banco)).rows,
    }));
  expect(await ler(a)).toEqual({ regras: [{ id: regra }], referencias: [{ id: referencia }] });
  expect(await ler(b)).toEqual({ regras: [], referencias: [] });
  await ambiente.comoAdmin("DELETE FROM google_calendars WHERE owner_id=$1 AND id=$2", [
    a.titular,
    calendario,
  ]);
  expect(await ler(a)).toEqual({ regras: [], referencias: [] });
});

it("a regra começa desligada e só o titular pode autorizar ou desligar o envio", async () => {
  const { calendario } = await contaGoogle(a, "regra-de-envio-sintetica");
  await ambiente.comoAdmin(
    "UPDATE google_calendars SET name='Calendário sintético' WHERE owner_id=$1 AND id=$2",
    [a.titular, calendario],
  );
  const regra = ambiente.novoId();
  const criar = await a.comando("criarRegraDeTranscricao", {
    entity_id: regra,
    changes: { calendar_id: { next: calendario }, enabled: { next: false } },
  });
  expect(criar.corpo.receipt.result).toBe("applied");
  const consulta = await a.consulta("regrasDeTranscricao");
  expect(consulta.corpo.data.calendars).toContainEqual(
    expect.objectContaining({
      calendar_id: calendario,
      rule: expect.objectContaining({ id: regra, enabled: false, version: 1 }),
    }),
  );
  const tentativa = await b.comando("alterarRegraDeTranscricao", {
    entity_id: regra,
    observed_version: 1,
    changes: { enabled: { seen: false, next: true } },
  });
  expect(tentativa.corpo.receipt.code).toBe("nao_encontrado");
  const ligar = await a.comando("alterarRegraDeTranscricao", {
    entity_id: regra,
    observed_version: 1,
    changes: { enabled: { seen: false, next: true } },
  });
  expect(ligar.corpo.receipt.result).toBe("applied");
  const desligar = await a.comando("alterarRegraDeTranscricao", {
    entity_id: regra,
    observed_version: 2,
    changes: { enabled: { seen: true, next: false } },
  });
  expect(desligar.corpo.receipt.result).toBe("applied");
});
