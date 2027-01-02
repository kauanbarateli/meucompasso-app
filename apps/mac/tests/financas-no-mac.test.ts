// @vitest-environment node
/** Finanças como a janela do app local as monta: sem serviço, com uma gravação por ação. */
import { montarAreaDeAgenda } from "@app/agenda/local";
import { fuso } from "@app/base/tempo";
import { respostaDaBusca } from "@app/busca/contrato";
import type { Comando, PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { areaDeAjustes } from "@app/conta/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  respostaDaConta,
  respostaDaPreviaDeExtrato,
  respostaDaPrevisao,
  respostaDasFaturas,
  respostaDasFinancasExcluidas,
  respostaDasImportacoes,
  respostaDasMetas,
  respostaDoExtrato,
  respostaDoMes,
  respostaDoOrcamento,
  respostaDoPainel,
  respostaDosCartoes,
  respostaDosGastos,
} from "../../../modules/financas/contrato.ts";
import type { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { ids, relogio } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

// O relógio fica parado numa segunda-feira de manhã no fuso dos testes.
const AGORA = "2026-03-15T20:00:00Z";
const HOJE = "2026-03-16";
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Disco = ReturnType<typeof armazemDoMac>;
type Campos = Record<string, unknown>;

const novos = (campos: Campos) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const restaurar = visto("deleted", true, false);

async function valer(
  dados: PortaDeDados,
  comando: string,
  id: string,
  versao: number | null,
  changes: Comando["changes"] = {},
) {
  const recibo = await enviar(dados, comando, id, versao, changes);
  expect(recibo).toMatchObject({ result: "applied" });
  return recibo;
}

async function criar(dados: PortaDeDados, comando: string, campos: Campos) {
  const id = ids.novo();
  await valer(dados, comando, id, null, novos(campos));
  return id;
}

const recusa = async (dados: PortaDeDados, comando: string, campos: Campos) =>
  (await enviar(dados, comando, ids.novo(), null, novos(campos))).code;

const extrato = async (dados: PortaDeDados, mes = "2026-03") =>
  respostaDoExtrato.parse(await dados.consultar("extratoDoMes", { mes }));
const doMes = async (dados: PortaDeDados, mes = "2026-03") =>
  respostaDoMes.parse(await dados.consultar("contasDoMes", { mes }));
const painel = async (dados: PortaDeDados) =>
  respostaDoPainel.parse(await dados.consultar("contasDoPainel"));
const conta = async (dados: PortaDeDados, id: string) => {
  const lida = respostaDaConta.parse(await dados.consultar("detalheDaConta", { id }));
  if (!lida) throw new Error("A conta sumiu.");
  return lida;
};
const faturas = async (dados: PortaDeDados, id: string) => {
  const lidas = respostaDasFaturas.parse(await dados.consultar("faturasDoCartao", { id }));
  if (!lidas) throw new Error("O cartão sumiu.");
  return lidas;
};
const metas = async (dados: PortaDeDados) =>
  respostaDasMetas.parse(await dados.consultar("metasDaConta")).metas;
const excluidas = async (dados: PortaDeDados) =>
  respostaDasFinancasExcluidas.parse(await dados.consultar("financasExcluidas")).itens;

const bancaria = (dados: PortaDeDados, name = "Banco Inventado", initial_cents = 100_000) =>
  criar(dados, "criarContaBancaria", { name, kind: "corrente", initial_cents });

const aPagar = (dados: PortaDeDados, name: string, amount_cents: number, due_on = HOJE) =>
  criar(dados, "criarContaAPagar", { name, amount_cents, due_on, alert_time: null });

const lancar = (dados: PortaDeDados, description: string, campos: Campos) =>
  criar(dados, "criarLancamento", {
    kind: "saida",
    amount_cents: 500,
    occurred_on: HOJE,
    description,
    category: null,
    account_id: null,
    destination_id: null,
    ...campos,
  });

const pagar = (valor: number, account_id: string | null) => ({
  ...visto("paid_on", null, HOJE),
  ...visto("amount_cents", valor, valor),
  ...visto("account_id", null, account_id),
});

const cartao = (dados: PortaDeDados) =>
  criar(dados, "criarCartao", { name: "Cartão Azul", closing_day: 20, due_day: 28 });

const comprar = (card_id: string, amount_cents = 10_000, installments = 3) => ({
  card_id,
  description: "Sofá",
  category: "moradia",
  amount_cents,
  installments,
  bought_on: HOJE,
});

const mensal = (dados: PortaDeDados, name: string, starts_on: string) =>
  criar(dados, "criarRepeticao", {
    name,
    amount_cents: 2_000,
    frequency: "mensal",
    starts_on,
    until_on: null,
    alert_time: null,
  });

const ocultar = (dados: PortaDeDados) =>
  valer(dados, "mudarValoresOcultos", ESTE_MAC, 1, visto("hidden", false, true));

const linhas = async (disco: Disco) => (await disco.porta.carregar()).linhas;
/** A cópia de segurança é o banco inteiro: restaurada, vira o banco de outro aparelho. */
const copiaDe = async (disco: Disco) =>
  (await linhas(disco)).map(({ id, valor }) => [id, valor] as const);

/** A falha não deixa nada pela metade, e o mesmo pedido entra depois, numa gravação só. */
async function inteiroOuNada(
  um: ReturnType<typeof aparelho>,
  dados: PortaDeDados,
  comeco: string,
  pedido: [string, string, number | null, Comando["changes"]],
) {
  const antes = um.disco.conteudo();
  um.falharAoGravar(comeco);
  await expect(enviar(dados, ...pedido)).rejects.toMatchObject({ codigo: "falha_no_disco" });
  expect(um.disco.conteudo()).toEqual(antes);
  const feitas = um.disco.gravacoes.length;
  await valer(dados, ...pedido);
  expect(um.disco.gravacoes).toHaveLength(feitas + 1);
}

describe("contas, lançamentos e saldo", () => {
  it("dá baixa com o lançamento dela e desfaz os dois juntos", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const banco = await bancaria(dados);
    const luz = await aPagar(dados, "Luz", 12_345);
    expect((await painel(dados)).linhas).toMatchObject([{ nome: "Luz", valor: 12_345 }]);

    await inteiroOuNada(um, dados, "copia.pagamento_de_conta~", [
      "pagarConta",
      luz,
      1,
      pagar(12_345, banco),
    ]);
    expect(await conta(dados, luz)).toMatchObject({ pagaEm: HOJE, contaBancaria: banco });
    expect(await extrato(dados)).toMatchObject({
      saldo: 87_655,
      lancamentos: [{ tipo: "saida", valor: 12_345, daBaixa: true }],
    });
    // Pagar de novo o mesmo não cria outro lançamento.
    await valer(dados, "pagarConta", luz, 2, {
      ...visto("paid_on", HOJE, HOJE),
      ...visto("amount_cents", 12_345, 12_345),
    });
    expect((await extrato(dados)).lancamentos).toHaveLength(1);

    const { version } = await conta(dados, luz);
    await valer(dados, "desfazerPagamento", luz, version, visto("paid_on", HOJE, null));
    expect(await conta(dados, luz)).toMatchObject({ pagaEm: null });
    expect(await extrato(dados)).toMatchObject({ saldo: 100_000, lancamentos: [] });
    // Pagamento desfeito não é item das Excluídas.
    expect(await excluidas(dados)).toEqual([]);
  });

  it("soma o que falta pagar e receber no mês", async () => {
    const dados = aparelho().abrir();
    await aPagar(dados, "Luz", 12_345, "2026-03-20");
    await aPagar(dados, "Atrasada", 1_000, "2026-02-01");
    await criar(dados, "criarContaAPagar", {
      name: "Serviço",
      amount_cents: 7_000,
      due_on: "2026-03-25",
      alert_time: null,
      direction: "receber",
    });
    expect(await doMes(dados)).toMatchObject({ aPagar: 12_345, vencidasAPagar: 1_000 });
    expect(
      respostaDaPrevisao.parse(await dados.consultar("previsaoDoMes", { mes: "2026-03" })),
    ).toMatchObject({ aReceber: 7_000, aPagar: 13_345 });
  });

  it("transfere sem mudar o total, numa gravação só", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const origem = await bancaria(dados);
    const destino = await bancaria(dados, "Cofrinho", 0);
    await inteiroOuNada(um, dados, "copia.lancamento~", [
      "criarLancamento",
      ids.novo(),
      null,
      novos({
        kind: "transferencia",
        amount_cents: 25_000,
        occurred_on: HOJE,
        description: "Reserva",
        category: null,
        account_id: origem,
        destination_id: destino,
      }),
    ]);
    const { saldo, contasBancarias } = await extrato(dados);
    expect(saldo).toBe(100_000);
    // O relógio parado dá o mesmo instante às duas contas: a ordem entre elas não se confere.
    expect(Object.fromEntries(contasBancarias.map((c) => [c.id, c.saldo]))).toEqual({
      [origem]: 75_000,
      [destino]: 25_000,
    });
  });

  it("recusa conta bancária que não existe e pagamento no futuro", async () => {
    const dados = aparelho().abrir();
    const luz = await aPagar(dados, "Luz", 100);
    expect(
      await recusa(dados, "criarLancamento", {
        kind: "saida",
        amount_cents: 1,
        occurred_on: HOJE,
        description: "Nada",
        category: null,
        account_id: ids.novo(),
        destination_id: null,
      }),
    ).toBe("conta_indisponivel");
    const recibo = await enviar(dados, "pagarConta", luz, 1, visto("paid_on", null, "2026-04-01"));
    expect(recibo.code).toBe("pagamento_no_futuro");
  });
});

