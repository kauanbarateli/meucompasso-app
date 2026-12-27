import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  conferirGravacaoNaLista,
  conferirMarcas,
  duranteAJanela,
  extratoSintetico,
  montarRelatorio,
  percentil,
  relatorioTexto,
} from "./medidas.ts";

test("percentis usam posto mais próximo sem alterar a amostra", () => {
  const numeros = [4, 1, 3, 2];
  assert.equal(percentil(numeros, 0.5), 2);
  assert.equal(percentil(numeros, 0.95), 4);
  assert.equal(percentil(numeros, 0.99), 4);
  assert.deepEqual(numeros, [4, 1, 3, 2]);
  assert.equal(percentil([], 0.95), null);
  assert.throws(() => percentil([NaN], 0.5));
});

test("marca de outra conta em resposta aninhada interrompe sem reproduzir conteúdo", () => {
  const marcas = ["MC29_A_7f", "MC29_B_9d"] as const;
  conferirMarcas({ dados: ["MC29_A_7f"] }, marcas[0], marcas);
  assert.throws(
    () => conferirMarcas({ dados: [{ texto: marcas[1] }] }, marcas[0], marcas),
    /Marca de outra conta/,
  );
  assert.throws(() => conferirMarcas({}, marcas[0], [marcas[0], marcas[0]]));
});

test("relatório preserva ausência de medição em JSON e texto", () => {
  const relatorio = montarRelatorio({
    ambiente: "local",
    versao: "abc",
    volume: 25,
    duracoes: [],
    erros: 0,
  });
  assert.equal(relatorio.primeiro_bloco_ms.p95, null);
  assert.equal(relatorio.conexoes, null);
  assert.match(relatorioTexto(relatorio), /conexoes: não medido/);
  assert.deepEqual(JSON.parse(JSON.stringify(relatorio)), relatorio);
});

test("releitura recusa ausência e duplicação, inclusive com identificador diferente", () => {
  const lista = [{ id: "um", title: "marca-um" }];
  conferirGravacaoNaLista(lista, "um", "marca-um");
  assert.throws(() => conferirGravacaoNaLista([], "um", "marca-um"));
  assert.throws(() =>
    conferirGravacaoNaLista([...lista, { id: "dois", title: "marca-um" }], "um", "marca-um"),
  );
  assert.throws(() => conferirGravacaoNaLista([...lista, ...lista], "um", "marca-um"));
});

test("conta só os pedidos que se sobrepõem à janela do trabalho pesado", () => {
  const amostras = [
    { inicio: 0, ms: 50 },
    { inicio: 90, ms: 20 },
    { inicio: 150, ms: 400 },
    { inicio: 300, ms: 10 },
  ];
  assert.deepEqual(duranteAJanela(amostras, 100, 200), {
    pedidos: 2,
    p50_ms: 20,
    p95_ms: 400,
    maximo_ms: 400,
  });
});

test("o extrato sintético tem uma linha distinta por gasto, com a marca", () => {
  const linhas = extratoSintetico("marca", 250, new Date("2026-03-16T12:00:00Z"))
    .trim()
    .split("\n");
  assert.equal(linhas.length, 251);
  assert.equal(linhas[1], "16/03/2026;marca linha 1;-1,00");
  assert.equal(new Set(linhas).size, 251);
});
