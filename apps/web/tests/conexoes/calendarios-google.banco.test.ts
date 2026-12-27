import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { ESCOPO_DE_CALENDARIOS_GOOGLE } from "@app/conectores/google/calendarios";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const GOOGLE = "google";
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;

beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [
    {
      servico: GOOGLE,
      nome: "Google",
      descricao: "Agenda",
      aceitaSomenteIdentidade: true,
      permissoes: [
        {
          id: "consultar_calendarios",
          nome: "Consultar a Agenda",
          escopos: [ESCOPO_DE_CALENDARIOS_GOOGLE],
          acesso: "consultar",
        },
      ],
      autorizador: google,
    },
  ]);
});
afterEach(() => bancada?.fechar());

function naConta<T>(pessoa: Pessoa, fazer: (contexto: Contexto) => Promise<T>) {
  return bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer({
      banco,
      titular: pessoa.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
}

async function ligar(pessoa: Pessoa, identidade: string) {
  const endereco = await bancada.abrir(pessoa, GOOGLE);
  const retorno = google.decidir(endereco, { conta: conta(identidade) });
  const fim = await bancada.concluir(pessoa, GOOGLE, retorno);
  expect(fim.resultado).toBe("conectado");
  if (!fim.conexao) throw new Error("Faltou a conta Google conectada.");
  return fim.conexao;
}

async function listar(pessoa: Pessoa, conexao: Id) {
  const url = new URL("http://localhost:3000/api/v1/consultas/calendariosDoGoogle");
  url.searchParams.set("conexao", conexao);
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()).data as {
    id: Id;
    nome: string;
    visible: boolean;
    version: number;
  }[];
}

async function comandar(
  pessoa: Pessoa,
  id: Id,
  command: string,
  changes: Record<string, { seen: boolean; next: boolean }>,
) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: id,
        command,
        after: null,
        observed_version: 1,
        created_at: bancada.ambiente.relogio.agora(),
        changes,
      }),
    }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()).receipt;
}

const escolher = (pessoa: Pessoa, id: Id) =>
  comandar(pessoa, id, "escolherCalendarioDoGoogle", { visible: { seen: false, next: true } });

it("grava cada escolha, mantém o que ainda existe e não transfere escolhas para calendários novos", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const conexao = await ligar(a, "google-de-a");

  await expect(
    naConta(a, (c) =>
      bancada.conexoes.publicarCalendariosDoGoogle(c, conexao, 1, [
        { id: "agenda-a", nome: "Agenda de A" },
        { id: "agenda-velha", nome: "Outro calendário" },
      ]),
    ),
  ).resolves.toBe(true);

  const iniciais = await listar(a, conexao);
  expect(iniciais).toMatchObject([
    { nome: "Agenda de A", visible: false },
    { nome: "Outro calendário", visible: false },
  ]);
  expect(await listar(b, conexao)).toEqual([]);
  const escolhido = iniciais[0];
  if (!escolhido) throw new Error("A lista deixou de mostrar o calendário do ensaio.");
  expect(await escolher(b, escolhido.id)).toMatchObject({
    result: "rejected",
    code: "nao_encontrado",
  });
  expect(await escolher(a, escolhido.id)).toMatchObject({ result: "applied", version: 2 });

  await expect(
    naConta(a, (c) =>
      bancada.conexoes.publicarCalendariosDoGoogle(c, conexao, 1, [
        { id: "agenda-a", nome: "Agenda renomeada" },
        { id: "agenda-nova", nome: "Calendário novo" },
      ]),
    ),
  ).resolves.toBe(true);
  expect(await listar(a, conexao)).toMatchObject([
    { id: escolhido.id, nome: "Agenda renomeada", visible: true },
    { nome: "Calendário novo", visible: false },
  ]);
  const { exportar } = bancada.conexoes.modulo.dadosDaConta;
  expect(await naConta(a, exportar)).toMatchObject({
    calendarios: expect.arrayContaining([
      { id: escolhido.id, connection_id: conexao, name: "Agenda renomeada", visible: true },
    ]),
  });
  expect(await naConta(b, exportar)).not.toHaveProperty("calendarios");
});

