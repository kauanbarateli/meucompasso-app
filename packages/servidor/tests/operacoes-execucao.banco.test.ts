/**
 * Execução e conferência pela fila, com cada resposta do simulador. Em todos os casos o teste
 * conta as chamadas e as gravações na origem: é por elas que um reenvio aparece.
 */
import { setTimeout as pausa } from "node:timers/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { armazemEmMemoria } from "../../sync/memoria.ts";
import { criarMotor, type Transporte } from "../../sync/motor.ts";
import type { Pessoa } from "../../testes/ambiente.ts";
import { criarOperacoes } from "../operacoes.ts";
import { criarExecutor } from "../trabalhos.ts";
import {
  abrirOperacoes,
  type Cena,
  CONTEUDO,
  confirmada,
  confirmar,
  detalhe,
  envelopeDeConfirmacao,
  mudarSituacao,
  propor,
  renovar,
} from "./operacoes-apoio.ts";

const SEGUNDO = 1_000;
const MINUTO = 60 * SEGUNDO;
const PRAZO_DA_CHAMADA = 300;

let cena: Cena;
let a: Pessoa;
beforeAll(async () => {
  cena = await abrirOperacoes({ prazoDaChamadaMs: PRAZO_DA_CHAMADA });
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador();
});
afterAll(() => cena?.ambiente.fechar());

const na = () => ({
  chamadas: cena.simulador.chamadas.length,
  gravacoes: cena.simulador.gravacoes.length,
  conferencias: cena.simulador.conferencias.length,
});

const avancar = async (ms: number) => {
  cena.ambiente.relogio.avancar(ms);
  await cena.executar();
};

const pendentes = async () =>
  (await cena.ambiente.comoAdmin("SELECT 1 FROM jobs WHERE status IN ('pending', 'running')"))
    .length;

/** Uma promessa que o teste resolve quando quiser. */
function portao() {
  let abrir = () => {};
  const esperar = new Promise<void>((pronto) => {
    abrir = pronto;
  });
  return { esperar, abrir };
}

const ate = async (condicao: () => boolean) => {
  while (!condicao()) await pausa(5);
};

describe("o provedor responde", () => {
  it("feito: conclui com uma chamada, e o texto sai do banco", async () => {
    const id = await confirmada(cena, a);

    await cena.executar();

    expect(await detalhe(a, id)).toMatchObject({
      status: "done",
      content: null,
      finished_at: cena.ambiente.relogio.agora(),
    });
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1, conferencias: 0 });
    expect(cena.simulador.chamadas[0]).toMatchObject({
      alvo: CONTEUDO.target,
      mudancas: [{ campo: "Status", antes: "Aberta", depois: "Concluída" }],
      titular: a.titular,
      versaoObservada: "1",
    });
  });

  it("falha comprovada antes de enviar é recusada sem conferência ou repetição", async () => {
    cena.simulador.programar("nao_enviado");
    const id = await confirmada(cena, a);
    await cena.executar();
    await avancar(24 * 60 * MINUTO);
    expect(await detalhe(a, id)).toMatchObject({
      status: "refused",
      reason: "attachment_unavailable",
    });
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 0 });
  });

  it("sem permissão: recusada, sem gravar e sem tentar de novo", async () => {
    cena.simulador.programar("sem_permissao");
    const id = await confirmada(cena, a);

    await cena.executar();
    await avancar(24 * 60 * MINUTO);

    expect(await detalhe(a, id)).toMatchObject({ status: "refused", reason: "no_permission" });
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 0 });
  });

  it("limite de uso: volta a proposta e não sai sozinha depois", async () => {
    cena.simulador.programar("limite_de_uso");
    const id = await confirmada(cena, a);

    await cena.executar();
    await avancar(24 * 60 * MINUTO);

    expect(await detalhe(a, id)).toMatchObject({ status: "proposed", reason: "rate_limited" });
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 0 });
  });

  it("versão que mudou na origem: mostra o que mudou e pede outra decisão", async () => {
    const conta = cena.ambiente.novoId();
    const id = await propor(cena, a, { conta });
    const vistoAntes = await detalhe(a, id);
    // Outra pessoa altera a tarefa com a janela aberta.
    cena.simulador.mudar(conta, CONTEUDO.target, { Status: "Em revisão" });
    await confirmar(a, id, vistoAntes);

    await cena.executar();

    const depois = await detalhe(a, id);
    expect(depois).toMatchObject({
      status: "proposed",
      reason: "version_changed",
      expired: false,
      content: {
        observed_version: "2",
        changes: [
          { field: "Status", before: "Em revisão", after: "Concluída", previous: "Aberta" },
        ],
      },
    });
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 0 });
    // A decisão de antes não vale para o que mudou.
    const repetida = await confirmar(a, id, { ...depois, seal: vistoAntes.seal });
    expect(repetida.corpo.receipt.result).toBe("conflict");

    await confirmar(a, id);
    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("done");
    expect(na()).toEqual({ chamadas: 2, gravacoes: 1, conferencias: 0 });
  });
});

