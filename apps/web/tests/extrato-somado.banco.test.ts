/**
 * O extrato com o saldo somado no banco diz o mesmo que somar todos os lançamentos um a um
 * (MC19-02). Os lançamentos são sorteados, com semente fixa para a falha se repetir.
 */
import type { DiaCivil } from "@app/base/tempo";
import { respostaDoExtrato } from "@app/financas/contrato";
import { type Lancamento, resultadoDoMes, saldoDaConta, saldoTotal } from "@app/financas/dominio";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

/** Mulberry32: pequeno e repetível. */
function sorteio(semente: number) {
  let estado = semente;
  return (ate: number) => {
    estado = (estado + 0x6d2b79f5) | 0;
    let t = Math.imul(estado ^ (estado >>> 15), 1 | estado);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) % ate) as number;
  };
}

// O relógio de prova está em 16/03/2026: há passado, o dia de hoje e previsto.
const HOJE = "2026-03-16" as DiaCivil;
const MESES = ["2025-12", "2026-01", "2026-02", "2026-03", "2026-04"];

it.each([1, 2, 3])("semente %i: saldos, resultado e linhas do mês são os de antes", async (n) => {
  const sortear = sorteio(n);
  const pessoa = await ambiente.pessoa();
  const contas: { id: string; saldoInicial: number }[] = [];
  for (let i = 0; i < 1 + sortear(3); i++) {
    const conta = { id: ambiente.novoId() as string, saldoInicial: sortear(200_001) - 100_000 };
    contas.push(conta);
    await ambiente.comoAdmin(
      `INSERT INTO bank_accounts (owner_id, id, version, name, kind, initial_cents, created_at,
         changed_at, changed_channel)
       VALUES ($1, $2, 1, 'Sintética', 'corrente', $3, now() + make_interval(secs => $4), now(), 'web')`,
      [pessoa.titular, conta.id, conta.saldoInicial, i],
    );
  }

  const gravados: (Lancamento & { id: string; excluido: boolean })[] = [];
  for (let i = 0; i < 150; i++) {
    const de = sortear(contas.length + 1);
    const conta = contas[de]?.id ?? null;
    const outras = contas.filter(({ id }) => id !== conta);
    const transfere = conta !== null && outras.length > 0 && sortear(5) === 0;
    const mes = MESES[sortear(MESES.length)] as string;
    gravados.push({
      id: ambiente.novoId(),
      tipo: transfere ? "transferencia" : sortear(3) === 0 ? "entrada" : "saida",
      valor: 1 + sortear(500_000),
      dia: `${mes}-${String(1 + sortear(28)).padStart(2, "0")}` as DiaCivil,
      conta,
      destino: transfere ? (outras[sortear(outras.length)]?.id as string) : null,
      excluido: sortear(8) === 0,
    });
  }
  for (const l of gravados) {
    await ambiente.comoAdmin(
      `INSERT INTO ledger_entries (owner_id, id, kind, amount_cents, occurred_on, description,
         account_id, destination_id, origin, created_at, changed_at, changed_channel, deleted_at)
       VALUES ($1, $2, $3, $4, $5, 'Sintético', $6, $7, 'manual', now(), now(), 'web',
         CASE WHEN $8 THEN now() END)`,
      [pessoa.titular, l.id, l.tipo, l.valor, l.dia, l.conta, l.destino, l.excluido],
    );
  }

  const valem = gravados.filter(({ excluido }) => !excluido);
  for (const mes of MESES) {
    const resposta = await pessoa.consulta("extratoDoMes", { mes });
    const lido = respostaDoExtrato.parse(resposta.corpo.data);
    expect(lido.saldo, mes).toBe(saldoTotal(contas, valem, HOJE));
    expect(lido.contasBancarias.map(({ saldo }) => saldo)).toEqual(
      contas.map((conta) => saldoDaConta(conta, valem, HOJE)),
    );
    expect(lido.resultado, mes).toBe(resultadoDoMes(valem, mes, HOJE));
    expect(lido.lancamentos.map(({ id }) => id)).toEqual(
      valem
        .filter(({ dia }) => dia.startsWith(mes))
        .sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id))
        .map(({ id }) => id),
    );
  }
  // O Painel soma no banco pela mesma porta.
  const painel = (await pessoa.consulta("contasDoPainel")).corpo.data;
  expect(painel.saldo).toBe(saldoTotal(contas, valem, HOJE));
});
