/** Uma exclusão apoiada em `after` não apaga o que a pessoa não viu. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

type Envelope = Record<string, unknown>;

/** O Mac de alguém. A web da mesma pessoa é `pessoa.enviar`. */
async function peloMac(pessoa: Pessoa, envelope: Envelope) {
  const mac = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        canal: "mac",
        cliente: "mac",
        doAplicativo: false,
        capacidades: "todas",
      }),
    },
  });
  const resposta = await mac.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(envelope),
    }),
  );
  return ((await resposta.json()) as { receipt: Record<string, unknown> }).receipt;
}

/** Uma anotação que o Mac criou e já viu, na versão 1. */
async function criadaNoMac(pessoa: Pessoa) {
  const criacao = pessoa.envelope("criarAnotacao", novaAnotacao("original", "vista"));
  await peloMac(pessoa, criacao);
  return { id: criacao.entity_id as string, criacao };
}

/** Outro aparelho muda um campo que o Mac não vê. */
const mudarPelaWeb = (pessoa: Pessoa, id: string, versao: number, campo: string, next: string) =>
  pessoa.comando("editarAnotacao", {
    entity_id: id,
    observed_version: versao,
    changes: { [campo]: { seen: campo === "secret" ? "vista" : "original", next } },
  });

const editar = (
  pessoa: Pessoa,
  id: string,
  apoio: { after?: unknown; observed_version?: number },
  seen: string,
  next: string,
) =>
  pessoa.envelope("editarAnotacao", {
    entity_id: id,
    observed_version: apoio.observed_version ?? 1,
    after: apoio.after ?? null,
    changes: { label: { seen, next } },
  });

const excluirDepoisDe = (pessoa: Pessoa, id: string, anterior: Envelope) =>
  pessoa.envelope("excluirAnotacao", {
    entity_id: id,
    observed_version: 1,
    after: anterior.operation_id,
  });

const guardada = (id: string) =>
  ambiente.comoAdmin<{ label: string; secret: string; version: number }>(
    "SELECT label, secret, version FROM test_notes WHERE id = $1",
    [id],
  );

const conflito = (version: number) => ({
  result: "conflict",
  code: null,
  version,
  change_number: null,
  conflicts: [],
  last_change: { channel: "mac" },
});

describe("exclusão apoiada em uma edição que juntou mudança alheia", () => {
  it("é conflito e não apaga nada", async () => {
    const { id } = await criadaNoMac(a);
    await mudarPelaWeb(a, id, 1, "secret", "nunca vista");
    const juntou = editar(a, id, {}, "original", "do mac");
    expect(await peloMac(a, juntou)).toMatchObject({ result: "applied", version: 3 });

    const recibo = await peloMac(a, excluirDepoisDe(a, id, juntou));

    expect(recibo).toMatchObject(conflito(3));
    expect(await guardada(id)).toEqual([{ label: "do mac", secret: "nunca vista", version: 3 }]);
  });

  it("continua sendo conflito vários elos adiante", async () => {
    const { id } = await criadaNoMac(a);
    await mudarPelaWeb(a, id, 1, "secret", "nunca vista");
    const primeira = editar(a, id, {}, "original", "um");
    await peloMac(a, primeira);
    const segunda = editar(a, id, { after: primeira.operation_id }, "um", "dois");
    await peloMac(a, segunda);
    const terceira = editar(a, id, { after: segunda.operation_id }, "dois", "três");
    await peloMac(a, terceira);

    const recibo = await peloMac(a, excluirDepoisDe(a, id, terceira));

    expect(recibo).toMatchObject(conflito(5));
    expect(await guardada(id)).toHaveLength(1);
  });

  it("vale quando a mudança alheia entra no meio da cadeia", async () => {
    const { id, criacao } = await criadaNoMac(a);
    const primeira = editar(a, id, { after: criacao.operation_id }, "original", "um");
    await peloMac(a, primeira);
    await mudarPelaWeb(a, id, 2, "secret", "nunca vista");
    const segunda = editar(a, id, { after: primeira.operation_id }, "um", "dois");
    await peloMac(a, segunda);

    const recibo = await peloMac(a, excluirDepoisDe(a, id, segunda));

    expect(recibo).toMatchObject(conflito(4));
    expect(await guardada(id)).toHaveLength(1);
  });

  it("vale quando a mudança alheia pôs o mesmo valor", async () => {
    const { id } = await criadaNoMac(a);
    await mudarPelaWeb(a, id, 1, "label", "igual");
    const juntou = editar(a, id, {}, "original", "igual");
    expect(await peloMac(a, juntou)).toMatchObject({ result: "applied" });

    const recibo = await peloMac(a, excluirDepoisDe(a, id, juntou));

    expect(recibo).toMatchObject(conflito(3));
    expect(await guardada(id)).toHaveLength(1);
  });

  it("vale para o recibo gravado antes da migração", async () => {
    const { id, criacao } = await criadaNoMac(a);
    await ambiente.comoAdmin(
      "UPDATE operation_receipts SET applied_on_seen = DEFAULT WHERE owner_id = $1",
      [a.titular],
    );

    const recibo = await peloMac(a, excluirDepoisDe(a, id, criacao));

    expect(recibo).toMatchObject(conflito(1));
    expect(await guardada(id)).toHaveLength(1);
  });
});

