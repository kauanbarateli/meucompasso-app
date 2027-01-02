/**
 * O mesmo envelope no serviço e no app local, com o mesmo relógio: o recibo, ou a recusa, e as
 * leituras de Finanças têm de sair iguais. No serviço a repetição nasce na fila; no app, na própria
 * gravação. Só dados inventados.
 */

import { fuso } from "@app/base/tempo";
import type { Comando, Operacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { aceitar } from "@app/conta/servidor";
import { montarAreaDeFinancas } from "@app/financas/local";
import { criarExecutor } from "@app/servidor/trabalhos";
import type { Recibo } from "@app/sync/protocolo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { textosAtuais } from "../../web/legal/textos.ts";
import { CONTA, MODULOS } from "../../web/servidor/montagem.ts";
import { criarRotaDaPreviaDeExtrato } from "../../web/servidor/previa-de-extrato.ts";

const ZONA = "America/Sao_Paulo";
const HOJE = "2026-03-16";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

/** O número da mudança e o canal são de cada lado; o resto do recibo é o mesmo. */
const comparavel = ({ change_number, last_change, ...recibo }: Recibo) => ({
  ...recibo,
  gravou: change_number !== null,
  last_change: last_change && { at: last_change.at },
});

const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const restaurar = visto("deleted", true, false);

/** Identificador sorteado (versão 7). O da ocorrência é calculado (versão 8) e fica na comparação. */
const SORTEADO = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Baixa, parcela e linha importada ganham identificador sorteado de cada lado. Ele vira uma palavra
 * só, e a lista que o contém é comparada sem depender da ordem dele.
 */
function semSorteados(lido: unknown, conhecidos: ReadonlySet<string>): unknown {
  if (typeof lido === "string")
    return SORTEADO.test(lido) && !conhecidos.has(lido) ? "sorteado" : lido;
  if (Array.isArray(lido)) {
    const itens = lido.map((item) => semSorteados(item, conhecidos));
    const textos = itens.map((item) => JSON.stringify(item));
    return textos.some((texto) => texto?.includes('"sorteado"'))
      ? textos.sort().map((texto) => JSON.parse(texto) as unknown)
      : itens;
  }
  if (lido === null || typeof lido !== "object") return lido;
  return Object.fromEntries(
    Object.entries(lido).map(([nome, valor]) => [nome, semSorteados(valor, conhecidos)]),
  );
}

async function doisLados() {
  const pessoa: Pessoa = await ambiente.pessoa({ fuso: ZONA });
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const local = abrirDadosLocais({
    conta: pessoa.titular,
    armazem: armazemDoMac().porta,
    areas: [
      montarAreaDeFinancas({ ids: { novo: () => ambiente.novoId() }, titular: pessoa.titular }),
    ],
    relogio: ambiente.relogio,
    fuso: () => fuso(ZONA),
  });
  const fila = criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "financas" || id === "avisos"),
  });
  const conhecidos = new Set<string>([pessoa.titular]);
  const contas = new Set<string>();
  const cartoes = new Set<string>();
  const bancos = new Set<string>();
  const resultados: string[] = [];

  function novoId() {
    const id = ambiente.novoId();
    conhecidos.add(id);
    return id;
  }

  async function noAparelho(pedido: () => Promise<unknown>) {
    try {
      return { resposta: await pedido(), codigo: null };
    } catch (erro) {
      return { resposta: null, codigo: (erro as { codigo: string }).codigo };
    }
  }

  async function mesmaConsulta(nome: string, parametros: Record<string, string> = {}) {
    const servidor = await pessoa.consulta(nome, parametros);
    const aqui = await noAparelho(() => local.consultar(nome, parametros));
    if (servidor.status === 200) {
      expect(aqui.codigo, nome).toBeNull();
      expect({ nome, parametros, dados: semSorteados(aqui.resposta, conhecidos) }).toEqual({
        nome,
        parametros,
        dados: semSorteados(servidor.corpo.data, conhecidos),
      });
    } else {
      expect({ nome, parametros, codigo: aqui.codigo }).toEqual({
        nome,
        parametros,
        codigo: servidor.corpo.error.code,
      });
    }
    return servidor.corpo.data;
  }

  async function mesmasConsultas() {
    for (const mes of ["2026-03", "2026-04"]) {
      await mesmaConsulta("extratoDoMes", { mes });
      await mesmaConsulta("contasDoMes", { mes });
      await mesmaConsulta("previsaoDoMes", { mes });
      await mesmaConsulta("orcamentoDoMes", { mes });
    }
    for (const nome of ["contasDoPainel", "metasDaConta", "cartoes"]) await mesmaConsulta(nome);
    for (const periodo of ["semana", "mes"]) await mesmaConsulta("gastosDoPeriodo", { periodo });
    await mesmaConsulta("gastosDoDia", { dia: HOJE });
    for (const id of contas) await mesmaConsulta("detalheDaConta", { id });
    for (const id of cartoes) await mesmaConsulta("faturasDoCartao", { id });
    for (const id of bancos) await mesmaConsulta("importacoesDeExtrato", { id });
  }

  async function passo(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) {
    const envelope = pessoa.envelope(command, { entity_id, observed_version, changes });
    const servidor = await pessoa.enviar(envelope);
    const aqui = await noAparelho(() => local.enviar(envelope as unknown as Operacao));
    if (servidor.corpo.receipt) {
      expect({ command, codigo: aqui.codigo }).toEqual({ command, codigo: null });
      expect({ command, ...comparavel(aqui.resposta as Recibo) }).toEqual({
        command,
        ...comparavel(servidor.corpo.receipt),
      });
    } else {
      expect({ command, codigo: aqui.codigo }).toEqual({
        command,
        codigo: servidor.corpo.error.code,
      });
    }
    const { result, code } = servidor.corpo.receipt ?? {};
    resultados.push(result === "applied" ? result : (code ?? result ?? servidor.corpo.error.code));
    // A fila do serviço gera poucas ocorrências por passagem: várias esvaziam o que ficou.
    if (command.endsWith("Repeticao")) for (let vez = 0; vez < 5; vez++) await fila.executar();
    await mesmasConsultas();
    ambiente.relogio.avancar(1000);
  }

  async function criar(command: string, campos: Record<string, unknown>) {
    const id = novoId();
    await passo(command, id, null, novos(campos));
    return id;
  }

  /** A versão que o serviço dá ao registro hoje, na consulta que o lista. */
  async function versao(nome: string, parametros: Record<string, string>, id: string) {
    const lido = JSON.stringify((await pessoa.consulta(nome, parametros)).corpo.data);
    const achado = new RegExp(`"id":"${id}","version":(\\d+)`).exec(lido);
    if (!achado) throw new Error(`Sem versão de ${id} em ${nome}.`);
    return Number(achado[1]);
  }

  /** A prévia, pela rota do serviço e pela consulta do app. */
  async function mesmaPrevia(arquivo: Record<string, string | object>) {
    const resposta = await criarRotaDaPreviaDeExtrato(ambiente.fontes)(
      new Request(`${ORIGEM}/api/v1/extratos/previa`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(arquivo),
      }),
    );
    const servidor = (await resposta.json()) as { data?: { linhas: unknown[] } };
    expect(resposta.status).toBe(200);
    const aqui = await local.consultar(
      "previaDeExtrato",
      arquivo as unknown as Record<string, string>,
    );
    expect(semSorteados(aqui, conhecidos)).toEqual(semSorteados(servidor.data, conhecidos));
    return servidor.data?.linhas as {
      linha: number;
      situacao: string;
      possiveis?: { id: string; version: number }[];
    }[];
  }

  return {
    passo,
    criar,
    novoId,
    versao,
    mesmaConsulta,
    mesmasConsultas,
    mesmaPrevia,
    contas,
    cartoes,
    bancos,
    titular: pessoa.titular,
    aplicados: () => resultados.filter((resultado) => resultado === "applied").length,
    recusas: () => resultados.filter((resultado) => resultado !== "applied"),
  };
}

