/**
 * A captura que vira conta a pagar leva junto um comando reservado ao aplicativo (ADR 0058): só
 * entra para o próprio aplicativo, com a capacidade dele, e com o comando declarado.
 */
import type { Id } from "@app/base/identificadores";
import { criarCapturaNoServidor } from "@app/captura/servidor";
import { criarApi } from "@app/servidor/api";
import { Desligado } from "@app/servidor/interruptores";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DESTINOS_DA_CAPTURA } from "../servidor/destinos-da-captura.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const ENERGIA = { name: "Energia sintética", amount_cents: 14_800, due_on: "2026-03-25" };

async function capturar(pessoa: Pessoa, em = ambiente) {
  const id = em.novoId();
  const { corpo } = await pessoa.comando("criarCaptura", {
    entity_id: id,
    changes: { text: { next: "Pagar a energia" } },
  });
  expect(corpo.receipt).toMatchObject({ result: "applied", version: 1 });
  return id;
}

const conversao = (id: string, destino: string) => ({
  entity_id: id,
  observed_version: 1,
  changes: {
    destination_type: { seen: null, next: "contaapagar" },
    destination_id: { seen: null, next: destino },
    destination_fields: { seen: null, next: JSON.stringify(ENERGIA) },
  },
});

const contas = (pessoa: Pessoa, em = ambiente) =>
  em.comoAdmin<{ id: string; name: string; amount_cents: number; alert_time: string | null }>(
    "SELECT id, name, amount_cents, alert_time FROM bills WHERE owner_id = $1 ORDER BY id",
    [pessoa.titular],
  );
const capturas = async (pessoa: Pessoa) => (await pessoa.consulta("capturas")).corpo.data;
/** O que ficou gravado de um pedido: conta, recibo e linha do diário. */
const gravado = async (pessoa: Pessoa) => ({
  contas: await contas(pessoa),
  recibos: await ambiente.comoAdmin(
    "SELECT operation_id FROM operation_receipts WHERE owner_id = $1",
    [pessoa.titular],
  ),
  diario: await ambiente.comoAdmin("SELECT change_number FROM change_log WHERE owner_id = $1", [
    pessoa.titular,
  ]),
});

const pedido = (corpo: unknown, cabecalhos: Record<string, string> = {}) =>
  new Request(`${ORIGEM}/api/v1/comandos`, {
    method: "POST",
    headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });

/** Uma sessão que não é do aplicativo, ou que é dele sem a capacidade de Finanças. */
function comSessao(titular: Id, doAplicativo: boolean, capacidades: "todas" | string[]) {
  return criarApi({
    ...ambiente.fontes,
    modulos: [...ambiente.fontes.modulos, CONTA],
    sessoes: {
      sessaoDe: async () => ({
        titular,
        canal: "agente" as const,
        cliente: "sintetico",
        doAplicativo,
        capacidades: capacidades === "todas" ? capacidades : new Set(capacidades),
      }),
    },
  });
}

describe("captura que vira conta a pagar", () => {
  it("cria a conta com o valor e o vencimento, uma vez", async () => {
    const id = await capturar(a);
    const destino = ambiente.novoId();
    const envelope = a.envelope("converterCaptura", conversao(id, destino));

    expect((await a.enviar(envelope)).corpo.receipt).toMatchObject({ result: "applied" });
    // O mesmo pedido de novo, e outro pedido para a mesma captura.
    await a.enviar(envelope);
    await a.comando("converterCaptura", conversao(id, ambiente.novoId()));

    expect(await contas(a)).toMatchObject([
      { id: destino, name: ENERGIA.name, amount_cents: 14_800, alert_time: null },
    ]);
    expect((await capturas(a)).convertidas).toMatchObject([
      { id, destination: { type: "contaapagar", id: destino, title: ENERGIA.name } },
    ]);
  });

  it("não se desfaz pela captura, e a conta fica", async () => {
    const id = await capturar(a);
    const destino = ambiente.novoId();
    await a.comando("converterCaptura", conversao(id, destino));

    const { corpo } = await a.comando("desfazerConversao", {
      entity_id: id,
      observed_version: 2,
      changes: {
        destination_type: { seen: "contaapagar", next: null },
        destination_id: { seen: destino, next: null },
      },
    });

    expect(corpo.receipt).toMatchObject({ result: "rejected", code: "destino_indisponivel" });
    expect(await contas(a)).toMatchObject([{ id: destino }]);
  });
});

describe("o nome da conta", () => {
  it("não aparece na captura para quem é de fora, mesmo com todas as capacidades", async () => {
    const id = await capturar(a);
    const destino = ambiente.novoId();
    await a.comando("converterCaptura", conversao(id, destino));

    const resposta = await comSessao(a.titular, false, "todas").tratar(
      new Request(`${ORIGEM}/api/v1/consultas/capturas`),
    );

    const lido = await resposta.text();
    expect(lido).toContain(destino);
    expect(lido).not.toContain(ENERGIA.name);
  });
});