describe("exclusão que continua passando", () => {
  it("logo depois da criação", async () => {
    const { id, criacao } = await criadaNoMac(a);

    const recibo = await peloMac(a, excluirDepoisDe(a, id, criacao));

    expect(recibo).toMatchObject({ result: "applied", version: 2 });
    expect(await guardada(id)).toEqual([]);
  });

  it("depois de edições em cadeia que não juntaram nada", async () => {
    const { id, criacao } = await criadaNoMac(a);
    const primeira = editar(a, id, { after: criacao.operation_id }, "original", "um");
    await peloMac(a, primeira);
    const segunda = editar(a, id, { after: primeira.operation_id }, "um", "dois");
    await peloMac(a, segunda);

    const recibo = await peloMac(a, excluirDepoisDe(a, id, segunda));

    expect(recibo).toMatchObject({ result: "applied", version: 4 });
    expect(await guardada(id)).toEqual([]);
  });

  it("depois de uma edição sobre a versão que a pessoa via", async () => {
    const { id } = await criadaNoMac(a);
    const edicao = editar(a, id, {}, "original", "do mac");
    await peloMac(a, edicao);

    const recibo = await peloMac(a, excluirDepoisDe(a, id, edicao));

    expect(recibo).toMatchObject({ result: "applied" });
    expect(await guardada(id)).toEqual([]);
  });
});

describe("contas A e B", () => {
  it("o recibo limpo de B não vale para a operação de A com o mesmo identificador", async () => {
    const b = await ambiente.pessoa();
    const operacao = ambiente.novoId();
    const [deA, deB] = [await criadaNoMac(a), await criadaNoMac(b)];
    await mudarPelaWeb(a, deA.id, 1, "secret", "nunca vista");
    const juntou = { ...editar(a, deA.id, {}, "original", "de A"), operation_id: operacao };
    const limpa = { ...editar(b, deB.id, {}, "original", "de B"), operation_id: operacao };
    await peloMac(a, juntou);
    await peloMac(b, limpa);

    const recusada = await peloMac(a, excluirDepoisDe(a, deA.id, juntou));
    const aceita = await peloMac(b, excluirDepoisDe(b, deB.id, limpa));

    expect(recusada).toMatchObject({ result: "conflict" });
    expect(aceita).toMatchObject({ result: "applied" });
    expect(await guardada(deA.id)).toHaveLength(1);
    expect(await guardada(deB.id)).toEqual([]);
  });
});