describe("orçamento, metas e cartões", () => {
  it("compara o gasto do mês com o orçamento e soma os aportes da meta", async () => {
    const dados = aparelho().abrir();
    await lancar(dados, "Feira", { amount_cents: 2_500, category: "alimentacao" });
    await criar(dados, "criarOrcamento", { month: "2026-03", limits: { alimentacao: 10_000 } });
    const { orcamento } = respostaDoOrcamento.parse(
      await dados.consultar("orcamentoDoMes", { mes: "2026-03" }),
    );
    expect(orcamento).toMatchObject({ limite: 10_000, gasto: 2_500, porcentagem: 25 });

    const meta = await criar(dados, "criarMeta", {
      name: "Viagem",
      target_cents: 100_000,
      due_on: "2026-12-01",
    });
    await criar(dados, "registrarAporte", {
      goal_id: meta,
      amount_cents: 30_000,
      contributed_on: HOJE,
    });
    expect(await metas(dados)).toMatchObject([{ separado: 30_000, porcentagem: 30 }]);
  });

  it("grava compra e parcelas juntas, e o pagamento da fatura com o lançamento", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const banco = await bancaria(dados);
    const azul = await cartao(dados);
    await inteiroOuNada(um, dados, "copia.itemdafatura~", [
      "criarCompra",
      ids.novo(),
      null,
      novos(comprar(azul)),
    ]);
    const lidas = await faturas(dados, azul);
    expect(lidas.totalAberto).toBe(10_000);
    const parcelas = lidas.faturas.flatMap((fatura) => fatura.itens.map((item) => item.valor));
    expect(parcelas).toHaveLength(3);
    expect(parcelas.reduce<number>((soma, valor) => soma + (valor ?? 0), 0)).toBe(10_000);
    expect(parcelas.every(Number.isInteger)).toBe(true);
    // Comprar ainda não é gastar.
    expect((await extrato(dados)).saldo).toBe(100_000);

    const primeira = lidas.faturas[0]?.aberto ?? 0;
    const pagamento = ids.novo();
    await inteiroOuNada(um, dados, "copia.pagamentodefatura~", [
      "pagarFatura",
      pagamento,
      null,
      novos({
        card_id: azul,
        amount_cents: primeira,
        paid_on: HOJE,
        account_id: banco,
        ledger_id: null,
        open_cents: 10_000,
      }),
    ]);
    expect((await faturas(dados, azul)).totalAberto).toBe(10_000 - primeira);
    expect((await extrato(dados)).saldo).toBe(100_000 - primeira);
    const { gastos } = respostaDosGastos.parse(
      await dados.consultar("gastosDoPeriodo", { periodo: "mes" }),
    );
    expect(gastos).toMatchObject({ total: primeira });

    await valer(dados, "desfazerPagamentoDeFatura", pagamento, 1, visto("undone", false, true));
    expect((await faturas(dados, azul)).totalAberto).toBe(10_000);
    expect((await extrato(dados)).saldo).toBe(100_000);
  });
});

