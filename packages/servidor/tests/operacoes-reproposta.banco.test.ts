/** Enquanto o provedor ainda pode concluir o que saiu, nada volta a proposta. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { criarExecutor, falhas, reprocessar } from "../trabalhos.ts";
import {
  abrirOperacoes,
  type Cena,
  CONTEUDO,
  confirmada,
  detalhe,
  mudarSituacao,
} from "./operacoes-apoio.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
/** O relógio de teste parte das 14:00 em UTC, 11:00 para a pessoa. */
const ENVIADA = "2026-03-16T14:00:00.000Z";
/** Prazo de início, tempo da chamada e prazo do conector. */
const SOMA = 10_000 + 30_000 + 3 * HORA;
const AINDA_PODE = "O Simulador ainda pode concluir esta ação.";

let cena: Cena;
let a: Pessoa;
beforeAll(async () => {
  cena = await abrirOperacoes();
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador({ gravaAteMs: 3 * HORA });
});
afterAll(async () => {
  await cena?.ambiente.fechar();
});

async function avancar(ms: number) {
  cena.ambiente.relogio.avancar(ms);
  await cena.executar();
}

/** Ir até um instante, contado do envio. */
const irAte = (desdeOEnvio: number) =>
  cena.ambiente.relogio.avancar(
    Date.parse(ENVIADA) + desdeOEnvio - Date.parse(cena.ambiente.relogio.agora()),
  );

/** Cinco consultas sem resposta: a conferir à mão com a primeira chamada ainda por gravar. */
async function aConferirCedo(outros: Parameters<typeof confirmada>[2] = {}) {
  irAte(0);
  cena.simulador.programar("grava_tarde");
  cena.simulador.programarConferencia("falha", "falha", "falha", "falha", "falha");
  const id = await confirmada(cena, a, outros);
  await cena.executar();
  for (const minutos of [1, 5, 15, 60]) await avancar(minutos * MINUTO);
  expect((await detalhe(a, id)).status).toBe("manual_review");
  return id;
}

const repropor = (id: string) => mudarSituacao(a, id, "reproporOperacao", "proposed");

describe("propor de novo", () => {
  it("antes da soma, é recusado com código próprio e a hora a partir da qual pode", async () => {
    const id = await aConferirCedo();

    const resposta = await repropor(id);

    expect(resposta.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "ainda_pode_concluir",
      // 14:00:40 na parede: arredonda para o minuto seguinte, nunca para antes.
      message: `${AINDA_PODE} Você poderá propor de novo a partir das 14:01.`,
    });
    expect(await detalhe(a, id)).toMatchObject({
      status: "manual_review",
      can_repropose: false,
      repropose_from: new Date(Date.parse(ENVIADA) + SOMA + 1).toISOString(),
    });
  });

  it("o serviço é chamado pelo nome, com o artigo dele", async () => {
    const id = await aConferirCedo({
      conteudo: { ...CONTEUDO, service: "Agenda", service_article: "a" },
    });

    expect((await repropor(id)).corpo.receipt?.message).toBe(
      "A Agenda ainda pode concluir esta ação. Você poderá propor de novo a partir das 14:01.",
    );
  });

  it("no fim da soma ainda não; passada a soma, sem prova nenhuma, pode", async () => {
    const id = await aConferirCedo();

    irAte(SOMA);
    expect((await repropor(id)).corpo.receipt?.result).toBe("rejected");
    irAte(SOMA + 1);
    expect(await detalhe(a, id)).toMatchObject({ can_repropose: true, repropose_from: null });
    expect((await repropor(id)).corpo.receipt?.result).toBe("applied");

    expect(await detalhe(a, id)).toMatchObject({ status: "proposed", reason: "proposed_again" });
  });

  it("encerrar continua livre, porque não envia nada", async () => {
    const id = await aConferirCedo();

    const resposta = await mudarSituacao(a, id, "encerrarOperacao", "done");

    expect(resposta.corpo.receipt?.result).toBe("applied");
    expect(cena.simulador.chamadas).toHaveLength(1);
  });

  it("sem prazo declarado pelo conector, não há hora: a soma nunca passa", async () => {
    cena.novoSimulador({ gravaAteMs: null });
    const id = await aConferirCedo();
    cena.ambiente.relogio.avancar(72 * HORA);

    expect((await repropor(id)).corpo.receipt).toMatchObject({
      result: "rejected",
      code: "ainda_pode_concluir",
      message: AINDA_PODE,
    });
    expect(await detalhe(a, id)).toMatchObject({ can_repropose: false, repropose_from: null });
    expect((await mudarSituacao(a, id, "encerrarOperacao", "done")).corpo.receipt?.result).toBe(
      "applied",
    );
  });
});

/** "Em andamento" gravado e o trabalho morto, sem ninguém ter registrado o desfecho. */
async function largadaEmAndamento() {
  irAte(0);
  const id = await confirmada(cena, a);
  await cena.ambiente.comoAdmin(
    `UPDATE external_operations
     SET status = 'executing', called_at = $2, claim_until = $2, effect_until = $3 WHERE id = $1`,
    [id, ENVIADA, new Date(Date.parse(ENVIADA) + SOMA).toISOString()],
  );
  await cena.ambiente.comoAdmin(
    "UPDATE jobs SET status = 'failed', attempts = 8, finished_at = $2 WHERE entity_id = $1",
    [id, ENVIADA],
  );
  return id;
}

describe("os outros caminhos de volta a proposta respeitam a soma", () => {
  it("o que só aparece a conferir, ainda gravado em andamento, também é recusado", async () => {
    const id = await largadaEmAndamento();

    expect((await repropor(id)).corpo.receipt?.code).toBe("ainda_pode_concluir");
    expect((await detalhe(a, id)).status).toBe("manual_review");
  });

  it("reprocessar o trabalho não devolve a proposta: só confere", async () => {
    const id = await largadaEmAndamento();
    const [falha] = await falhas(cena.ambiente.banco);

    expect(await reprocessar(cena.ambiente.banco, falha?.numero as string)).toBe(true);
    await cena.executar();
    await avancar(MINUTO);

    expect((await detalhe(a, id)).status).toBe("uncertain");
    expect(cena.simulador.chamadas).toHaveLength(0);
  });

  it("cancelar e a limpeza não tiram de a conferir", async () => {
    const id = await aConferirCedo();

    const cancelar = await mudarSituacao(a, id, "cancelarOperacao", "canceled");
    cena.ambiente.relogio.avancar(32 * 24 * HORA);
    await criarExecutor(cena.ambiente.fontes).limpar();

    expect(cancelar.status).toBe(400);
    expect((await detalhe(a, id)).status).toBe("manual_review");
  });
});
