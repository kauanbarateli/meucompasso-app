import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Comando, RespostaDeEnvio } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { describe, expect, test } from "vitest";
import {
  CATALOGO,
  cenario,
  criarTarefa,
  DIA,
  editar,
  enviarAMinha,
  geradorRepetivel,
  lerTarefa,
  tarefaNova,
  titulosNoServidor,
} from "./apoio.ts";

const id = (numero: number) => `01990000-0000-7000-8000-${String(numero).padStart(12, "0")}`;

const comando = (dados: Partial<Comando>): Comando => ({
  contract: "sync/v1",
  command: "criarTarefa",
  operation_id: id(1),
  entity_id: id(100),
  observed_version: null,
  after: null,
  changes: { title: { next: "T" } },
  created_at: "2026-03-01T12:00:00.000Z",
  ...dados,
});

const recibos = (resposta: RespostaDeEnvio) =>
  "results" in resposta
    ? resposta.results.map((r) => ("receipt" in r ? r.receipt : r.error))
    : resposta;

/** As mesmas respostas que o servidor de verdade dá. */
describe("o servidor em memória", () => {
  function servidor() {
    const { relogio } = cenario();
    const catalogo = {
      ...CATALOGO,
      criarNota: { type: "note", acao: "criar", campos: ["title"] },
      editarNota: { type: "note", acao: "editar" },
    } as const;
    const novo = criarServidorEmMemoria({
      relogio,
      catalogo,
      ler: (command, valores) => lerTarefa(command.replace("Nota", "Tarefa"), valores),
    });
    const token = novo.abrirSessao("conta-a");
    return (...commands: Comando[]) =>
      recibos(novo.enviar(token, { contract: "sync/v1", request_id: "r", epoch: "1", commands }));
  }

  test("identificador que já existiu não volta, mesmo excluído", () => {
    const enviar = servidor();
    enviar(comando({}));
    enviar(
      comando({
        command: "excluirTarefa",
        operation_id: id(2),
        observed_version: 1,
        changes: {},
      }),
    );

    expect(enviar(comando({ operation_id: id(3) }))).toMatchObject([
      { result: "rejected", code: "invalido" },
    ]);
  });

  test("operação anterior sem efeito diz por onde entrou a última mudança", () => {
    const enviar = servidor();
    enviar(comando({}));
    const editarTitulo = (operacao: number, anterior: string | null, seen: string) =>
      comando({
        command: "editarTarefa",
        operation_id: id(operacao),
        observed_version: 1,
        after: anterior,
        changes: { title: { seen, next: "Novo" } },
      });
    enviar(editarTitulo(2, null, "Outro"));

    expect(enviar(editarTitulo(3, id(2), "Novo"))).toMatchObject([
      { code: "operacao_anterior_sem_efeito", version: 1, last_change: { channel: "mac" } },
    ]);
  });

  test.each([
    ["outro registro", { entity_id: id(200) }],
    ["outro tipo", { command: "editarNota" }],
  ])("after que cita operação de %s é inválido", (_nome, diferente) => {
    const enviar = servidor();
    enviar(comando({}));
    const segundo = comando({
      command: "editarTarefa",
      operation_id: id(2),
      after: id(1),
      changes: { title: { seen: "T", next: "U" } },
      ...diferente,
    });

    expect(enviar(segundo)).toMatchObject([{ result: "rejected", code: "invalido" }]);
  });
  const criarE = (dados: Partial<Comando>) =>
    comando({ command: "editarTarefa", operation_id: id(2), observed_version: 1, ...dados });

  test("edição que repete o valor atual grava e sobe a versão", () => {
    const enviar = servidor();
    enviar(comando({}));

    expect(enviar(criarE({ changes: { title: { seen: "X", next: "T" } } }))).toMatchObject([
      { result: "applied", version: 2 },
    ]);
  });

  test("valor que a regra recusa, com o campo em conflito, é recusado", () => {
    const enviar = servidor();
    enviar(comando({}));

    expect(enviar(criarE({ changes: { title: { seen: "X", next: "  " } } }))).toMatchObject([
      { result: "rejected", code: "invalido" },
    ]);
  });

  test.each([
    ["edição sem o visto", { changes: { title: { next: "U" } } }],
    ["edição sem campos", { changes: {} }],
    ["edição sem versão nem after", { observed_version: null }],
    ["exclusão com campos", { command: "excluirTarefa" }],
    ["criação com versão vista", { command: "criarTarefa", entity_id: id(300) }],
  ])("%s é inválido", (_nome, dados) => {
    const enviar = servidor();
    enviar(comando({}));

    expect(
      enviar(criarE({ changes: { title: { seen: "T", next: "U" } }, ...dados })),
    ).toMatchObject([{ result: "rejected", code: "invalido" }]);
  });

  test("comando que ninguém declarou é recusado sem recibo", () => {
    const enviar = servidor();

    expect(enviar(comando({ command: "voarTarefa" }))).toMatchObject([{ code: "invalido" }]);
    expect(enviar(comando({}))).toMatchObject([{ result: "applied" }]);
  });

  test("a criação sem os campos opcionais grava os padrões do módulo", () => {
    const { relogio } = cenario();
    const novo = criarServidorEmMemoria({ relogio, catalogo: CATALOGO, ler: lerTarefa });
    const token = novo.abrirSessao("conta-a");
    novo.enviar(token, {
      contract: "sync/v1",
      request_id: "r",
      epoch: "1",
      commands: [comando({})],
    });

    expect(novo.registros("conta-a")).toMatchObject([
      { fields: { title: "T", description: "", due_on: null } },
    ]);
  });
});

describe("identificador de quem nunca saiu", () => {
  test("criação que nunca saiu mantém o identificador", async () => {
    const { relogio, servidor, aparelho } = cenario();
    const mac = aparelho("conta-a");
    const primeiro = await criarTarefa(mac, "Parada");
    relogio.avancar(61 * DIA);
    await mac.motor.sincronizar();

    await enviarAMinha(mac, primeiro);
    await mac.motor.sincronizar();

    expect(servidor.registros("conta-a").map((r) => r.entity_id)).toEqual([primeiro]);
  });
});

describe("a mesma conta entra de novo, com outra sessão", () => {
  test("as pendências ficam e saem, inclusive a apoiada na que já tinha chegado", async () => {
    const { relogio, servidor } = cenario();
    const armazem = armazemEmMemoria("conta-a");
    let semResposta = false;
    const abrir = (token: string) => {
      const direto = transporteEmMemoria(servidor, token, "conta-a");
      return criarMotor({
        armazem,
        transporte: {
          ...direto,
          enviar: async (pedido) => {
            const resposta = await direto.enviar(pedido);
            if (semResposta) throw new Error("resposta perdida");
            return resposta;
          },
        },
        relogio,
        ids: geradorRepetivel(relogio, token.length),
        catalogo: CATALOGO,
      });
    };
    const primeira = servidor.abrirSessao("conta-a", "mac");
    let motor = abrir(primeira);
    const { entityId } = await motor.registrar({
      command: "criarTarefa",
      changes: tarefaNova("Antes"),
    });
    semResposta = true;
    await motor.sincronizar();
    await editar(motor, entityId, { title: "Depois" });
    servidor.revogarSessao(primeira);
    semResposta = false;
    await motor.sincronizar();
    expect((await motor.visao()).pendencias).toHaveLength(2);

    motor = abrir(servidor.abrirSessao("conta-a", "mac"));
    await motor.sincronizar();

    expect(titulosNoServidor(servidor, "conta-a")).toEqual(["Depois"]);
    expect((await motor.visao()).pendencias).toEqual([]);
  });
});