describe("o banco recusa a gravação da resposta", () => {
  it("sem vaga no pool, grava de novo sem chamar o provedor outra vez", async () => {
    const id = await confirmada(cena, a);
    const { ambiente, simulador } = cena;
    let recusas = 0;
    const operacoes = criarOperacoes({
      banco: {
        async comoPessoa(titular, trabalho) {
          // Depois de o provedor responder, a primeira gravação não acha conexão.
          if (simulador.chamadas.length && !recusas++)
            throw Object.assign(new Error("timeout exceeded when trying to connect"), {
              code: "53300",
            });
          return ambiente.banco.comoPessoa(titular, trabalho);
        },
      },
      conectores: [simulador],
      chave: "chave-de-teste",
      ids: { novo: () => ambiente.novoId() },
      relogio: async () => ambiente.relogio.agora(),
    });

    await criarExecutor({ ...ambiente.fontes, modulos: [operacoes.modulo] }).executar();

    expect(recusas).toBeGreaterThan(1);
    expect(na()).toMatchObject({ chamadas: 1, gravacoes: 1 });
    expect(await detalhe(a, id)).toMatchObject({ status: "done" });
  });
});

describe("a resposta se perde", () => {
  it("gravou e não respondeu: a conferência encontra, e há uma alteração só", async () => {
    cena.simulador.programar("grava_sem_responder");
    const id = await confirmada(cena, a);

    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1, conferencias: 1 });
    expect(await pendentes()).toBe(0);
  });

  it("não gravou: 'nada mudou' só vale depois do prazo de gravação do conector", async () => {
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await confirmada(cena, a);

    await cena.executar();
    // A primeira conferência não achou, mas é cedo para isso provar alguma coisa. Aos 60 s,
    // também: somam-se o início, a chamada e o prazo do conector.
    expect((await detalhe(a, id)).status).toBe("uncertain");
    await avancar(MINUTO);
    expect((await detalhe(a, id)).status).toBe("uncertain");
    await avancar(5 * MINUTO);

    expect(await detalhe(a, id)).toMatchObject({ status: "proposed", reason: "not_applied" });
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 3 });

    await confirmar(a, id);
    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("done");
    expect(na()).toMatchObject({ chamadas: 2, gravacoes: 1 });
  });

  it("gravação tardia: a conferência feita antes dela não devolve a proposta", async () => {
    cena.simulador.programar("grava_tarde");
    const id = await confirmada(cena, a);
    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("uncertain");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 1 });

    // A origem grava no fim do prazo que declarou.
    cena.simulador.gravarAtrasadas();
    await avancar(MINUTO);

    expect((await detalhe(a, id)).status).toBe("done");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1, conferencias: 2 });
  });

  it("vale o momento em que a conferência foi feita, não o em que foi registrada", async () => {
    cena.novoSimulador({ gravaAteMs: 90 * SEGUNDO });
    cena.simulador.programar("nao_grava_sem_responder");
    const resposta = portao();
    cena.simulador.programarConferencia("confere", { esperar: resposta.esperar });
    const id = await confirmada(cena, a);
    await cena.executar();

    // Feita aos 60 s, dentro do prazo; a resposta só chega depois dele.
    cena.ambiente.relogio.avancar(MINUTO);
    const passo = cena.executar();
    await ate(() => cena.simulador.conferencias.length === 2);
    cena.ambiente.relogio.avancar(2 * MINUTO);
    resposta.abrir();
    await passo;

    expect((await detalhe(a, id)).status).toBe("uncertain");
  });

  it("provedor lento: quem desiste de esperar não chama de novo, e confere", async () => {
    const lento = portao();
    cena.simulador.programar({ esperar: lento.esperar });
    const id = await confirmada(cena, a);

    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("uncertain");
    lento.abrir();
    await ate(() => cena.simulador.gravacoes.length === 1);
    await avancar(MINUTO);

    expect((await detalhe(a, id)).status).toBe("done");
    expect(na()).toMatchObject({ chamadas: 1, gravacoes: 1 });
  });
});

