import { contaNoServidor } from "@app/conta/servidor";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type Ambiente, abrirAmbiente, ORIGEM } from "../../../packages/testes/ambiente.ts";
import { painelNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, painelNoServidor],
    conta: contaNoServidor,
  });
});
afterAll(() => ambiente?.fechar());

const visao = "01990000-0000-7000-8000-000000000001";
const painel = "01990000-0000-7000-8000-000000000002";
const estado = (nome: string) =>
  JSON.stringify({
    selected: visao,
    profiles: [
      {
        id: visao,
        name: nome,
        blocks: [{ id: "resumo", visible: true, size: "larga" }],
        defaults: [{ id: "resumo", visible: true, size: "larga" }],
      },
    ],
  });

it("salva com recibo e não revela nem altera o painel de outra conta", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  expect((await a.consulta("perfisDoPainel")).corpo.data).toEqual({ version: 1, state: null });
  const comando = a.envelope("mudarPainel", {
    entity_id: painel,
    observed_version: 1,
    changes: { state: { seen: null, next: estado("De A") } },
  });
  expect((await a.enviar(comando)).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(comando)).corpo.receipt.result).toBe("applied");
  expect((await a.consulta("perfisDoPainel")).corpo.data).toEqual({
    version: 2,
    state: estado("De A"),
  });
  expect((await b.consulta("perfisDoPainel")).corpo.data).toEqual({ version: 1, state: null });
  const alheio = await b.comando("mudarPainel", {
    entity_id: "01990000-0000-7000-8000-000000000099",
    observed_version: 2,
    changes: { state: { seen: estado("De A"), next: estado("De B") } },
  });
  expect(alheio.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  expect((await a.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("De A"));
  const mesmoId = await b.comando("mudarPainel", {
    entity_id: painel,
    observed_version: 1,
    changes: { state: { seen: null, next: estado("De B") } },
  });
  expect(mesmoId.corpo.receipt.result).toBe("applied");
  expect((await a.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("De A"));
  expect((await b.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("De B"));
});

it("não remove o último perfil e detecta duas edições concorrentes", async () => {
  const pessoa = await ambiente.pessoa();
  const primeira = await pessoa.comando("mudarPainel", {
    entity_id: painel,
    observed_version: 1,
    changes: { state: { seen: null, next: estado("Primeira") } },
  });
  expect(primeira.corpo.receipt.result).toBe("applied");
  const concorrente = await pessoa.comando("mudarPainel", {
    entity_id: painel,
    observed_version: 1,
    changes: { state: { seen: null, next: estado("Outra") } },
  });
  expect(concorrente.corpo.receipt.result).toBe("conflict");
  const vazio = JSON.stringify({ selected: visao, profiles: [] });
  const recusada = await pessoa.comando("mudarPainel", {
    entity_id: painel,
    observed_version: 2,
    changes: { state: { seen: estado("Primeira"), next: vazio } },
  });
  expect(recusada.corpo.receipt.result).toBe("rejected");
  expect((await pessoa.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("Primeira"));
});

it("a cópia do Mac recebe apenas os perfis da conta e a mesma escolha aparece na web", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const escolha = estado("Escolha no Mac");
  const resposta = await a.comando("mudarPainel", {
    entity_id: painel,
    observed_version: 1,
    changes: { state: { seen: null, next: escolha } },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  async function receber(pessoa: typeof a) {
    const retorno = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, "content-type": "application/json" },
        body: JSON.stringify({
          contract: "sync/v1",
          request_id: ambiente.novoId(),
          cursor: null,
          types: ["perfis_painel"],
        }),
      }),
    );
    expect(retorno.status).toBe(200);
    return retorno.json();
  }
  expect((await receber(a)).changes).toMatchObject([
    { type: "perfis_painel", entity_id: painel, fields: { state: escolha } },
  ]);
  expect((await receber(b)).changes).toEqual([]);
  expect((await a.consulta("perfisDoPainel")).corpo.data).toEqual({ version: 2, state: escolha });
});

it("compara o conteúdo visto após um recibo da fila e preserva a edição concorrente", async () => {
  const account = await ambiente.pessoa();
  const first = account.envelope("mudarPainel", {
    entity_id: painel,
    observed_version: 1,
    changes: { state: { seen: null, next: estado("Estúdio") } },
  });
  const receipt = (await account.enviar(first)).corpo.receipt;
  expect(receipt).toMatchObject({ result: "applied", version: 2 });
  const edit = (seen: string, next: string, after: unknown = null) =>
    account.comando("mudarPainel", {
      entity_id: painel,
      observed_version: 1,
      after,
      changes: { state: { seen: estado(seen), next: estado(next) } },
    });
  const chained = await edit("Estúdio", "Oficina", first.operation_id);
  expect(chained.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  const sameContent = await edit("Oficina", "Manhã");
  expect(sameContent.corpo.receipt).toMatchObject({ result: "applied", version: 4 });
  const conflict = await edit("Oficina", "Tarde");
  expect(conflict.corpo.receipt).toMatchObject({ result: "conflict", version: 4 });
  expect((await account.consulta("perfisDoPainel")).corpo.data.state).toBe(estado("Manhã"));
});
