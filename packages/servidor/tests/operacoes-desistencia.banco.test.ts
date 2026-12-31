/**
 * Quando a fila desiste do trabalho, ninguém mais vai conferir: a operação não pode ficar parada
 * dizendo que está conferindo.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { criarExecutor } from "../trabalhos.ts";
import {
  abrirOperacoes,
  type Cena,
  confirmada,
  confirmar,
  detalhe,
  mudarSituacao,
  renovar,
  trabalhosDe,
} from "./operacoes-apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
const TENTATIVAS = 8;

let cena: Cena;
let a: Pessoa;
beforeAll(async () => {
  cena = await abrirOperacoes();
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador();
});
afterEach(async () => {
  await cena.ambiente.comoAdmin(
    "DROP TRIGGER IF EXISTS quebrar ON external_operations; DROP FUNCTION IF EXISTS quebrar",
  );
});
afterAll(async () => {
  await cena?.ambiente.fechar();
});

/** O banco recusa as gravações que casarem, e o trabalho falha como falharia de verdade. */
const quebrar = (quando: string) =>
  cena.ambiente.comoAdmin(`
    CREATE FUNCTION quebrar() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'quebrado de propósito'; END $$;
    CREATE TRIGGER quebrar BEFORE UPDATE ON external_operations
      FOR EACH ROW WHEN (${quando}) EXECUTE FUNCTION quebrar();
  `);

/** O que está gravado, sem passar pela leitura da operação. */
const gravada = async (id: string) =>
  (
    await cena.ambiente.comoAdmin<{ status: string }>(
      "SELECT status FROM external_operations WHERE id = $1",
      [id],
    )
  )[0]?.status;

const situacoesDosTrabalhos = async (id: string) =>
  (await trabalhosDe(cena, id)).map((trabalho) => trabalho.status);

async function tentar(vezes: number) {
  for (let vez = 0; vez < vezes; vez++) {
    cena.ambiente.relogio.avancar(DIA);
    await cena.executar();
  }
}

const historico = async () =>
  (await a.consulta("historicoDeOperacoes", {})).corpo.data.operacoes.map(
    (operacao: { status: string }) => operacao.status,
  );

/** Uma incerta cuja conferência passa a falhar em todas as tentativas. */
async function incertaQueNaoConfere() {
  cena.simulador.programar("grava_sem_responder");
  cena.simulador.programarConferencia("nao_sabe");
  const id = await confirmada(cena, a);
  await cena.executar();
  await quebrar("NEW.status = 'uncertain' AND NEW.claim_until IS NOT NULL");
  return id;
}

describe("a fila desiste", () => {
  it("na oitava tentativa da conferência, fica a conferir à mão", async () => {
    const id = await incertaQueNaoConfere();

    await tentar(TENTATIVAS - 1);
    expect(await gravada(id)).toBe("uncertain");

    await tentar(1);
    expect(await gravada(id)).toBe("manual_review");
    expect((await situacoesDosTrabalhos(id)).at(-1)).toBe("failed");
    expect(await detalhe(a, id)).toMatchObject({ status: "manual_review", checking: false });
    const fim = await mudarSituacao(a, id, "encerrarOperacao", "done");
    expect(fim.corpo.receipt.result).toBe("applied");
    expect(cena.simulador.chamadas).toHaveLength(1);
  });

  it("a confirmada que a fila nunca levou volta a proposta: nada saiu", async () => {
    const id = await confirmada(cena, a, { provedor: "sem-conector" });

    await tentar(TENTATIVAS);

    expect(await gravada(id)).toBe("proposed");
    // Passaram dias na fila: confere de novo antes de confirmar.
    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      reason: "not_applied",
      expired: true,
      confirmed_at: null,
    });
    expect(cena.simulador.chamadas).toHaveLength(0);
  });

  it("o salto e a desistência valem juntos; se o salto falha, a leitura reconhece", async () => {
    cena.simulador.programar("grava_sem_responder");
    cena.simulador.programarConferencia("nao_sabe");
    const id = await confirmada(cena, a);
    await cena.executar();
    await quebrar(
      "NEW.status = 'manual_review' OR (NEW.status = 'uncertain' AND NEW.claim_until IS NOT NULL)",
    );

    await tentar(TENTATIVAS);

    // Nada da transação ficou: o trabalho não foi marcado, e a operação não saltou.
    expect((await situacoesDosTrabalhos(id)).at(-1)).toBe("running");
    expect(await gravada(id)).toBe("uncertain");
    // A posse venceu sem tentativa sobrando: a pessoa já vê o estado certo.
    cena.ambiente.relogio.avancar(DIA);
    expect((await detalhe(a, id)).status).toBe("manual_review");
  });
});

/**
 * Deixa a operação e o trabalho como um processo morto deixaria. `confirmed`: a fila nunca levou.
 * `executing`: o "em andamento" foi gravado, e a chamada pode ter começado.
 */