it("desconectar apaga a cópia e impede que uma leitura da geração anterior a reponha", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const deA = await ligar(a, "google-de-a");
  const deB = await ligar(b, "google-de-b");
  const calendarios = [{ id: "agenda", nome: "Agenda de teste" }];
  const publicar = (pessoa: Pessoa, conexao: Id) =>
    naConta(pessoa, (c) =>
      bancada.conexoes.publicarCalendariosDoGoogle(c, conexao, 1, calendarios),
    );

  await expect(publicar(a, deA)).resolves.toBe(true);
  await expect(publicar(b, deB)).resolves.toBe(true);
  const agendaDeB = await listar(b, deB);
  expect(agendaDeB).toHaveLength(1);

  expect(
    await comandar(a, deA, "desconectarServico", { connected: { seen: true, next: false } }),
  ).toMatchObject({ result: "applied" });
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_calendars WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toEqual([]);
  await expect(publicar(a, deA)).resolves.toBe(false);
  await bancada.executor.executar();

  expect((await bancada.contas(a)).conexoes).toEqual([]);
  expect(await listar(b, deB)).toEqual(agendaDeB);
});

it("recusar a Agenda preserva a conta e as escolhas para a próxima autorização", async () => {
  const pessoa = await bancada.pessoa();
  const identidade = "google-de-a";
  const conexao = await ligar(pessoa, identidade);
  const calendarios = [{ id: "agenda", nome: "Agenda de teste" }];
  const publicar = (geracao: number) =>
    naConta(pessoa, (c) =>
      bancada.conexoes.publicarCalendariosDoGoogle(c, conexao, geracao, calendarios),
    );

  await expect(publicar(1)).resolves.toBe(true);
  const [agenda] = await listar(pessoa, conexao);
  if (!agenda) throw new Error("Faltou o calendário do ensaio.");
  expect(await escolher(pessoa, agenda.id)).toMatchObject({ result: "applied" });

  const pedidoParcial = await bancada.abrir(pessoa, GOOGLE, conexao);
  const voltaParcial = google.decidir(pedidoParcial, {
    conta: conta(identidade),
    escopos: ["openid", "email"],
  });
  expect(await bancada.concluir(pessoa, GOOGLE, voltaParcial)).toEqual({
    conexao,
    resultado: "conectado_em_parte",
  });
  expect((await bancada.contas(pessoa)).conexoes).toMatchObject([
    { id: conexao, situacao: "conectado_em_parte", acesso: null },
  ]);
  expect(await listar(pessoa, conexao)).toEqual([]);
  await expect(publicar(2)).resolves.toBe(false);

  const pedidoCompleto = await bancada.abrir(pessoa, GOOGLE, conexao);
  const voltaCompleta = google.decidir(pedidoCompleto, { conta: conta(identidade) });
  expect(await bancada.concluir(pessoa, GOOGLE, voltaCompleta)).toEqual({
    conexao,
    resultado: "conectado",
  });
  await expect(publicar(3)).resolves.toBe(true);
  expect(await listar(pessoa, conexao)).toMatchObject([{ id: agenda.id, visible: true }]);
});

