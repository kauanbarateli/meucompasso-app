import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { tabelaDoConjunto } from "../base.ts";
import { modelos, projetarModelo } from "../custo.ts";
import { reunioes } from "../reunioes.ts";
import { estimarPedido, maxSaida } from "../rodada.ts";

const relatorio = readFileSync(
  new URL("../../../docs/provas/PR-10/relatorio.md", import.meta.url),
  "utf8",
);
const nomes: Record<string, string> = {
  "claude-haiku-5-5": "Claude Haiku 5.5",
  "claude-sonnet-5-6": "Claude Sonnet 5.6",
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6.1-terra": "GPT-6.1 Terra",
};
const numero = (v: number, casas: number) => v.toFixed(casas).replace(".", ",");

test("a tabela do conjunto sai do código", async () => {
  const tabela = await tabelaDoConjunto();
  assert.match(tabela, /\| Sem decisões \| 0 \| 0 \| não há \| 3 \|/);
  assert.ok(relatorio.includes(tabela), tabela);
});

test("os números do relatório são os do código", () => {
  const reservas = Object.keys(modelos).map((modelo) => {
    const reserva = reunioes.reduce((a, r) => a + estimarPedido(modelo, r).reserva, 0);
    const p = projetarModelo(modelo, { saidaMaxima: maxSaida });
    const colunas = [
      nomes[modelo],
      numero(p.semRaciocinio.porReuniao, 4),
      numero(p.semRaciocinio.total, 2),
      numero(p.comSaidaCheia.total, 2),
    ].join(" | ");
    assert.ok(relatorio.includes(`| ${colunas} |`), colunas);
    const linha = `| ${nomes[modelo]} | ${numero(reserva / 1_000_000, 6)} |`;
    assert.ok(relatorio.includes(linha), linha);
    return reserva;
  });
  const total = reservas.reduce((a, b) => a + b, 0);
  const porReuniao = projetarModelo("claude-haiku-5-5", { saidaMaxima: maxSaida });
  assert.ok(
    relatorio.includes(`US$ ${numero(porReuniao.semRaciocinio.porReuniao, 3)} por reunião`),
  );
  assert.ok(relatorio.includes(`US$ ${numero((total * 2) / 1_000_000, 6)}`), "teto");
  assert.ok(relatorio.includes(`comando.ts ${total * 2} `), "teto no comando");
});