describe("repetição", () => {
  const MESES = [
    ...["03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m) => `2026-${m}`),
    ...["01", "02", "03", "04", "05", "06", "07"].map((m) => `2027-${m}`),
  ];
  const porMes = async (dados: PortaDeDados) => {
    const contagem: number[] = [];
    for (const mes of MESES) contagem.push((await doMes(dados, mes)).contas.length);
    return contagem;
  };

  it("nasce até doze meses à frente, segue ao abrir e não duplica ao reabrir", async () => {
    const um = aparelho();
    await mensal(um.abrir(), "Aluguel", "2026-03-20");
    // Março de 2026 a fevereiro de 2027: o vencimento de março de 2027 passa dos doze meses.
    expect(await porMes(um.abrir())).toEqual(MESES.map((_, i) => (i < 12 ? 1 : 0)));
    const feitas = um.disco.gravacoes.length;
    await doMes(um.abrir());
    expect(um.disco.gravacoes).toHaveLength(feitas);

    vi.setSystemTime(new Date("2026-06-15T20:00:00Z"));
    const dados = um.abrir();
    expect(await porMes(dados)).toEqual(MESES.map((_, i) => (i < 15 ? 1 : 0)));
    const depois = um.disco.gravacoes.length;
    expect(await porMes(um.abrir())).toEqual(MESES.map((_, i) => (i < 15 ? 1 : 0)));
    expect(um.disco.gravacoes).toHaveLength(depois);
  });

  it("gera em lotes o que não cabe num pedido só, e tenta de novo o que falhou", async () => {
    const um = aparelho();
    const dados = um.abrir();
    for (let vez = 0; vez < 12; vez++)
      await criar(dados, "criarRepeticao", {
        name: `Semanal ${vez}`,
        amount_cents: 100,
        frequency: "semanal",
        starts_on: HOJE,
        until_on: null,
        alert_time: null,
      });
    const quantas = async () =>
      (await linhas(um.disco)).filter(({ id }) => id.startsWith("copia.contaapagar~")).length;
    const antes = await quantas();

    vi.setSystemTime(new Date("2027-03-15T20:00:00Z"));
    um.falharAoGravar("copia.contaapagar~");
    const outra = um.abrir();
    // A primeira consulta espera a tentativa que falha; a segunda tenta outra vez.
    await doMes(outra, "2027-04");
    expect(await quantas()).toBe(antes);
    await doMes(outra, "2027-04");
    const depois = await quantas();
    // Um ano a mais de semanas em doze repetições passa de um lote de 500.
    expect(depois - antes).toBeGreaterThan(500);
    await doMes(um.abrir(), "2027-04");
    expect(await quantas()).toBe(depois);
  });
});

describe("importação de extrato", () => {
  const CSV = [
    "data;descricao;valor",
    "10/03/2026;Mercado;-50,00",
    "11/03/2026;Salario;1000,00",
    "12/03/2026;Conta de luz;-123,45",
  ].join("\n");
  const MAPA = {
    colunas: { dia: 0, descricao: 1, valor: 2 },
    data: "dia_mes_ano",
    decimal: ",",
    sinalPositivo: "entrada",
    primeiraLinha: "cabecalho",
    separador: ";",
  };

  const previa = async (dados: PortaDeDados, account_id: string, csv = CSV) =>
    respostaDaPreviaDeExtrato.parse(
      await dados.consultarComCorpo?.("extratos/previa", {
        account_id,
        format: "csv",
        content: btoa(csv),
        mapping: MAPA,
      }),
    );
  const pedido = (account_id: string, choices: unknown[], csv = CSV) =>
    novos({ account_id, format: "csv", content: btoa(csv), mapping: MAPA, choices });

  /** A linha da luz baixa a conta em aberto; as outras viram lançamentos. */
  async function preparar(dados: PortaDeDados) {
    const banco = await bancaria(dados);
    const luz = await aPagar(dados, "Luz", 12_345, "2026-03-12");
    await lancar(dados, "Feito à mão", { amount_cents: 700, account_id: banco });
    const { linhas: lidas } = await previa(dados, banco);
    expect(lidas.map((linha) => linha.situacao)).toEqual(["nova", "nova", "possivel_vinculo"]);
    const escolhas = lidas.map((linha) =>
      linha.situacao === "possivel_vinculo"
        ? {
            line: linha.linha,
            action: "vincular",
            target_id: luz,
            target_version: linha.possiveis[0]?.version,
          }
        : { line: linha.linha, action: "criar" },
    );
    return { banco, luz, escolhas };
  }

  it("entra inteira, aponta o que já existe e a reversão desfaz só o que ela criou", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const { banco, luz, escolhas } = await preparar(dados);
    const lote = ids.novo();
    await inteiroOuNada(um, dados, "copia.lote_extrato~", [
      "importarExtrato",
      lote,
      null,
      pedido(banco, escolhas),
    ]);
    const importado = 100_000 - 700 - 5_000 + 100_000 - 12_345;
    expect((await extrato(dados)).saldo).toBe(importado);
    expect(await conta(dados, luz)).toMatchObject({ pagaEm: "2026-03-12" });

    const outra = await previa(dados, banco);
    expect(outra.linhas.map((linha) => linha.situacao)).toEqual([
      "conhecida",
      "conhecida",
      "conhecida",
    ]);
    const denovo = await enviar(dados, "importarExtrato", ids.novo(), null, pedido(banco, []));
    expect(denovo.code).toBe("extrato_ja_importado");
    expect((await extrato(dados)).saldo).toBe(importado);

    const lidas = respostaDasImportacoes.parse(
      await dados.consultar("importacoesDeExtrato", { id: banco }),
    );
    expect(lidas?.lotes).toMatchObject([{ gravados: 2, vinculados: 1, baixas: 1 }]);
    await valer(dados, "reverterExtrato", lote, 1, visto("reverted", false, true));
    expect(await extrato(dados)).toMatchObject({
      saldo: 99_300,
      lancamentos: [{ descricao: "Feito à mão" }],
    });
    expect(await conta(dados, luz)).toMatchObject({ pagaEm: null });
    // O que a reversão tirou volta importando, não pelas Excluídas.
    expect(await excluidas(dados)).toEqual([]);
    expect((await previa(dados, banco)).linhas.map((linha) => linha.situacao)).toEqual([
      "nova",
      "nova",
      "possivel_vinculo",
    ]);
  });

  it("recusa inteiro o que não cabe numa gravação, e aceita um extrato de 500 linhas", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const banco = await bancaria(dados);
    const arquivo = (quantas: number) =>
      [
        "data;descricao;valor",
        ...Array.from({ length: quantas }, (_, n) => `10/03/2026;Compra inventada ${n};-1,00`),
      ].join("\n");
    const escolhas = (quantas: number) =>
      Array.from({ length: quantas }, (_, n) => ({ line: n + 2, action: "criar" }));

    const grande = await enviar(
      dados,
      "importarExtrato",
      ids.novo(),
      null,
      pedido(banco, [], arquivo(3_000)),
    );
    expect(grande.code).toBe("extrato_grande_demais");
    expect(await extrato(dados)).toMatchObject({ saldo: 100_000, lancamentos: [] });
    expect(await dados.consultar("importacoesDeExtrato", { id: banco })).toMatchObject({
      lotes: [],
    });

    await valer(
      dados,
      "importarExtrato",
      ids.novo(),
      null,
      pedido(banco, escolhas(500), arquivo(500)),
    );
    expect((await extrato(dados)).saldo).toBe(50_000);
  });
});