type Lados = Awaited<ReturnType<typeof doisLados>>;

async function banco(um: Lados, name = "Banco Inventado", initial_cents = 100_000) {
  const id = um.novoId();
  um.bancos.add(id);
  await um.passo("criarContaBancaria", id, null, novos({ name, kind: "corrente", initial_cents }));
  return id;
}

async function aPagar(
  um: Lados,
  name: string,
  amount_cents: number,
  due_on = HOJE,
  extra: Record<string, unknown> = {},
) {
  const id = um.novoId();
  um.contas.add(id);
  await um.passo(
    "criarContaAPagar",
    id,
    null,
    novos({ name, amount_cents, due_on, alert_time: null, ...extra }),
  );
  return id;
}

const lancamento = (description: string, campos: Record<string, unknown> = {}) => ({
  kind: "saida",
  amount_cents: 500,
  occurred_on: HOJE,
  description,
  category: null,
  account_id: null,
  destination_id: null,
  ...campos,
});

const ocultar = (um: Lados, version: number, oculto: boolean) =>
  um.passo("mudarValoresOcultos", um.titular, version, visto("hidden", !oculto, oculto));

describe("paridade de Finanças entre o serviço e o app local", () => {
  it("lança, transfere, paga e desfaz igual", async () => {
    const um = await doisLados();
    const origem = await banco(um);
    const destino = await banco(um, "Cofrinho", 0);
    await um.passo("editarContaBancaria", destino, 1, visto("name", "Cofrinho", "Reserva"));

    const feira = await um.criar(
      "criarLancamento",
      lancamento("Feira", { category: "alimentacao", account_id: origem }),
    );
    await um.criar(
      "criarLancamento",
      lancamento("Salário", { kind: "entrada", amount_cents: 90_000, account_id: origem }),
    );
    await um.criar(
      "criarLancamento",
      lancamento("Guardar", { kind: "transferencia", account_id: origem, destination_id: destino }),
    );
    await um.criar(
      "criarLancamento",
      lancamento("Sem destino", { kind: "transferencia", account_id: origem }),
    );
    await um.criar("criarLancamento", lancamento("Conta alheia", { account_id: um.novoId() }));
    await um.passo("editarLancamento", feira, 1, visto("amount_cents", 500, 750));
    await um.passo("editarLancamento", feira, 1, visto("amount_cents", 500, 900));
    await um.passo("excluirLancamento", feira, 2);
    await um.passo("restaurarLancamento", feira, 3, restaurar);

    const luz = await aPagar(um, "Luz", 12_345, "2026-03-20");
    await aPagar(um, "Atrasada", 1_000, "2026-02-01");
    const servico = await aPagar(um, "Serviço", 7_000, "2026-04-05", { direction: "receber" });
    await um.passo("editarContaAPagar", luz, 1, visto("amount_cents", 12_345, 13_000));
    const baixa = (valor: number) => ({
      ...visto("paid_on", null, HOJE),
      ...visto("amount_cents", valor, valor),
      ...visto("account_id", null, origem),
      ...visto("category", null, "moradia"),
    });
    await um.passo("pagarConta", luz, 2, baixa(12_345));
    await um.passo("pagarConta", luz, 2, {
      ...visto("paid_on", null, "2026-04-01"),
      ...visto("amount_cents", 13_000, 13_000),
    });
    await um.passo("pagarConta", luz, 2, baixa(13_000));
    await um.passo("pagarConta", servico, 1, baixa(7_000));
    await um.passo(
      "desfazerPagamento",
      luz,
      await um.versao("detalheDaConta", { id: luz }, luz),
      visto("paid_on", HOJE, null),
    );
    await um.passo("excluirContaAPagar", luz, await um.versao("detalheDaConta", { id: luz }, luz));
    await um.passo("restaurarContaAPagar", luz, 5, restaurar);

    await ocultar(um, 1, true);
    await um.passo("editarContaAPagar", luz, 6, visto("name", "Luz", "Energia"));
    await ocultar(um, 2, false);

    expect(um.aplicados()).toBeGreaterThanOrEqual(18);
    expect(um.recusas().length).toBeGreaterThanOrEqual(3);
  });

  it("repete, pausa, divide e desfaz a divisão igual", async () => {
    const um = await doisLados();
    const repeticao = (name: string, campos: Record<string, unknown> = {}) =>
      um.criar("criarRepeticao", {
        name,
        amount_cents: 2_000,
        frequency: "mensal",
        starts_on: "2026-01-31",
        until_on: null,
        alert_time: null,
        ...campos,
      });
    const aluguel = await repeticao("Aluguel");
    await repeticao("Feira", { frequency: "semanal", starts_on: HOJE, amount_cents: 300 });
    await repeticao("Acabada", { until_on: "2026-01-01" });
    await um.passo("mudarRepeticao", aluguel, 1, visto("paused", false, true));
    await um.passo("mudarRepeticao", aluguel, 2, visto("paused", true, false));
    await um.passo("mudarRepeticao", aluguel, 3, visto("until_on", null, "2026-09-30"));

    const doMes = (await um.mesmaConsulta("contasDoMes", { mes: "2026-04" })) as {
      contas: { id: string; version: number; nome: string; vencimento: string; valor: number }[];
    };
    const abril = doMes.contas.find(({ nome }) => nome === "Aluguel");
    if (!abril) throw new Error("Sem o aluguel de abril.");
    um.contas.add(abril.id);
    const divisao = um.novoId();
    await um.passo(
      "dividirRepeticao",
      divisao,
      null,
      novos({
        previous_id: aluguel,
        from_on: abril.vencimento,
        due_on: "2026-04-10",
        name: "Aluguel novo",
        amount_cents: 2_500,
        alert_time: null,
      }),
    );
    await um.passo("mudarRepeticao", aluguel, 5, visto("successor_id", divisao, null));
    await um.passo(
      "excluirContaAPagar",
      abril.id,
      await um.versao("contasDoMes", { mes: "2026-04" }, abril.id),
    );
    await um.passo("mudarRepeticao", aluguel, 6, visto("until_on", null, "2026-12-31"));

    expect(um.aplicados()).toBeGreaterThanOrEqual(8);
  });

  it("orça, guarda e usa o cartão igual", async () => {
    const um = await doisLados();
    const conta = await banco(um);
    await um.criar("criarLancamento", lancamento("Feira", { category: "alimentacao" }));
    const orcamento = await um.criar("criarOrcamento", {
      month: "2026-03",
      limits: { alimentacao: 10_000 },
    });
    await um.criar("criarOrcamento", { month: "2026-03", limits: {} });
    await um.passo(
      "editarOrcamento",
      orcamento,
      1,
      visto("limits", { alimentacao: 10_000 }, { alimentacao: 12_000, lazer: 5_000 }),
    );

    const meta = await um.criar("criarMeta", {
      name: "Viagem",
      target_cents: 100_000,
      due_on: "2026-12-01",
    });
    await um.passo("editarMeta", meta, 1, visto("name", "Viagem", "Serra"));
    const aporte = await um.criar("registrarAporte", {
      goal_id: meta,
      amount_cents: 30_000,
      contributed_on: HOJE,
    });
    await um.passo("excluirAporte", aporte, 1);
    await um.passo("restaurarAporte", aporte, 2, restaurar);
    await um.passo("excluirMeta", meta, 2);
    await um.passo("restaurarMeta", meta, 3, restaurar);

    const azul = um.novoId();
    um.cartoes.add(azul);
    await um.passo(
      "criarCartao",
      azul,
      null,
      novos({ name: "Cartão Azul", closing_day: 20, due_day: 28 }),
    );
    await um.passo("editarCartao", azul, 1, visto("name", "Cartão Azul", "Azul"));
    const compra = await um.criar("criarCompra", {
      card_id: azul,
      description: "Sofá",
      category: "moradia",
      amount_cents: 10_000,
      installments: 3,
      bought_on: HOJE,
    });
    const juros = await um.criar("lancarNaFatura", {
      card_id: azul,
      kind: "juros",
      description: "Juros",
      category: "juros",
      amount_cents: 100,
      invoice_month: "2026-03",
    });
    const pagar = (amount_cents: number, open_cents: number) => ({
      card_id: azul,
      amount_cents,
      paid_on: HOJE,
      account_id: conta,
      ledger_id: null,
      open_cents,
    });
    await um.criar("pagarFatura", pagar(999_999, 10_100));
    await um.criar("pagarFatura", pagar(100, 1));
    const pagamento = await um.criar("pagarFatura", pagar(3_000, 10_100));
    await um.passo("excluirCompra", compra, 1);
    await um.passo("desfazerPagamentoDeFatura", pagamento, 1, visto("undone", false, true));
    await um.passo("excluirItemDaFatura", juros, 1);
    await um.passo("restaurarItemDaFatura", juros, 2, restaurar);
    await um.passo("excluirCompra", compra, 1);
    await um.passo("restaurarCompra", compra, 2, restaurar);

    await ocultar(um, 1, true);

    expect(um.aplicados()).toBeGreaterThanOrEqual(18);
    expect(um.recusas().length).toBeGreaterThanOrEqual(2);
  });

  it("confere, importa e reverte o extrato igual", async () => {
    const um = await doisLados();
    const conta = await banco(um);
    const luz = await aPagar(um, "Luz", 12_345, "2026-03-12");
    await um.criar(
      "criarLancamento",
      lancamento("Mercado", { amount_cents: 5_000, occurred_on: "2026-03-10", account_id: conta }),
    );
    const csv = [
      "data;descricao;valor",
      "10/03/2026;Mercado;-50,00",
      "11/03/2026;Salario;1000,00",
      "12/03/2026;Conta de luz;-123,45",
      "13/03/2026;Padaria;-8,00",
      "13/03/2026;Padaria;-8,00",
      "xx;Linha ruim;-1,00",
    ].join("\n");
    const mapping = {
      colunas: { dia: 0, descricao: 1, valor: 2 },
      data: "dia_mes_ano",
      decimal: ",",
      sinalPositivo: "entrada",
      primeiraLinha: "cabecalho",
      separador: ";",
    };
    const arquivo = { account_id: conta, format: "csv", content: btoa(csv), mapping };

    const linhas = await um.mesmaPrevia(arquivo);
    const escolhas = linhas
      .filter(({ situacao }) => situacao !== "erro")
      .map(({ linha, situacao, possiveis }) => {
        const alvo = possiveis?.find(({ id }) => id === luz) ?? possiveis?.[0];
        return situacao === "possivel_vinculo" && alvo?.id === luz
          ? { line: linha, action: "vincular", target_id: luz, target_version: alvo.version }
          : { line: linha, action: situacao === "nova" ? "criar" : "ignorar" };
      });
    const lote = await um.criar("importarExtrato", { ...arquivo, choices: escolhas });
    await um.mesmaPrevia(arquivo);
    await um.criar("importarExtrato", { ...arquivo, choices: [] });
    await um.passo("reverterExtrato", lote, 1, visto("reverted", false, true));
    await um.mesmaPrevia(arquivo);
    await um.passo("reverterExtrato", lote, 2, visto("reverted", false, true));

    expect(um.aplicados()).toBeGreaterThanOrEqual(5);
    expect(um.recusas().length).toBeGreaterThanOrEqual(1);
  });
});
