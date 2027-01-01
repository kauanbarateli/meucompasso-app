/**
 * Pelo ponto da API: a confirmação presa ao conteúdo, a validade, o isolamento entre contas, o
 * que sobra no histórico, a exportação, a exclusão e a limpeza por prazo.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { criarOperacoes } from "../operacoes.ts";
import { criarExecutor } from "../trabalhos.ts";
import {
  abrirOperacoes,
  type Cena,
  CONTEUDO,
  confirmar,
  detalhe,
  envelopeDeConfirmacao,
  mudarSituacao,
  propor,
  renovar,
  trabalhosDe,
} from "./operacoes-apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;

let cena: Cena;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  cena = await abrirOperacoes();
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  b = await cena.ambiente.pessoa();
});
afterAll(() => cena?.ambiente.fechar());

const situacao = async (id: string, pessoa = a) => (await detalhe(pessoa, id)).status;

/** O pedido foi aceito pelo caminho dos comandos e nada mudou na operação. */
const conflito = (...campos: string[]) =>
  expect.objectContaining({
    status: 200,
    corpo: expect.objectContaining({
      receipt: expect.objectContaining({
        result: "conflict",
        conflicts: campos.map((field) => expect.objectContaining({ field })),
      }),
    }),
  });

describe("proposta e confirmação", () => {
  it("mostra conta, destino, antes, depois e a consequência, com o resumo do servidor", async () => {
    const id = await propor(cena, a);

    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      content: CONTEUDO,
      expired: false,
      expires_at: new Date(Date.parse(cena.ambiente.relogio.agora()) + 10 * MINUTO).toISOString(),
      seal: expect.stringMatching(/^[\w-]{43}$/),
      channel: null,
    });
  });

  it("confirmar prende a confirmação e deixa um trabalho para a conta conectada", async () => {
    const conta = cena.ambiente.novoId();
    const id = await propor(cena, a, { conta });

    const resposta = await confirmar(a, id);

    expect(resposta.corpo.receipt.result).toBe("applied");
    expect(await detalhe(a, id)).toMatchObject({ status: "confirmed", channel: "web", seal: null });
    expect(await trabalhosDe(cena, id)).toEqual([{ status: "pending", connection_id: conta }]);
  });

  it("a mesma confirmação, reenviada, devolve o mesmo recibo e não repete", async () => {
    const id = await propor(cena, a);
    const envelope = envelopeDeConfirmacao(a, id, await detalhe(a, id));

    const primeira = await a.enviar(envelope);
    const segunda = await a.enviar(envelope);

    expect(segunda.corpo.receipt).toEqual(primeira.corpo.receipt);
    expect(await trabalhosDe(cena, id)).toHaveLength(1);
  });

  it("confirmar de novo, com outra operação, é conflito", async () => {
    const id = await propor(cena, a);
    const visto = await detalhe(a, id);
    await confirmar(a, id, visto);

    const outra = await confirmar(a, id, visto);

    expect(outra).toEqual(conflito("seal"));
    expect(await trabalhosDe(cena, id)).toHaveLength(1);
  });

  it("o resumo de uma operação não confirma outra, mesmo com o conteúdo igual", async () => {
    const conta = cena.ambiente.novoId();
    const primeira = await propor(cena, a, { conta });
    const segunda = await propor(cena, a, { conta });
    const vistoDaPrimeira = await detalhe(a, primeira);

    const resposta = await confirmar(a, segunda, {
      version: (await detalhe(a, segunda)).version,
      seal: vistoDaPrimeira.seal,
    });

    expect(resposta).toEqual(conflito("seal"));
    expect(await situacao(segunda)).toBe("proposed");
    expect(await trabalhosDe(cena, segunda)).toEqual([]);
  });

  it("mudou uma vírgula, a confirmação do que se via antes não vale", async () => {
    const id = await propor(cena, a);
    const visto = await detalhe(a, id);
    await cena.ambiente.comoAdmin(
      `UPDATE external_operations
       SET content = jsonb_set(content, '{consequence}', '"Quem acompanha a tarefa é avisado"')
       WHERE id = $1`,
      [id],
    );

    const resposta = await confirmar(a, id, visto);

    expect(resposta).toEqual(conflito("seal"));
    expect(await situacao(id)).toBe("proposed");
  });

  it("um valor novo forjado não passa: o servidor compara com o que ele calculou", async () => {
    const id = await propor(cena, a);
    const { version, seal } = await detalhe(a, id);

    const resposta = await a.comando("confirmarOperacao", {
      entity_id: id,
      observed_version: version,
      changes: {
        status: { seen: "proposed", next: "confirmed" },
        seal: { seen: seal, next: "forjado" },
        expired: { seen: false, next: false },
      },
    });

    expect(resposta.corpo.error.code).toBe("invalido");
    expect(await situacao(id)).toBe("proposed");
    expect(await trabalhosDe(cena, id)).toEqual([]);
  });

  it.each(["assistente", "agente", "timbro"] as const)("o canal %s não confirma", async (canal) => {
    const id = await propor(cena, a);
    const api = criarApi({
      ...cena.ambiente.fontes,
      sessoes: {
        sessaoDe: async () => ({
          titular: a.titular,
          canal,
          cliente: "c",
          doAplicativo: false,
          capacidades: "todas",
        }),
      },
    });

    const resposta = await api.tratar(
      new Request("http://localhost:3000/api/v1/comandos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelopeDeConfirmacao(a, id, await detalhe(a, id))),
      }),
    );

    expect(resposta.status).toBe(403);
    expect(await situacao(id)).toBe("proposed");
    expect(await trabalhosDe(cena, id)).toEqual([]);
  });
});