describe("o que a tela pode dizer sobre uma incerta", () => {
  it("'conferindo' só enquanto uma conferência roda de verdade", async () => {
    const resposta = portao();
    cena.simulador.programar("grava_sem_responder");
    cena.simulador.programarConferencia("nao_sabe", { esperar: resposta.esperar });
    const id = await confirmada(cena, a);
    await cena.executar();

    // Entre uma tentativa e outra: vai conferir de novo, e nada está rodando.
    expect(await detalhe(a, id)).toMatchObject({ status: "uncertain", checking: false });

    cena.ambiente.relogio.avancar(MINUTO);
    const passo = cena.executar();
    await ate(() => cena.simulador.conferencias.length === 2);
    const durante = await detalhe(a, id);
    resposta.abrir();
    await passo;

    expect(durante).toMatchObject({ status: "uncertain", checking: true });
    expect(await detalhe(a, id)).toMatchObject({ status: "done", checking: false });
  });
});

describe("a conferência não prova nada", () => {
  it("tenta cinco vezes, cada vez mais espaçado, e deixa a conferir à mão", async () => {
    cena.simulador.programar("grava_sem_responder");
    cena.simulador.programarConferencia("nao_sabe", "falha", "nao_sabe", "nao_sabe", "nao_sabe");
    const id = await confirmada(cena, a);

    await cena.executar();
    for (const [minutos, conferencias] of [
      [1, 2],
      [5, 3],
      [15, 4],
    ] as const) {
      await avancar(minutos * MINUTO - 1);
      expect(na().conferencias).toBe(conferencias - 1);
      await avancar(1);
      expect(na().conferencias).toBe(conferencias);
      expect((await detalhe(a, id)).status).toBe("uncertain");
    }
    await avancar(60 * MINUTO);

    expect(await detalhe(a, id)).toMatchObject({ status: "manual_review" });
    // Parado, nada mais consulta a origem nem o banco.
    expect(await pendentes()).toBe(0);
    await avancar(24 * 60 * MINUTO);
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1, conferencias: 5 });
  });

  it("sem prazo de gravação declarado, a ausência nunca prova", async () => {
    cena.novoSimulador({ gravaAteMs: null });
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await confirmada(cena, a);

    await cena.executar();
    for (const minutos of [1, 5, 15, 60]) await avancar(minutos * MINUTO);

    expect((await detalhe(a, id)).status).toBe("manual_review");
    expect(na()).toEqual({ chamadas: 1, gravacoes: 0, conferencias: 5 });
  });

  it("prazo de gravação maior que as esperas: a última conferência espera por ele", async () => {
    cena.novoSimulador({ gravaAteMs: 3 * 60 * MINUTO });
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await confirmada(cena, a);

    await cena.executar();
    for (const minutos of [1, 5, 15]) await avancar(minutos * MINUTO);
    // 21 minutos depois, a espera normal seria de 60; falta mais que isso para o prazo, que
    // soma os 10 s de início e o tempo da chamada.
    await avancar(159 * MINUTO + 10 * SEGUNDO + PRAZO_DA_CHAMADA);
    expect(na().conferencias).toBe(4);
    expect((await detalhe(a, id)).status).toBe("uncertain");
    await avancar(1);

    expect((await detalhe(a, id)).status).toBe("proposed");
    expect(na().conferencias).toBe(5);
  });

  async function aConferirAMao() {
    cena.simulador.programar("grava_sem_responder");
    cena.simulador.programarConferencia("nao_sabe", "nao_sabe", "nao_sabe", "nao_sabe", "nao_sabe");
    const id = await confirmada(cena, a);
    await cena.executar();
    for (const minutos of [1, 5, 15, 60]) await avancar(minutos * MINUTO);
    return id;
  }

  it("só a pessoa encerra", async () => {
    const id = await aConferirAMao();
    await mudarSituacao(a, id, "encerrarOperacao", "done");

    expect(await detalhe(a, id)).toMatchObject({
      status: "done",
      reason: "closed_by_person",
      content: null,
    });
    expect(na()).toMatchObject({ chamadas: 1 });
  });

  it("ou propõe de novo, e a saída pede outra confirmação", async () => {
    const id = await aConferirAMao();

    await mudarSituacao(a, id, "reproporOperacao", "proposed");
    await cena.executar();

    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      reason: "proposed_again",
      content: CONTEUDO,
    });
    expect(na()).toMatchObject({ chamadas: 1 });
  });
});

