// @vitest-environment node
/** Junção 6: o que só aparece com Finanças, Avisos, busca e primeira abertura no mesmo banco. */
import { fuso } from "@app/base/tempo";
import { montarAreaDeAgenda } from "@app/agenda/local";
import type { Comando, PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { areaDeAjustes } from "@app/conta/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ids, relogio } from "../local/pagina/dados.ts";
import { advance, type Choice, type Progress } from "../local/pagina/modelos.ts";
import { aparelho, enviar, mandar } from "./aparelho-de-teste.ts";

const AGORA = "2026-03-02T12:00:00.000Z";
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";
type Campos = Record<string, unknown>;
type Mac = ReturnType<typeof aparelho>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
  vi.stubEnv("TZ", "America/Sao_Paulo");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const novos = (campos: Campos) =>
  Object.fromEntries(Object.entries(campos).map(([n, next]) => [n, { next }])) as Comando["changes"];
async function criar(dados: PortaDeDados, comando: string, campos: Campos) {
  const id = ids.novo();
  expect(await enviar(dados, comando, id, null, novos(campos))).toMatchObject({
    result: "applied",
  });
  return id;
}
const passo = (dados: PortaDeDados) => dados.consultar("primeiraAbertura") as Promise<Progress>;
const avisos = async (dados: PortaDeDados) =>
  ((await dados.consultar("proximasNotificacoes")) as { notificacoes: { id: string; item: string }[] })
    .notificacoes;
const contas = async (dados: PortaDeDados, mes: string) =>
  ((await dados.consultar("contasDoMes", { mes })) as { contas: { id: string; nome: string }[] })
    .contas;
const saldo = async (dados: PortaDeDados) =>
  ((await dados.consultar("extratoDoMes", { mes: "2026-03" })) as { saldo: number }).saldo;
async function achados(dados: PortaDeDados, termo: string) {
  for (let vez = 0; vez < 200; vez++) {
    const r = (await dados.consultar("buscar", { termo })) as {
      preparando: boolean;
      grupos: { itens: { id: string }[] }[];
    };
    if (!r.preparando) return r.grupos.flatMap(({ itens }) => itens.map(({ id }) => id));
  }
  throw new Error("A busca não terminou de preparar.");
}
/** O recibo de uma recusa fica no banco; o resto não pode mudar. */
const conteudo = (mac: Mac) =>
  mac.disco.conteudo().filter(([id]) => id !== "marcos" && !id.startsWith("copia.recibo~"));
const copiar = (mac: Mac) =>
  mac.disco.conteudo().map(([id, valor]) => [id, JSON.parse(valor)] as const);

/** Tudo o que a janela lê ao abrir. */
async function abrirTudo(dados: PortaDeDados) {
  for (const mes of ["2026-03", "2027-02"]) await contas(dados, mes);
  await dados.consultar("extratoDoMes", { mes: "2026-03" });
  await dados.consultar("contasDoPainel");
  await dados.consultar("financasExcluidas");
  await dados.consultar("centralDeAvisos");
  await avisos(dados);
  await achados(dados, "nada");
}

async function escolher(dados: PortaDeDados, modelo: Choice) {
  await mandar(dados, advance(dados.conta, await passo(dados), "model"));
  await mandar(dados, advance(dados.conta, await passo(dados), "backup", modelo));
  return advance(dados.conta, await passo(dados), "done");
}

const repetir = (dados: PortaDeDados, name: string) =>
  criar(dados, "criarRepeticao", {
    name,
    amount_cents: 2_000,
    frequency: "mensal",
    starts_on: "2026-03-10",
    until_on: null,
    alert_time: "10:00",
  });

it("banco vazio: abrir todas as áreas não grava e a primeira abertura continua", async () => {
  const mac = aparelho();
  const dados = mac.abrir();
  await abrirTudo(dados);
  expect((await passo(dados)).step).toBe("start");
  expect(mac.disco.gravacoes).toHaveLength(0);
  await abrirTudo(mac.abrir());
  expect((await passo(mac.abrir())).step).toBe("start");
  expect(mac.disco.gravacoes).toHaveLength(0);
});

it("cada área nova, sozinha, já conta como dado e fecha os modelos", async () => {
  const semear: [string, (dados: PortaDeDados) => Promise<unknown>][] = [
    ["conta a pagar", (d) =>
      criar(d, "criarContaAPagar", {
        name: "Luz",
        amount_cents: 100,
        due_on: "2026-03-05",
        alert_time: null,
      })],
    ["conta bancária", (d) =>
      criar(d, "criarContaBancaria", { name: "Banco", kind: "corrente", initial_cents: 100 })],
    ["repetição", (d) => repetir(d, "Aluguel")],
  ];
  for (const [nome, criarUm] of semear) {
    const mac = aparelho();
    const dados = mac.abrir();
    const pendente = await escolher(dados, "home");
    await criarUm(dados);
    expect((await passo(dados)).step, nome).toBe("done");
    const antes = conteudo(mac);
    expect((await mandar(dados, pendente)).result, nome).not.toBe("applied");
    expect(conteudo(mac), nome).toEqual(antes);
    expect((await passo(aparelho(copiar(mac)).abrir())).step, nome).toBe("done");
  }
});

it("cópia antiga, só com tarefas, abre sem modelo e sem gravar; depois nada duplica", async () => {
  const mac = aparelho();
  const antigo = abrirDadosLocais({
    conta: ESTE_MAC,
    armazem: mac.disco.porta,
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false }),
      montarAreaDeAgenda(),
      areaDeAjustes(ESTE_MAC),
    ],
    relogio,
    fuso: () => fuso("America/Sao_Paulo"),
  });
  const tarefa = await criar(antigo, "criarTarefa", {
    title: "Regar jardim",
    description: "",
    due_on: "2026-03-03",
  });

  const novo = aparelho(copiar(mac));
  const antes = novo.disco.conteudo();
  const dados = novo.abrir();
  expect((await passo(dados)).step).toBe("done");
  await abrirTudo(dados);
  expect(await achados(dados, "jardim")).toEqual([tarefa]);
  expect(novo.disco.conteudo()).toEqual(antes);

  await repetir(dados, "Aluguel do jardim");
  const marco = await contas(dados, "2026-03");
  expect(marco).toHaveLength(1);
  const fila = await avisos(dados);
  expect(new Set(fila.map(({ id }) => id)).size).toBe(fila.length);
  expect(fila.map(({ item }) => item)).toContain(marco[0]?.id);

  // Reabrir, e restaurar a cópia, devolvem a mesma lista sem gravar outra vez.
  for (const outro of [novo, aparelho(copiar(novo))]) {
    const feitas = outro.disco.gravacoes.length;
    const aberto = outro.abrir();
    await abrirTudo(aberto);
    expect(await contas(aberto, "2026-03")).toEqual(marco);
    expect(await avisos(aberto)).toEqual(fila);
    expect(outro.disco.gravacoes).toHaveLength(feitas);
  }
});