describe("validade de 10 minutos", () => {
  it("aos 10 minutos ainda confirma; um instante depois, pede nova conferência", async () => {
    const noPrazo = await propor(cena, a);
    const atrasada = await propor(cena, a);
    cena.ambiente.relogio.avancar(10 * MINUTO);
    expect((await confirmar(a, noPrazo)).corpo.receipt.result).toBe("applied");
    cena.ambiente.relogio.avancar(1);

    const resposta = await confirmar(a, atrasada);

    expect(resposta).toEqual(conflito("expired"));
    expect(await detalhe(a, atrasada)).toMatchObject({ status: "proposed", expired: true });
  });

  it("conferir de novo recomeça o prazo e troca o resumo", async () => {
    const id = await propor(cena, a);
    const antigo = await detalhe(a, id);
    cena.ambiente.relogio.avancar(11 * MINUTO);

    await renovar(a, id);

    const novo = await detalhe(a, id);
    expect(novo).toMatchObject({ expired: false, content: CONTEUDO });
    expect(novo.seal).not.toBe(antigo.seal);
    expect(await confirmar(a, id, { ...novo, seal: antigo.seal })).toEqual(conflito("seal"));
    expect((await confirmar(a, id)).corpo.receipt.result).toBe("applied");
  });

  it("confirmada que a fila não levou volta a proposta quando a pessoa confere de novo", async () => {
    const id = await propor(cena, a);
    await confirmar(a, id);
    cena.ambiente.relogio.avancar(11 * MINUTO);

    await renovar(a, id);

    expect(await detalhe(a, id)).toMatchObject({
      status: "proposed",
      reason: "confirmation_expired",
      expired: false,
    });
  });

  it("sem relógio de fora, vale o do banco, e não o do processo", async () => {
    const doBanco = criarOperacoes({
      banco: cena.ambiente.banco,
      conectores: [],
      chave: "outra",
      ids: { novo: () => cena.ambiente.novoId() },
    });
    const id = cena.ambiente.novoId();
    await cena.ambiente.banco.comoPessoa(a.titular, (banco) =>
      doBanco.propor(
        // O processo acha que é março.
        { banco, titular: a.titular, fuso: "UTC" as never, agora: cena.ambiente.relogio.agora() },
        { id, tipo: "t", provedor: "simulador", conta: id, conteudo: CONTEUDO },
      ),
    );

    const [linha] = await cena.ambiente.comoAdmin<{ atraso: number }>(
      "SELECT extract(epoch FROM now() - proposed_at)::float AS atraso FROM external_operations WHERE id = $1",
      [id],
    );
    expect(Math.abs(linha?.atraso ?? Number.NaN)).toBeLessThan(60);
  });
});

describe("cancelar", () => {
  it("encerra a proposta, apaga o texto e não deixa trabalho", async () => {
    const id = await propor(cena, a);

    const resposta = await mudarSituacao(a, id, "cancelarOperacao", "canceled");

    expect(resposta.corpo.receipt.result).toBe("applied");
    expect(await detalhe(a, id)).toMatchObject({ status: "canceled", content: null });
    expect(await trabalhosDe(cena, id)).toEqual([]);
  });

  it("depois de confirmada, não há o que cancelar", async () => {
    const id = await propor(cena, a);
    const antes = await detalhe(a, id);
    await confirmar(a, id);

    const resposta = await a.comando("cancelarOperacao", {
      entity_id: id,
      observed_version: antes.version,
      changes: { status: { seen: "proposed", next: "canceled" } },
    });

    expect(resposta).toEqual(conflito("status"));
    expect(await situacao(id)).toBe("confirmed");
  });

  it.each([
    ["encerrarOperacao", "done"],
    ["reproporOperacao", "proposed"],
  ] as const)("%s só vale para o que está a conferir à mão", async (comando, next) => {
    const id = await propor(cena, a);
    await confirmar(a, id);

    const resposta = await mudarSituacao(a, id, comando, next);

    expect(resposta.corpo.error.code).toBe("invalido");
    expect(await situacao(id)).toBe("confirmed");
  });
});