async function largada(
  estado: "confirmed" | "executing",
  situacao: string,
  tentativas: number,
  posse: number | null,
) {
  const id = await confirmada(cena, a);
  const agora = Date.parse(cena.ambiente.relogio.agora());
  if (estado === "executing") {
    await cena.ambiente.comoAdmin(
      `UPDATE external_operations
       SET status = 'executing', called_at = $2, claim_until = $3, effect_until = $4
       WHERE id = $1`,
      [
        id,
        new Date(agora).toISOString(),
        new Date(agora - 1).toISOString(),
        // Os 10 s de início, os 30 s da chamada e os 60 s do simulador.
        new Date(agora + 100_000).toISOString(),
      ],
    );
  }
  await cena.ambiente.comoAdmin(
    "UPDATE jobs SET status = $2, attempts = $3, lease_until = $4 WHERE entity_id = $1",
    [id, situacao, tentativas, posse === null ? null : new Date(agora + posse).toISOString()],
  );
  return id;
}

/** O que a fila ainda pode levar, e o que ela já largou. */
const TRABALHOS = [
  ["à espera de nova tentativa", "pending", 3, null, "viva"],
  ["posse vencida, com tentativa sobrando", "running", TENTATIVAS - 1, -1, "viva"],
  ["última tentativa em curso", "running", TENTATIVAS, MINUTO, "viva"],
  ["posse vencida na última tentativa", "running", TENTATIVAS, -1, "largada"],
  ["falha definitiva sem o salto", "failed", TENTATIVAS, null, "largada"],
  ["trabalho cancelado", "canceled", 1, null, "largada"],
] as const;

describe.each([
  ["confirmed", "proposed"],
  ["executing", "manual_review"],
] as const)("o trabalho morre sem registrar, com %s gravado", (estado, largadaVira) => {
  it.each(TRABALHOS)("%s", async (_caso, situacao, tentativas, posse, fila) => {
    const id = await largada(estado, situacao, tentativas, posse);
    const esperada = fila === "viva" ? estado : largadaVira;

    expect((await detalhe(a, id)).status).toBe(esperada);
    expect(await historico()).toEqual([esperada]);
  });

  it("sem trabalho nenhum, como depois da limpeza, também reconhece", async () => {
    const id = await largada(estado, "failed", TENTATIVAS, null);
    await cena.ambiente.comoAdmin("DELETE FROM jobs WHERE entity_id = $1", [id]);

    expect((await detalhe(a, id)).status).toBe(largadaVira);
  });
});

describe("confirmada que a fila largou: provado que nada saiu", () => {
  it("a leitura diz que nada mudou e pede outra conferência", async () => {
    const id = await largada("confirmed", "failed", TENTATIVAS, null);

    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      reason: "not_applied",
      expired: true,
      seal: null,
      confirmed_at: null,
      channel: null,
    });
  });

  it("conferir de novo grava a volta, e a confirmação nova sai uma vez", async () => {
    const id = await largada("confirmed", "running", TENTATIVAS, -1);

    expect((await renovar(a, id)).corpo.receipt.result).toBe("applied");
    expect(await gravada(id)).toBe("proposed");
    expect((await confirmar(a, id)).corpo.receipt.result).toBe("applied");
    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("done");
    expect(cena.simulador.chamadas).toHaveLength(1);
  });

  it("cancelar também vale, sem chamar", async () => {
    const id = await largada("confirmed", "failed", TENTATIVAS, null);

    const fim = await mudarSituacao(a, id, "cancelarOperacao", "canceled");

    expect(fim.corpo.receipt.result).toBe("applied");
    expect(await gravada(id)).toBe("canceled");
    expect(cena.simulador.chamadas).toHaveLength(0);
  });

  it("esquecida por mais de 30 dias, a limpeza cancela como as outras propostas", async () => {
    const id = await largada("confirmed", "failed", TENTATIVAS, null);
    cena.ambiente.relogio.avancar(40 * DIA);

    await criarExecutor(cena.ambiente.fontes).limpar();

    expect(await gravada(id)).toBe("canceled");
  });
});

describe("em andamento que a fila largou: pode ter saído", () => {
  it("a pessoa encerra, e o que se grava é o caminho do diagrama", async () => {
    const id = await largada("executing", "failed", TENTATIVAS, null);

    const fim = await mudarSituacao(a, id, "encerrarOperacao", "done");

    expect(fim.corpo.receipt.result).toBe("applied");
    expect(await gravada(id)).toBe("done");
  });

  it("ou propõe de novo, confirma, e sai uma vez", async () => {
    const id = await largada("executing", "running", TENTATIVAS, -1);
    // A chamada pode ter começado: só passado o prazo em que o provedor ainda a concluiria.
    cena.ambiente.relogio.avancar(2 * MINUTO);

    const volta = await mudarSituacao(a, id, "reproporOperacao", "proposed");
    expect(volta.corpo.receipt.result).toBe("applied");
    expect((await confirmar(a, id)).corpo.receipt.result).toBe("applied");
    await cena.executar();

    expect((await detalhe(a, id)).status).toBe("done");
    expect(cena.simulador.chamadas).toHaveLength(1);
  });
});