describe("o que não chama o provedor", () => {
  it("cancelar", async () => {
    const id = await propor(cena, a);
    await mudarSituacao(a, id, "cancelarOperacao", "canceled");

    await cena.executar();

    expect(na()).toEqual({ chamadas: 0, gravacoes: 0, conferencias: 0 });
  });

  it("fila atrasada não executa confirmação vencida", async () => {
    const id = await confirmada(cena, a);

    await avancar(10 * MINUTO + 1);

    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      reason: "confirmation_expired",
      expired: true,
    });
    expect(na()).toMatchObject({ chamadas: 0 });

    await renovar(a, id);
    await confirmar(a, id);
    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("done");
  });

  it("no último instante da validade, executa", async () => {
    const id = await confirmada(cena, a);

    await avancar(10 * MINUTO);

    expect((await detalhe(a, id)).status).toBe("done");
  });
});

describe("uma execução por proposta", () => {
  it("dois executores ao mesmo tempo fazem uma chamada", async () => {
    const lento = portao();
    cena.simulador.programar({ esperar: lento.esperar });
    const id = await confirmada(cena, a);

    const passos = [cena.executar(), cena.executar()];
    await ate(() => cena.simulador.chamadas.length === 1);
    lento.abrir();
    await Promise.all(passos);

    expect((await detalhe(a, id)).status).toBe("done");
    expect(na()).toMatchObject({ chamadas: 1, gravacoes: 1 });
  });

  it("nenhuma transação fica aberta durante a chamada", async () => {
    const lento = portao();
    cena.simulador.programar({ esperar: lento.esperar });
    const id = await confirmada(cena, a);

    const passo = cena.executar();
    await ate(() => cena.simulador.chamadas.length === 1);
    const abertas = await cena.ambiente.comoAdmin(
      `SELECT state, query FROM pg_stat_activity
       WHERE datname = current_database() AND pid <> pg_backend_pid()
         AND xact_start IS NOT NULL`,
    );
    const [linha] = await cena.ambiente.comoAdmin<{ status: string }>(
      "SELECT status FROM external_operations WHERE id = $1",
      [id],
    );
    lento.abrir();
    await passo;

    expect(abertas).toEqual([]);
    expect(linha?.status).toBe("executing");
  });
});

describe("sem internet", () => {
  it("o motor sem internet não tem como guardar a confirmação para depois", async () => {
    const id = await propor(cena, a);
    const enviados: unknown[] = [];
    let semRede = true;
    const transporte: Transporte = {
      titular: a.titular,
      async enviar(pedido) {
        if (semRede) throw new Error("sem rede");
        enviados.push(pedido);
        return { contract: "sync/v1", request_id: id, status: "ok", receipts: [] } as never;
      },
      receber: () => Promise.reject(new Error("sem rede")),
    };
    const motor = criarMotor({
      armazem: armazemEmMemoria(a.titular),
      transporte,
      relogio: cena.ambiente.relogio,
      ids: { novo: cena.ambiente.novoId },
      // O que o Mac sabe fazer sem internet. Nenhum comando de operação externa entra aqui.
      catalogo: { editarTarefa: { type: "tarefa", acao: "editar" } },
    });

    for (const command of Object.keys(cena.operacoes.modulo.comandos)) {
      await expect(
        motor.registrar({ command, entityId: id, changes: {}, visto: {} as never }),
      ).rejects.toThrow("Comando desconhecido.");
    }
    semRede = false;
    await motor.sincronizar().catch(() => {});
    await cena.executar();

    expect(enviados).toEqual([]);
    expect((await detalhe(a, id)).status).toBe("proposed");
    expect(na()).toMatchObject({ chamadas: 0 });
  });

  it("confirmação que chega depois da validade, presa no caminho, não vale", async () => {
    const id = await propor(cena, a);
    const presa = envelopeDeConfirmacao(a, id, await detalhe(a, id));
    cena.ambiente.relogio.avancar(10 * MINUTO + 1);

    const resposta = await a.enviar(presa);
    await cena.executar();

    expect(resposta.corpo.receipt.result).toBe("conflict");
    expect(na()).toMatchObject({ chamadas: 0 });
  });
});
