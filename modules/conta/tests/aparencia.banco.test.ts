import { afterAll, beforeAll, expect, it } from "vitest";
import {
  type Ambiente,
  abrirAmbiente,
  apagarLinhaDaConta,
} from "../../../packages/testes/ambiente.ts";
import { contaNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor], conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

it("grava com recibo e isola a aparência entre duas contas", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const mudanca = a.envelope("mudarAparencia", {
    entity_id: a.titular,
    observed_version: 1,
    changes: { theme: { seen: "sistema", next: "grafite" } },
  });
  expect((await a.enviar(mudanca)).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(mudanca)).corpo.receipt.result).toBe("applied");
  expect((await a.consulta("minhaConta")).corpo.data.aparencia).toMatchObject({
    theme: "grafite",
    transparency: true,
    reduce_motion: false,
    version: 2,
  });
  expect((await b.consulta("minhaConta")).corpo.data.aparencia).toMatchObject({
    theme: "sistema",
    transparency: true,
    reduce_motion: false,
    version: 1,
  });
  const alheia = await b.comando("mudarAparencia", {
    entity_id: a.titular,
    observed_version: 2,
    changes: { theme: { seen: "grafite", next: "claro" } },
  });
  expect(alheia.corpo.receipt.result).toBe("rejected");
  expect((await a.consulta("minhaConta")).corpo.data.aparencia.theme).toBe("grafite");
});

it("a exportação inclui apenas a aparência da conta e a exclusão a remove", async () => {
  const [a, b] = [await ambiente.pessoa(), await ambiente.pessoa()];
  for (const pessoa of [a, b]) {
    const resposta = await pessoa.comando("mudarAparencia", {
      entity_id: pessoa.titular,
      observed_version: 1,
      changes: { theme: { seen: "sistema", next: pessoa === a ? "grafite" : "claro" } },
    });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: a.titular } as never),
  );
  expect(exportado).toMatchObject({ aparencia: { theme: "grafite" } });
  // A exclusão completa limpa os dados comuns antes de apagar a conta.
  for (const tabela of [
    "jobs",
    "operation_receipts",
    "change_log",
    "used_identifiers",
    "change_counters",
  ]) {
    await ambiente.comoAdmin(`DELETE FROM ${tabela} WHERE owner_id = $1`, [a.titular]);
  }
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    contaNoServidor.dadosDaConta.excluirDoTitular({ banco, titular: a.titular } as never),
  );
  await apagarLinhaDaConta(ambiente.banco, a.titular);
  expect(
    await ambiente.comoAdmin("SELECT owner_id FROM appearance WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
  expect((await b.consulta("minhaConta")).corpo.data.aparencia.theme).toBe("claro");
});