describe("Excluídas e valores ocultos", () => {
  async function excluirDeTudo(dados: PortaDeDados) {
    const banco = await bancaria(dados);
    const avulsa = await aPagar(dados, "Avulsa", 1_000);
    await valer(dados, "pagarConta", avulsa, 1, pagar(1_000, banco));
    await valer(dados, "excluirContaAPagar", avulsa, 2);
    await mensal(dados, "Aluguel", "2026-03-20");
    const aluguel = (await doMes(dados)).contas.find(({ nome }) => nome === "Aluguel");
    await valer(dados, "excluirContaAPagar", aluguel?.id ?? "", aluguel?.version ?? 0);
    const cafe = await lancar(dados, "Café", { account_id: banco });
    await valer(dados, "excluirLancamento", cafe, 1);

    const azul = await cartao(dados);
    const sofa = await criar(dados, "criarCompra", comprar(azul));
    await valer(dados, "excluirCompra", sofa, 1);
    const juros = await criar(dados, "lancarNaFatura", {
      card_id: azul,
      kind: "juros",
      description: "Juros do mês",
      category: "juros",
      amount_cents: 100,
      invoice_month: "2026-03",
    });
    await valer(dados, "excluirItemDaFatura", juros, 1);

    const meta = (name: string) =>
      criar(dados, "criarMeta", { name, target_cents: 5_000, due_on: "2026-12-01" });
    const aporte = (goal_id: string) =>
      criar(dados, "registrarAporte", { goal_id, amount_cents: 300, contributed_on: HOJE });
    const viagem = await meta("Viagem");
    await aporte(viagem);
    await valer(dados, "excluirMeta", viagem, 1);
    const reserva = await meta("Reserva");
    await valer(dados, "excluirAporte", await aporte(reserva), 1);
    return { banco, azul, cafe };
  }

  it("lista, restaura e esvazia sem mudar o que continua vivo", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const { azul, cafe } = await excluirDeTudo(dados);
    const itens = await excluidas(dados);
    expect(itens.map(({ tipo, nome }) => `${tipo} ${nome}`).sort()).toEqual(
      [
        "aporte Reserva",
        "compra Sofá",
        "contaAPagar Aluguel",
        "contaAPagar Avulsa",
        "itemDaFatura Juros do mês",
        "lancamento Café",
        "meta Viagem",
      ].sort(),
    );

    const doCafe = itens.find(({ id }) => id === cafe);
    await valer(dados, "restaurarLancamento", cafe, doCafe?.version ?? 0, restaurar);
    expect((await extrato(dados)).saldo).toBe(98_500);
    await valer(dados, "excluirLancamento", cafe, (doCafe?.version ?? 0) + 1);

    const vivo = async () => ({
      extrato: (await extrato(dados)).saldo,
      lancamentos: (await extrato(dados)).lancamentos.map(({ descricao }) => descricao),
      fatura: (await faturas(dados, azul)).totalAberto,
      metas: (await metas(dados)).map(({ nome, separado }) => ({ nome, separado })),
    });
    const antes = await vivo();
    expect(antes).toMatchObject({ extrato: 99_000, lancamentos: ["Avulsa"], fatura: 0 });

    await inteiroOuNada(um, dados, "copia.lancamento~", [
      "esvaziarFinancasExcluidas",
      ESTE_MAC,
      null,
      {},
    ]);
    expect(await excluidas(dados)).toEqual([]);
    expect(await vivo()).toEqual(antes);
    // A ocorrência esvaziada não nasce de novo.
    vi.setSystemTime(new Date("2026-03-17T20:00:00Z"));
    const outra = um.abrir();
    expect((await doMes(outra)).contas.map(({ nome }) => nome)).toEqual([]);
    expect((await doMes(outra, "2026-04")).contas.map(({ nome }) => nome)).toEqual(["Aluguel"]);
    expect(await excluidas(outra)).toEqual([]);
  });

  it("não mostra valor no Painel, na busca nem nas Excluídas quando estão ocultos", async () => {
    const dados = aparelho().abrir();
    const banco = await bancaria(dados);
    await aPagar(dados, "Luz", 12_345);
    await lancar(dados, "Feira do bairro", { account_id: banco });
    const fora = await lancar(dados, "Pão", {});
    await valer(dados, "excluirLancamento", fora, 1);
    await cartao(dados);

    const achados = async () => {
      for (let vez = 0; vez < 200; vez++) {
        const resposta = respostaDaBusca.parse(await dados.consultar("buscar", { termo: "feira" }));
        if (!resposta.preparando) return resposta.grupos.flatMap(({ itens }) => itens);
      }
      throw new Error("A busca não terminou de se preparar.");
    };
    expect(await achados()).toHaveLength(1);

    await ocultar(dados);
    expect(await achados()).toEqual([]);
    expect(await painel(dados)).toMatchObject({
      oculto: true,
      saldo: null,
      linhas: [{ nome: "Luz", valor: null }],
    });
    expect(await extrato(dados)).toMatchObject({ saldo: null, resultado: null, lancamentos: [] });
    expect(await dados.consultar("gastosDoPeriodo", { periodo: "mes" })).toMatchObject({
      gastos: null,
    });
    expect(await dados.consultar("orcamentoDoMes", {})).toMatchObject({ orcamento: null });
    expect(await metas(dados)).toEqual([]);
    expect(respostaDosCartoes.parse(await dados.consultar("cartoes"))).toMatchObject({
      faltaPagar: null,
      cartoes: [{ proxima: null, credito: null }],
    });
    expect(await excluidas(dados)).toMatchObject([{ nome: "Pão", valor: null }]);
  });
});

