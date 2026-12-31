/** Pagamentos reais pela API: navegador e Mac da mesma conta, com relógio controlado. */
import { respostaDoExtrato } from "@app/financas/contrato";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: MODULOS,
    conta: CONTA,
    capacidadesDosAplicativos: [
      { nome: "financas.ler", texto: "Ver finanças" },
      { nome: "financas.escrever", texto: "Alterar finanças" },
    ],
  });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
async function criarBanco(nome: string) {
  const id = ambiente.novoId();
  const feito = await a.comando("criarContaBancaria", {
    entity_id: id,
    changes: novos({ name: nome, kind: "corrente", initial_cents: 100_000 }),
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  return id;
}
async function criarConta(nome = "Conta sintética") {
  const id = ambiente.novoId();
  const feito = await a.comando("criarContaAPagar", {
    entity_id: id,
    changes: novos({
      name: nome,
      amount_cents: 11_990,
      due_on: "2026-03-18",
      alert_time: null,
    }),
  });
  expect(feito.corpo.receipt.result).toBe("applied");
  return id;
}
const pagamento = (id: string, conta: string, versao = 1) =>
  a.envelope("pagarConta", {
    entity_id: id,
    observed_version: versao,
    changes: {
      paid_on: { seen: null, next: "2026-03-16" },
      amount_cents: { seen: 11_990, next: 11_990 },
      account_id: { seen: null, next: conta },
      category: { seen: null, next: null },
    },
  });
const desfazer = (id: string, versao: number) =>
  a.envelope("desfazerPagamento", {
    entity_id: id,
    observed_version: versao,
    changes: { paid_on: { seen: "2026-03-16", next: null } },
  });
const extrato = async () =>
  respostaDoExtrato.parse((await a.consulta("extratoDoMes", { mes: "2026-03" })).corpo.data);
const pagamentos = (id: string) =>
  ambiente.comoAdmin(
    "SELECT id, undone_at FROM bill_payments WHERE owner_id = $1 AND bill_id = $2 ORDER BY created_at, id",
    [a.titular, id],
  );
const enviarMac = async (token: string, envelope: unknown) => {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(envelope),
    }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()).receipt;
};

it("navegador e Mac pagam a mesma conta: há uma baixa e um lançamento", async () => {
  const bancaria = await criarBanco("Corrente sintética");
  const id = await criarConta();
  const acesso = await mac(ambiente).entrar(a);
  const web = pagamento(id, bancaria);
  const nativo = pagamento(id, bancaria);
  const [primeiro, segundo] = await Promise.all([a.enviar(web), enviarMac(acesso.acesso, nativo)]);
  const recibos = [primeiro.corpo.receipt, segundo];
  expect(recibos.map(({ result }) => result)).toEqual(["applied", "applied"]);
  // Só a operação que criou a baixa oferece desfazer; a outra já encontrou o trabalho feito.
  expect(recibos.filter(({ change_number }) => change_number !== null)).toHaveLength(1);
  expect(recibos.filter(({ change_number }) => change_number === null)).toHaveLength(1);
  expect((await a.consulta("detalheDaConta", { id })).corpo.data.version).toBe(2);
  expect(await pagamentos(id)).toHaveLength(1);
  expect((await extrato()).lancamentos).toMatchObject([
    { valor: 11_990, conta: bancaria, daBaixa: true },
  ]);
});

it("o segundo aparelho não troca a conta bancária de uma baixa já registrada", async () => {
  const corrente = await criarBanco("Primeira sintética");
  const poupanca = await criarBanco("Segunda sintética");
  const id = await criarConta();
  const acesso = await mac(ambiente).entrar(a);
  expect((await a.enviar(pagamento(id, corrente))).corpo.receipt.result).toBe("applied");
  expect(await enviarMac(acesso.acesso, pagamento(id, poupanca))).toMatchObject({
    result: "conflict",
  });
  expect(await pagamentos(id)).toHaveLength(1);
  expect((await extrato()).lancamentos).toMatchObject([{ conta: corrente }]);
});

it("uma resposta perdida pode ser reenviada sem outra baixa ou mudança de versão", async () => {
  const bancaria = await criarBanco("Corrente sintética");
  const id = await criarConta();
  const pedido = pagamento(id, bancaria);
  const primeira = await a.enviar(pedido);
  const repetida = await a.enviar(pedido);
  expect(primeira.corpo.receipt.result).toBe("applied");
  expect(repetida.corpo.receipt).toEqual(primeira.corpo.receipt);
  expect(await pagamentos(id)).toHaveLength(1);
  expect((await extrato()).lancamentos).toHaveLength(1);
  expect((await a.consulta("detalheDaConta", { id })).corpo.data.version).toBe(2);
});

it("o desfazer antigo não apaga uma nova baixa no mesmo dia", async () => {
  const bancaria = await criarBanco("Corrente sintética");
  const id = await criarConta();
  expect((await a.enviar(pagamento(id, bancaria))).corpo.receipt.result).toBe("applied");
  const desfazerAntigo = desfazer(id, 2);
  expect((await a.enviar(desfazer(id, 2))).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(pagamento(id, bancaria, 3))).corpo.receipt.result).toBe("applied");
  expect((await a.enviar(desfazerAntigo)).corpo.receipt.result).toBe("conflict");
  expect((await pagamentos(id)).filter(({ undone_at }) => undone_at === null)).toHaveLength(1);
  expect((await extrato()).lancamentos).toHaveLength(1);
});