it("o mesmo sub tem cópias separadas e a revogação aparece ao outro titular como reconexão comum", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const identidade = "google-compartilhado";
  const deA = await ligar(a, identidade);
  const deB = await ligar(b, identidade);
  expect(deA).not.toBe(deB);

  await naConta(a, (c) =>
    bancada.conexoes.publicarCalendariosDoGoogle(c, deA, 1, [
      { id: "calendario-do-google", nome: "Cópia de A" },
    ]),
  );
  await naConta(b, (c) =>
    bancada.conexoes.publicarCalendariosDoGoogle(c, deB, 1, [
      { id: "calendario-do-google", nome: "Cópia de B" },
    ]),
  );
  const [agendaA] = await listar(a, deA);
  const [agendaB] = await listar(b, deB);
  if (!agendaA || !agendaB) throw new Error("Faltaram as cópias do ensaio.");
  expect(agendaA).toMatchObject({ nome: "Cópia de A", visible: false });
  expect(agendaB).toMatchObject({ nome: "Cópia de B", visible: false });
  expect(agendaA.id).not.toBe(agendaB.id);
  expect(await listar(a, deB)).toEqual([]);
  expect(await listar(b, deA)).toEqual([]);
  expect(await escolher(b, agendaB.id)).toMatchObject({ result: "applied" });
  expect(await listar(a, deA)).toMatchObject([{ id: agendaA.id, visible: false }]);

  expect(
    await comandar(a, deA, "desconectarServico", { connected: { seen: true, next: false } }),
  ).toMatchObject({ result: "applied" });
  await bancada.executor.executar();
  expect((await bancada.contas(a)).conexoes).toEqual([]);
  expect((await bancada.contas(b)).conexoes).toMatchObject([{ id: deB, situacao: "conectado" }]);

  bancada.ambiente.relogio.avancar(59 * 60_000);
  await bancada.executor.executar();
  const contasDeB = await bancada.contas(b);
  expect(contasDeB.conexoes).toMatchObject([
    { id: deB, situacao: "precisa_reconectar", motivo: null },
  ]);
  expect(JSON.stringify(contasDeB)).not.toContain(deA);
  expect(JSON.stringify(contasDeB)).not.toContain(a.titular);
  expect(await listar(b, deB)).toEqual([]);

  const pedido = await bancada.abrir(b, GOOGLE, deB);
  const volta = google.decidir(pedido, { conta: conta(identidade) });
  expect(await bancada.concluir(b, GOOGLE, volta)).toEqual({
    resultado: "conectado",
    conexao: deB,
  });
  await naConta(b, (c) =>
    bancada.conexoes.publicarCalendariosDoGoogle(c, deB, 2, [
      { id: "calendario-do-google", nome: "Cópia de B" },
    ]),
  );
  expect(await listar(b, deB)).toMatchObject([{ id: agendaB.id, visible: true }]);
});

it.each([false, true])("trata a troca sem sub com Google ativo: %s", async (jaLigada) => {
  const pessoa = await bancada.pessoa();
  const identidade = "google-de-a";
  const conexao = jaLigada ? await ligar(pessoa, identidade) : undefined;
  const endereco = await bancada.abrir(pessoa, GOOGLE, conexao);
  const retorno = google.decidir(endereco, { conta: conta(identidade) });
  const trocar = google.trocar;
  vi.spyOn(google, "trocar").mockImplementationOnce(async (...argumentos) => {
    const troca = await trocar(...argumentos);
    if (troca.situacao !== "concedido") throw new Error("Faltou a credencial sintética.");
    return {
      situacao: "identidade_indisponivel",
      acesso: troca.acesso,
      renovacao: troca.renovacao,
      validadeSegundos: troca.validadeSegundos,
    };
  });

  const antes = google.chamadas.revogar;
  expect(await bancada.concluir(pessoa, GOOGLE, retorno)).toEqual({
    resultado: "indisponivel",
    conexao: conexao ?? null,
  });
  expect(google.chamadas.revogar - antes).toBe(jaLigada ? 0 : 1);

  expect(
    await bancada.ambiente.comoAdmin(
      "SELECT id FROM connection_private.connection_secrets WHERE owner_id = $1",
      [pessoa.titular],
    ),
  ).toEqual(conexao ? [{ id: conexao }] : []);
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM connection_revocations WHERE owner_id = $1", [
      pessoa.titular,
    ]),
  ).toEqual([]);
  const contas = await bancada.contas(pessoa);
  expect(contas.conectando).toEqual([]);
  expect(contas.conexoes.map(({ id, situacao }) => ({ id, situacao }))).toEqual(
    conexao ? [{ id: conexao, situacao: "conectado" }] : [],
  );
  if (jaLigada) {
    bancada.ambiente.relogio.avancar(59 * 60_000);
    await bancada.executor.executar();
    expect(google.chamadas.renovar).toBe(1);
    expect((await bancada.contas(pessoa)).conexoes).toMatchObject([
      { id: conexao, situacao: "conectado" },
    ]);
    expect(bancada.registros).toContainEqual(
      expect.objectContaining({
        codigo: "concessao_sem_identidade_descartada",
        contagem: 1,
      }),
    );
  }
  const observavel = JSON.stringify([contas, bancada.registros, bancada.ambiente.diagnosticos]);
  for (const segredo of google.emitidas) expect(observavel).not.toContain(segredo);
});