describe("as três condições do comando reservado", () => {
  const captura = ["captura.ler", "captura.escrever"];

  it.each([
    ["de fora, só com captura", false, captura],
    ["de fora, com tudo", false, "todas" as const],
    ["do aplicativo, sem a capacidade de Finanças", true, captura],
  ])("%s: sem_permissao, e nada é gravado", async (_quem, doAplicativo, capacidades) => {
    const id = await capturar(a);
    const antes = await gravado(a);
    const api = comSessao(a.titular, doAplicativo, capacidades);

    const resposta = await api.tratar(
      pedido(a.envelope("converterCaptura", conversao(id, ambiente.novoId()))),
    );

    expect(resposta.status).toBe(403);
    expect((await resposta.json()).error.code).toBe("sem_permissao");
    expect(await gravado(a)).toEqual(antes);
    expect((await capturas(a)).pendentes).toMatchObject([{ id, version: 1 }]);
  });

  it("reservado que não se declara continua sem junta que o alcance", async () => {
    const livro = DESTINOS_DA_CAPTURA.livro;
    const conta = DESTINOS_DA_CAPTURA.contaapagar;
    if (!livro || !conta) throw new Error("Faltam os destinos.");
    // Um destino que tentasse levar junto outro comando do dinheiro.
    const captura = criarCapturaNoServidor({
      contaapagar: {
        ...conta,
        criar: (id, campos, texto) => ({
          ...conta.criar(id, campos, texto),
          comando: "excluirContaAPagar",
        }),
      },
    });
    const outro = await abrirAmbiente({
      modulos: MODULOS.map((modulo) => (modulo.id === "captura" ? captura : modulo)),
      conta: CONTA,
    });
    try {
      const pessoa = await outro.pessoa();
      const id = await capturar(pessoa, outro);

      const resposta = await pessoa.comando("converterCaptura", conversao(id, outro.novoId()));

      expect(resposta.corpo.receipt).toBeUndefined();
      expect(resposta.corpo.error?.code).toBe("indisponivel");
      expect((await capturas(pessoa)).pendentes).toMatchObject([{ id, version: 1 }]);
      expect(await contas(pessoa, outro)).toEqual([]);
    } finally {
      await outro.fechar();
    }
  });

  it("com Finanças desligada, nada é gravado e a captura continua", async () => {
    const id = await capturar(a);
    const antes = await gravado(a);
    const api = criarApi({
      ...ambiente.fontes,
      modulos: [...ambiente.fontes.modulos, CONTA],
      // A captura está ligada; só o módulo do segundo comando recusa.
      interruptores: {
        desligados: async () => [],
        desligado: async () => null,
        async exigirModulo({ id }) {
          if (id === "financas") throw new Desligado();
        },
        exigirConector: async () => {},
      },
    });

    const envelope = a.envelope("converterCaptura", conversao(id, ambiente.novoId()));
    const resposta = await api.tratar(pedido(envelope, a.cabecalhos));

    expect((await resposta.json()).error.code).toBe("modulo_desligado");
    expect(await gravado(a)).toEqual(antes);
    expect((await capturas(a)).pendentes).toMatchObject([{ id, version: 1 }]);
  });
});

describe("A não alcança o que é de B", () => {
  it("B não converte a captura de A, e o mesmo identificador em B é outra conta", async () => {
    const deA = await capturar(a);
    const conta = ambiente.novoId();
    await a.comando("converterCaptura", conversao(deA, conta));
    const antes = await contas(a);
    const outraDeA = await capturar(a);

    const alheia = await b.comando("converterCaptura", conversao(outraDeA, ambiente.novoId()));
    expect(alheia.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    expect(await contas(b)).toEqual([]);

    const deB = await capturar(b);
    expect(
      (await b.comando("converterCaptura", conversao(deB, conta))).corpo.receipt,
    ).toMatchObject({
      result: "applied",
    });
    expect(await contas(a)).toEqual(antes);
    expect(await contas(b)).toMatchObject([{ id: conta }]);
  });
});

it("converte captura em sessão de estudo uma vez e mantém o texto como observação", async () => {
  const curso = ambiente.novoId();
  const materia = ambiente.novoId();
  const state = JSON.stringify({
    name: "Curso sintético",
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Matéria sintética",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: [],
      },
    ],
  });
  expect(
    (
      await a.comando("aceitarCurso", {
        entity_id: curso,
        changes: { state: { next: state }, notebook_name: { next: null } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const captura = await capturar(a);
  const destino = ambiente.novoId();
  const pedido = a.envelope("converterCaptura", {
    entity_id: captura,
    observed_version: 1,
    changes: {
      destination_type: { seen: null, next: "sessao_de_estudo" },
      destination_id: { seen: null, next: destino },
      destination_fields: {
        seen: null,
        next: JSON.stringify({
          course_id: curso,
          subject_id: materia,
          day: "2026-03-16",
          minutes: 30,
        }),
      },
    },
  });
  expect((await a.enviar(pedido)).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(pedido)).corpo.receipt.result).toBe("applied");
  const sessoes = (await a.consulta("sessoesDeEstudo")).corpo.data.items;
  expect(sessoes).toHaveLength(1);
  expect(JSON.parse(sessoes[0].state)).toMatchObject({
    course_id: curso,
    subject_id: materia,
    minutes: 30,
    note: "Pagar a energia",
  });
  expect((await b.consulta("sessoesDeEstudo")).corpo.data.items).toEqual([]);
});