it("o desfazer anterior à edição não apaga o lançamento; reler permite desfazer", async () => {
  const bancaria = await criarBanco("Corrente sintética");
  const id = await criarConta();
  expect((await a.enviar(pagamento(id, bancaria))).corpo.receipt.result).toBe("applied");
  const avisoAntigo = desfazer(id, 2);
  const linha = (await extrato()).lancamentos[0];
  if (!linha) throw new Error("Lançamento sintético ausente.");
  const editado = await a.comando("editarLancamento", {
    entity_id: linha.id,
    observed_version: linha.version,
    changes: { category: { seen: null, next: "moradia" } },
  });
  expect(editado.corpo.receipt.result).toBe("applied");
  const diario = await ambiente.comoAdmin(
    `SELECT entity_type, entity_id, entity_version FROM change_log
       WHERE owner_id = $1 AND operation_id = $2 ORDER BY change_number`,
    [a.titular, editado.corpo.receipt.operation_id],
  );
  expect(diario).toEqual([
    { entity_type: "lancamento", entity_id: linha.id, entity_version: 2 },
    { entity_type: "contaapagar", entity_id: id, entity_version: 3 },
  ]);
  expect((await a.enviar(avisoAntigo)).corpo.receipt.result).toBe("conflict");
  expect((await extrato()).lancamentos).toMatchObject([{ id: linha.id, categoria: "moradia" }]);
  expect((await pagamentos(id)).filter(({ undone_at }) => undone_at === null)).toHaveLength(1);
  const lida = (await a.consulta("detalheDaConta", { id })).corpo.data;
  expect(lida.version).toBe(3);
  expect((await a.enviar(desfazer(id, lida.version))).corpo.receipt.result).toBe("applied");
  expect((await extrato()).lancamentos).toEqual([]);
});

it("se a conta não puder mudar de versão, a edição do lançamento volta inteira", async () => {
  const bancaria = await criarBanco("Corrente sintética");
  const id = await criarConta("Falha sintética");
  expect((await a.enviar(pagamento(id, bancaria))).corpo.receipt.result).toBe("applied");
  const linha = (await extrato()).lancamentos[0];
  if (!linha) throw new Error("Lançamento sintético ausente.");
  await ambiente.comoAdmin(`CREATE FUNCTION falhar_versao_da_baixa() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.name = 'Falha sintética' THEN RAISE EXCEPTION 'falha sintética'; END IF; RETURN NEW; END $$`);
  await ambiente.comoAdmin(`CREATE TRIGGER falhar_versao_da_baixa BEFORE UPDATE ON bills
    FOR EACH ROW EXECUTE FUNCTION falhar_versao_da_baixa()`);
  try {
    const resposta = await a.comando("editarLancamento", {
      entity_id: linha.id,
      observed_version: linha.version,
      changes: { category: { seen: null, next: "moradia" } },
    });
    expect(resposta.status).toBe(503);
    expect((await extrato()).lancamentos).toMatchObject([
      { id: linha.id, version: 1, categoria: null },
    ]);
    expect((await a.consulta("detalheDaConta", { id })).corpo.data.version).toBe(2);
    expect((await pagamentos(id)).filter(({ undone_at }) => undone_at === null)).toHaveLength(1);
  } finally {
    await ambiente.comoAdmin("DROP TRIGGER falhar_versao_da_baixa ON bills");
    await ambiente.comoAdmin("DROP FUNCTION falhar_versao_da_baixa()");
  }
});

it("editar um lançamento manual não altera a versão de uma conta paga", async () => {
  const bancaria = await criarBanco("Corrente sintética");
  const conta = await criarConta();
  expect((await a.enviar(pagamento(conta, bancaria))).corpo.receipt.result).toBe("applied");
  const manual = ambiente.novoId();
  expect(
    (
      await a.comando("criarLancamento", {
        entity_id: manual,
        changes: novos({
          kind: "saida",
          amount_cents: 200,
          occurred_on: "2026-03-16",
          description: "Manual sintético",
          category: null,
          account_id: bancaria,
          destination_id: null,
        }),
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const editado = await a.comando("editarLancamento", {
    entity_id: manual,
    observed_version: 1,
    changes: { category: { seen: null, next: "moradia" } },
  });
  expect(editado.corpo.receipt.result).toBe("applied");
  expect((await a.consulta("detalheDaConta", { id: conta })).corpo.data.version).toBe(2);
  const diario = await ambiente.comoAdmin(
    "SELECT entity_type, entity_id FROM change_log WHERE owner_id = $1 AND operation_id = $2 ORDER BY change_number",
    [a.titular, editado.corpo.receipt.operation_id],
  );
  expect(diario).toEqual([{ entity_type: "lancamento", entity_id: manual }]);
});
