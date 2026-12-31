/**
 * Processo morto de verdade, com SIGKILL, em cada fronteira da execução. Em nenhuma delas o
 * provedor é chamado uma segunda vez.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pausa } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { PedidoExterno } from "@app/conectores/operacao";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { abrirOperacoes, type Cena, confirmada, detalhe } from "./operacoes-apoio.ts";
import type { Ponto } from "./operacoes-filho.ts";

const FILHO = fileURLToPath(new URL("./operacoes-filho.ts", import.meta.url));
const MINUTO = 60_000;
const POSSE = 5 * MINUTO;

let cena: Cena;
let a: Pessoa;
let filho: ChildProcess | null = null;
beforeAll(async () => {
  cena = await abrirOperacoes();
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador();
});
afterAll(async () => {
  filho?.kill("SIGKILL");
  await cena?.ambiente.fechar();
});

const sinal = () => AbortSignal.timeout(5_000);

/** Como o provedor atende o filho. Sem outra ordem, faz e responde. */
type Provedor = (tipo: "executar" | "conferir", pedido: PedidoExterno) => Promise<unknown>;
const atende: Provedor = (tipo, pedido) => cena.simulador[tipo](pedido, sinal());

function iniciar(ponto: Ponto, provedor: Provedor = atende) {
  const argumentos = JSON.stringify({
    conexao: cena.ambiente.configuracao("app_service"),
    agora: cena.ambiente.relogio.agora(),
    ponto,
  });
  const novo = spawn(process.execPath, [FILHO, argumentos], {
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  novo.on("message", async (mensagem) => {
    const { tipo, pedido } = mensagem as { tipo: "executar" | "conferir"; pedido: PedidoExterno };
    const resposta = await provedor(tipo, pedido);
    if (novo.connected) novo.send(resposta as object);
  });
  filho = novo;
  return novo;
}

/** O banco só desfaz a transação quando percebe que o cliente morreu. */
const conexoesDoFilho = async () =>
  (
    await cena.ambiente.comoAdmin<{ wait_event: string }>(
      `SELECT wait_event FROM pg_stat_activity
       WHERE application_name = 'filho' AND datname = current_database()`,
    )
  ).map((linha) => linha.wait_event);

async function matar(alvo: ChildProcess) {
  const saiu = once(alvo, "exit");
  alvo.kill("SIGKILL");
  const [, motivo] = await saiu;
  expect(motivo).toBe("SIGKILL");
  while ((await conexoesDoFilho()).length) await pausa(20);
}

/** Mata quando o banco está no meio da gravação que o gatilho segura. */
async function matarGravando(situacao: string) {
  await cena.ambiente.comoAdmin(`
    CREATE FUNCTION demorar() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN PERFORM pg_sleep(1); RETURN NEW; END $$;
    CREATE TRIGGER demorar BEFORE UPDATE ON external_operations
      FOR EACH ROW WHEN (NEW.status = '${situacao}') EXECUTE FUNCTION demorar();
  `);
  try {
    const novo = iniciar("nenhum");
    while (!(await conexoesDoFilho()).includes("PgSleep")) await pausa(20);
    await matar(novo);
  } finally {
    await cena.ambiente.comoAdmin(
      "DROP TRIGGER demorar ON external_operations; DROP FUNCTION demorar",
    );
  }
}

async function matarNoPonto(ponto: Ponto) {
  const novo = iniciar(ponto);
  await once(novo.stdout as NonNullable<ChildProcess["stdout"]>, "data");
  await matar(novo);
}

/** O provedor recebe o pedido, faz o que o roteiro manda, e o processo morre sem resposta. */
async function matarNaChamada() {
  let morto: Promise<void> = Promise.resolve();
  let chegou = () => {};
  const chamada = new Promise<void>((pronto) => {
    chegou = pronto;
  });
  const novo = iniciar("nenhum", async (tipo, pedido) => {
    await atende(tipo, pedido).catch(() => {});
    morto = matar(novo);
    chegou();
    return new Promise(() => {});
  });
  await chamada;
  await morto;
}

const na = () => ({
  chamadas: cena.simulador.chamadas.length,
  gravacoes: cena.simulador.gravacoes.length,
});

const situacao = async (id: string) => (await detalhe(a, id)).status;

/** Enquanto a posse vale, ninguém toma o trabalho; depois dela, outro executor segue. */
async function outroExecutorDepoisDaPosse(id: string, esperada: string) {
  const antes = na();
  await cena.executar();
  expect(await situacao(id)).toBe(esperada);
  expect(na()).toEqual(antes);

  cena.ambiente.relogio.avancar(POSSE + 1);
  await cena.executar();
}

describe("processo morto", () => {
  it("antes de gravar 'em andamento': nada saiu, e o trabalho executa uma vez", async () => {
    const id = await confirmada(cena, a);

    await matarGravando("executing");

    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
    await outroExecutorDepoisDaPosse(id, "confirmed");
    expect(await situacao(id)).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
  });

  it("antes de gravar, e só volta depois da validade: não executa", async () => {
    const id = await confirmada(cena, a);
    await matarGravando("executing");

    cena.ambiente.relogio.avancar(10 * MINUTO + 1);
    await cena.executar();

    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      reason: "confirmation_expired",
    });
    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
  });

  it("depois de gravar e antes de chamar: confere, e a chamada nunca é feita", async () => {
    const id = await confirmada(cena, a);

    await matarNoPonto("antes-de-chamar");

    expect(await situacao(id)).toBe("executing");
    // A posse é maior que o prazo da prova: a primeira conferência já decide.
    await outroExecutorDepoisDaPosse(id, "executing");
    expect(await detalhe(a, id)).toMatchObject({ status: "proposed", reason: "not_applied" });
    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
  });

  it("durante a chamada, com o efeito gravado: a conferência encontra", async () => {
    const id = await confirmada(cena, a);

    await matarNaChamada();

    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
    await outroExecutorDepoisDaPosse(id, "executing");
    expect(await situacao(id)).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
  });

  it("durante a chamada, sem efeito: só volta a proposta depois da prova", async () => {
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await confirmada(cena, a);

    await matarNaChamada();

    await outroExecutorDepoisDaPosse(id, "executing");
    expect(await situacao(id)).toBe("proposed");
    expect(cena.simulador.conferencias).toHaveLength(1);
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0 });
  });

  it("depois da resposta e antes de registrar: confere, sem chamar de novo", async () => {
    const id = await confirmada(cena, a);

    await matarNoPonto("depois-da-resposta");

    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
    await outroExecutorDepoisDaPosse(id, "executing");
    expect(await situacao(id)).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
  });

  it("no meio do registro do desfecho: o registro se desfaz, e a conferência resolve", async () => {
    const id = await confirmada(cena, a);

    await matarGravando("done");

    expect(await situacao(id)).toBe("executing");
    await outroExecutorDepoisDaPosse(id, "executing");
    expect(await situacao(id)).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
  });

  it("o filho, sem ser morto, executa e conclui", async () => {
    const id = await confirmada(cena, a);

    const [codigo] = await once(iniciar("nenhum"), "exit");

    expect(codigo).toBe(0);
    expect(await situacao(id)).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
  });
});