describe("isolamento entre contas", () => {
  it("B não vê nem decide o que é de A, mesmo com o identificador e o resumo", async () => {
    const id = await propor(cena, a);
    const visto = await detalhe(a, id);

    expect((await b.consulta("detalheDaOperacao", { id })).status).toBe(404);
    expect((await b.consulta("historicoDeOperacoes")).corpo.data).toEqual({ operacoes: [] });
    for (const resposta of [
      await b.enviar(envelopeDeConfirmacao(b, id, visto)),
      await b.comando("cancelarOperacao", {
        entity_id: id,
        observed_version: visto.version,
        changes: { status: { seen: "proposed", next: "canceled" } },
      }),
    ]) {
      expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    }
    expect(await situacao(id)).toBe("proposed");
  });

  it("o resumo de A não confirma a operação igual de B", async () => {
    const id = cena.ambiente.novoId();
    const conta = cena.ambiente.novoId();
    await propor(cena, a, { id, conta });
    await propor(cena, b, { id, conta });

    const resposta = await b.enviar(
      envelopeDeConfirmacao(b, id, {
        version: (await detalhe(b, id)).version,
        seal: (await detalhe(a, id)).seal,
      }),
    );

    expect(resposta).toEqual(conflito("seal"));
    expect(await situacao(id, b)).toBe("proposed");
  });
});

describe("dados", () => {
  it("o histórico traz tipo, provedor, canal, situação e instantes, sem o texto", async () => {
    const id = await propor(cena, a);
    await confirmar(a, id);

    const { corpo } = await a.consulta("historicoDeOperacoes");

    expect(corpo.data.operacoes).toEqual([
      {
        id,
        kind: "tarefa.alterar",
        provider: "simulador",
        channel: "web",
        status: "confirmed",
        proposed_at: cena.ambiente.relogio.agora(),
        confirmed_at: cena.ambiente.relogio.agora(),
        finished_at: null,
      },
    ]);
  });

  it("recibo, diário, trabalho e diagnóstico não levam conta, destino nem efeito", async () => {
    cena.ambiente.diagnosticos.length = 0;
    const id = await propor(cena, a);
    await confirmar(a, id);
    await confirmar(a, id);

    const fora = await cena.ambiente.comoAdmin(
      `SELECT (SELECT json_agg(r)::text FROM operation_receipts r) AS recibos,
              (SELECT json_agg(c)::text FROM change_log c) AS diario,
              (SELECT json_agg(j)::text FROM jobs j) AS trabalhos`,
    );
    const tudo = JSON.stringify([fora, cena.ambiente.diagnosticos]);
    for (const valor of [
      CONTEUDO.account,
      CONTEUDO.target,
      CONTEUDO.destination,
      CONTEUDO.consequence,
      "Concluída",
    ]) {
      expect(tudo).not.toContain(valor);
    }
  });

  it("exporta e exclui só o que é da própria conta", async () => {
    await propor(cena, a);
    await propor(cena, b);
    const de = <T>(pessoa: Pessoa, fazer: (contexto: never) => Promise<T>) =>
      cena.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
        fazer({ banco, titular: pessoa.titular } as never),
      );
    const { dadosDaConta } = cena.operacoes.modulo;
    if (dadosDaConta.soNoAplicativo) throw new Error("As operações participam da exportação.");

    const exportado = (await de(a, dadosDaConta.exportar)) as { operacoes: object[] };
    await de(a, dadosDaConta.excluirDoTitular);

    expect(exportado).toMatchObject({ operacoes: [{ content: CONTEUDO }] });
    const inventario = cena.operacoes.modulo.inventario.find(
      ({ tabela }) => tabela === "public.external_operations",
    );
    if (!inventario) throw new Error("Inventário de operações ausente.");
    const foraDaCopia = [
      // Chaves internas de vínculo com a conta local e a conectada.
      "owner_id",
      "connection_id",
      // Concorrência e registro interno de gravações. O histórico leva o canal da confirmação.
      "version",
      "revision",
      "changed_channel",
      "changed_at",
      // Estado interno de execução e conferência. A cópia leva a situação do histórico.
      "reason",
      "called_at",
      "effect_until",
      "claim_until",
      "uncertain_at",
      "next_check_at",
      "checks",
    ];
    const colunas = Object.keys(inventario.colunas);
    expect(colunas).toEqual(expect.arrayContaining(foraDaCopia));
    const registro = exportado.operacoes[0];
    if (!registro) throw new Error("Operação esperada na cópia.");
    expect(Object.keys(registro).sort()).toEqual(
      colunas.filter((coluna) => !foraDaCopia.includes(coluna)).sort(),
    );
    expect(await cena.ambiente.comoAdmin("SELECT owner_id FROM external_operations")).toEqual([
      { owner_id: b.titular },
    ]);
  });

  it("a limpeza cancela a proposta esquecida e apaga o histórico antigo", async () => {
    const encerrada = await propor(cena, a);
    await mudarSituacao(a, encerrada, "cancelarOperacao", "canceled");
    cena.ambiente.relogio.avancar(61 * DIA);
    const esquecida = await propor(cena, a);
    cena.ambiente.relogio.avancar(31 * DIA + MINUTO);
    const recente = await propor(cena, a);

    await criarExecutor({ ...cena.ambiente.fontes }).limpar();

    const linhas = await cena.ambiente.comoAdmin<{ id: string; status: string; content: unknown }>(
      "SELECT id, status, content FROM external_operations",
    );
    expect(new Set(linhas)).toEqual(
      new Set([
        { id: esquecida, status: "canceled", content: null },
        { id: recente, status: "proposed", content: CONTEUDO },
      ]),
    );
  });
});