it("cópia de antes de a repetição andar: restaurada, completa os meses uma vez só", async () => {
  const mac = aparelho();
  await repetir(mac.abrir(), "Aluguel");
  const copia = copiar(mac);
  vi.setSystemTime(new Date("2026-06-02T12:00:00.000Z"));
  await abrirTudo(mac.abrir());
  const meses = ["2026-03", "2026-12", "2027-02", "2027-05", "2027-06"];
  const ler = async (m: Mac) => {
    const dados = m.abrir();
    const lidas: string[][] = [];
    for (const mes of meses) lidas.push((await contas(dados, mes)).map(({ id }) => id));
    return lidas;
  };
  const daqui = await ler(mac);
  const restaurado = aparelho(copia);
  expect(await ler(restaurado)).toEqual(daqui);
  expect(await ler(restaurado)).toEqual(daqui);
  expect(daqui.slice(0, 4).map((m) => m.length)).toEqual([1, 1, 1, 1]);
});

it("excluído some da fila de avisos e da busca, e a conta volta igual ao restaurar", async () => {
  const mac = aparelho();
  const dados = mac.abrir();
  const luz = await criar(dados, "criarContaAPagar", {
    name: "Energia inventada",
    amount_cents: 12_345,
    due_on: "2026-03-05",
    alert_time: "10:00",
  });
  const fila = await avisos(dados);
  expect(fila.map(({ item }) => item)).toEqual([luz]);
  const gasto = await criar(dados, "criarLancamento", {
    kind: "saida",
    amount_cents: 500,
    occurred_on: "2026-03-01",
    description: "Energia da oficina",
    category: null,
    account_id: null,
    destination_id: null,
  });
  expect(await achados(dados, "energia")).toEqual([gasto]);
  expect((await enviar(dados, "excluirLancamento", gasto, 1, {})).result).toBe("applied");

  expect((await enviar(dados, "excluirContaAPagar", luz, 1, {})).result).toBe("applied");
  for (const d of [dados, mac.abrir(), aparelho(copiar(mac)).abrir()]) {
    expect(await avisos(d)).toEqual([]);
    expect(await achados(d, "energia")).toEqual([]);
  }
  expect(
    (
      await enviar(dados, "restaurarContaAPagar", luz, 2, {
        deleted: { seen: true, next: false },
      })
    ).result,
  ).toBe("applied");
  expect(await avisos(dados)).toEqual(fila);
});

it("modelo, dinheiro e extrato no mesmo banco: somas certas e importação repetida recusada", async () => {
  const mac = aparelho();
  const dados = mac.abrir();
  expect((await mandar(dados, await escolher(dados, "work"))).result).toBe("applied");
  const daAbertura = mac.disco.conteudo().length;
  const banco = await criar(dados, "criarContaBancaria", {
    name: "Banco Inventado",
    kind: "corrente",
    initial_cents: 100_000,
  });
  const csv = "data;descricao;valor\n01/03/2026;Mercado;-50,10\n01/03/2026;Salario;1000,20";
  const pedido = (choices: unknown[]) =>
    novos({
      account_id: banco,
      format: "csv",
      content: btoa(csv),
      mapping: {
        colunas: { dia: 0, descricao: 1, valor: 2 },
        data: "dia_mes_ano",
        decimal: ",",
        sinalPositivo: "entrada",
        primeiraLinha: "cabecalho",
        separador: ";",
      },
      choices,
    });
  const escolhas = [
    { line: 2, action: "criar" },
    { line: 3, action: "criar" },
  ];
  expect((await enviar(dados, "importarExtrato", ids.novo(), null, pedido(escolhas))).result).toBe(
    "applied",
  );
  const certo = 100_000 - 5_010 + 100_020;
  expect(await saldo(dados)).toBe(certo);

  const antes = conteudo(mac);
  for (const abrir of [() => dados, () => mac.abrir()])
    expect(
      (await enviar(abrir(), "importarExtrato", ids.novo(), null, pedido(escolhas))).result,
    ).not.toBe("applied");
  expect(conteudo(mac)).toEqual(antes);
  const restaurado = aparelho(copiar(mac)).abrir();
  expect(await saldo(restaurado)).toBe(certo);
  expect((await passo(restaurado)).step).toBe("done");
  expect(await achados(restaurado, "mercado")).toHaveLength(1);
  expect(mac.disco.conteudo().length).toBeGreaterThan(daAbertura);
});