it("a fila publica a lista inicial e traz calendários novos na renovação", async () => {
  const simulando = [{ id: "primeiro", nome: "Primeiro calendário" }];
  const autorizador = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => simulando,
  });
  const transportar = vi.fn(autorizador.transportar);
  await bancada.fechar();
  bancada = await montarBancada(undefined, [provedorDoGoogle(autorizador, transportar)]);
  google = autorizador;

  const pessoa = await bancada.pessoa();
  const conexao = await ligar(pessoa, "google-para-fila");
  expect(await listar(pessoa, conexao)).toEqual([]);
  await bancada.executor.executar();

  const [agenda] = await listar(pessoa, conexao);
  expect(agenda).toMatchObject({ nome: "Primeiro calendário", visible: false });
  if (!agenda) throw new Error("A fila não publicou o primeiro calendário.");
  expect(await escolher(pessoa, agenda.id)).toMatchObject({ result: "applied" });

  simulando.push({ id: "novo", nome: "Segundo calendário" });
  bancada.ambiente.relogio.avancar(59 * 60_000);
  await bancada.executor.executar();
  expect(await listar(pessoa, conexao)).toMatchObject([
    { id: agenda.id, nome: "Primeiro calendário", visible: true },
    { nome: "Segundo calendário", visible: false },
  ]);

  expect(
    await comandar(pessoa, conexao, "desconectarServico", {
      connected: { seen: true, next: false },
    }),
  ).toMatchObject({ result: "applied" });
  const chamadas = transportar.mock.calls.length;
  bancada.ambiente.relogio.avancar(60 * 60_000);
  await bancada.executor.executar();
  expect(await listar(pessoa, conexao)).toEqual([]);
  expect(transportar).toHaveBeenCalledTimes(chamadas);
});

it("só reserva uma vaga Google para o titular quando dois retornos trazem contas diferentes", async () => {
  const pessoa = await bancada.pessoa();
  const primeiraAutorizacao = await bancada.abrir(pessoa, GOOGLE);
  const segundaAutorizacao = await bancada.abrir(pessoa, GOOGLE);
  const primeiroRetorno = google.decidir(primeiraAutorizacao, { conta: conta("primeiro-sub") });
  const segundoRetorno = google.decidir(segundaAutorizacao, { conta: conta("segundo-sub") });

  const { conexao } = await bancada.concluir(pessoa, GOOGLE, primeiroRetorno);
  expect(conexao).not.toBeNull();
  expect(await bancada.concluir(pessoa, GOOGLE, segundoRetorno)).toMatchObject({
    resultado: "descartado",
    conexao: null,
  });
  expect((await bancada.contas(pessoa)).conexoes).toMatchObject([{ id: conexao }]);
  expect((await bancada.iniciarNaApi(pessoa, GOOGLE)).status).toBe(404);
});

it("mostra os calendários mesmo quando um deles não tem nome", async () => {
  await bancada.fechar();
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [
      { id: "um", nome: "Agenda" },
      { id: "dois", nome: "" },
    ],
  });
  bancada = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
  const pessoa = await bancada.pessoa();
  const conexao = await ligar(pessoa, "google-sintetico");
  await bancada.executor.executar();
  expect(await listar(pessoa, conexao)).toMatchObject([
    { nome: "Agenda" },
    { nome: "Calendário sem nome" },
  ]);
});