describe("dados e cópia de antes de Finanças", () => {
  it("abre igual, sem gravar, e a cópia leva a área nova", async () => {
    const um = aparelho();
    const antigo = abrirDadosLocais({
      conta: ESTE_MAC,
      armazem: um.disco.porta,
      areas: [
        montarAreaDeTarefas({ excluidasVencem: false }),
        montarAreaDeAgenda(),
        areaDeAjustes(ESTE_MAC),
      ],
      relogio,
      fuso: () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone),
    });
    const tarefa = await criar(antigo, "criarTarefa", {
      title: "Regar",
      description: "",
      due_on: HOJE,
    });

    const antes = await linhas(um.disco);
    const feitas = um.disco.gravacoes.length;
    const restaurado = aparelho(await copiaDe(um.disco));
    for (const { abrir, disco } of [um, restaurado]) {
      const dados = abrir();
      expect(await dados.consultar("listaDeTarefas")).toMatchObject({
        tarefas: [{ id: tarefa }],
      });
      expect(await doMes(dados)).toMatchObject({ contas: [], aPagar: 0 });
      expect(await extrato(dados)).toMatchObject({ contasBancarias: [], lancamentos: [] });
      expect(await excluidas(dados)).toEqual([]);
      expect(await linhas(disco)).toEqual(antes);
    }
    expect(um.disco.gravacoes).toHaveLength(feitas);

    const dados = restaurado.abrir();
    await bancaria(dados);
    await aPagar(dados, "Luz", 100);
    const outro = aparelho(await copiaDe(restaurado.disco)).abrir();
    expect(await extrato(outro)).toMatchObject({ saldo: 100_000 });
    expect((await doMes(outro)).contas).toMatchObject([{ nome: "Luz", valor: 100 }]);
  });
});
