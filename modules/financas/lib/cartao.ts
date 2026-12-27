/**
 * Os registros do cartão (MC19-03) e como o caminho de comandos os lê e grava: cartão, compra,
 * item avulso da fatura e pagamento, com as suas partes. Cada gravação é uma transação.
 */
import { dividirEmParcelas, somar } from "@app/base/dinheiro";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe, instante } from "@app/base/tempo";
import type { Alteracao, Campos, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { cartaoNovo, compraNova, itemNovo, pagamentoDaFatura } from "../contrato.ts";
import {
  DIAS_PARA_DESFAZER_EXCLUSAO,
  datasDaFatura,
  faturaDaCompra,
  partesDoPagamento,
  recusaDoPagamento,
  somarMeses,
} from "../dominio.ts";
import {
  type CartaoGuardado,
  cartoesDoTitular,
  faturasDoCartaoGuardado,
  itensDosCartoes,
  pagamentosDosCartoes,
  partesDosPagamentos,
  temPagamentoDeFatura,
} from "./cartao-dados.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { contaBancariaInexistente, lancamentosDoTitular } from "./razao.ts";
import { tabelas } from "./tabelas.ts";

const momento = (valor: Date | string) => instante(new Date(valor).toISOString());
const naoSeExclui = async () => {
  throw new Error("Este registro não se exclui.");
};
/** As colunas que todo registro novo leva. */
const novo = (contexto: Contexto, { agora, canal }: Pick<Alteracao, "agora" | "canal">) => ({
  owner_id: contexto.titular,
  created_at: agora,
  changed_at: agora,
  changed_channel: canal,
});
const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);
const excluidoHaMuito = (contexto: Contexto, excluidoEm: Date | string | null) =>
  excluidoEm !== null &&
  new Date(excluidoEm).getTime() <=
    Date.parse(contexto.agora) - DIAS_PARA_DESFAZER_EXCLUSAO * 86_400_000;

export const cartaoIndisponivel: Impedimento = {
  code: "cartao_indisponivel",
  message: "Este cartão não está disponível.",
};
const faturaJaPaga: Impedimento = {
  code: "fatura_ja_paga",
  message: "Esta fatura já recebeu pagamento. Desfaça o pagamento para mudar.",
};

export const cartao: Entidade = {
  tipo: "cartao",
  async ler(contexto, id) {
    const [lido] = await cartoesDoTitular(contexto, id);
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { name: lido.nome, closing_day: lido.fechamento, due_day: lido.vencimento },
      alteradoEm: momento(lido.alteradoEm),
      canal: lido.canal,
    };
  },
  async inserir(contexto, id, alteracao) {
    const campos = cartaoNovo.parse(alteracao.campos);
    await tabelas(contexto)
      .insertInto("credit_cards")
      .values({ ...novo(contexto, alteracao), id, version: alteracao.versao, ...campos })
      .execute();
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const banco = tabelas(contexto);
    await banco
      .updateTable("credit_cards")
      .set({ ...campos, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    const [depois] = await cartoesDoTitular(contexto, id);
    if (!depois) return;
    // O dia novo vale para o que ainda não fechou. O item continua na mesma fatura.
    const hoje = hojeDe(contexto);
    const abertos = (await itensDosCartoes(contexto, { cartao: id, comExcluidos: true })).filter(
      (item) => item.fecha > hoje,
    );
    for (const mes of new Set(abertos.map((item) => item.mes))) {
      const datas = datasDaFatura(mes, depois);
      await banco
        .updateTable("card_items")
        .set({ closes_on: datas.fecha, due_on: datas.vence })
        .where("owner_id", "=", contexto.titular)
        .where("card_id", "=", id)
        .where("invoice_month", "=", mes)
        .execute();
    }
  },
  remover: naoSeExclui,
};

/** As datas da fatura daquele mês: as que ela já tem, ou as do cartão hoje. */
async function datasDoMes(contexto: Contexto, dono: CartaoGuardado, mes: string) {
  const itens = await itensDosCartoes(contexto, { cartao: dono.id });
  const gravada = itens.find((item) => item.mes === mes);
  return gravada ?? datasDaFatura(mes, dono);
}

async function compraGuardada(contexto: Contexto, id: Id) {
  return tabelas(contexto)
    .selectFrom("card_purchases")
    .select(["version", "description", "changed_at", "changed_channel", "deleted_at"])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .executeTakeFirst();
}

/** A compra e as parcelas dela nascem, saem e voltam juntas. */
async function marcarExclusao(contexto: Contexto, id: Id, excluidaEm: string | null) {
  await tabelas(contexto)
    .updateTable("card_items")
    .set({ deleted_at: excluidaEm, version: sql<number>`version + 1` })
    .where("owner_id", "=", contexto.titular)
    .where("purchase_id", "=", id)
    .execute();
}

export function entidadesDoCartao(ids: GeradorDeIds) {
  const compra: Entidade = {
    tipo: "compranocartao",
    async ler(contexto, id) {
      const lida = await compraGuardada(contexto, id);
      if (!lida || lida.deleted_at !== null) return null;
      return {
        versao: lida.version,
        campos: { description: lida.description },
        alteradoEm: momento(lida.changed_at),
        canal: lida.changed_channel,
      };
    },
    async inserir(contexto, id, alteracao) {
      const campos = compraNova.parse(alteracao.campos);
      const [dono] = await cartoesDoTitular(contexto, campos.card_id as Id);
      if (!dono) return;
      const banco = tabelas(contexto);
      await banco
        .insertInto("card_purchases")
        .values({ ...novo(contexto, alteracao), id, version: alteracao.versao, ...campos })
        .execute();
      const primeira = faturaDaCompra(campos.bought_on as DiaCivil, dono);
      const partes = dividirEmParcelas(campos.amount_cents, campos.installments);
      for (const [posicao, valor] of partes.entries()) {
        const mes = somarMeses(primeira, posicao);
        const datas = await datasDoMes(contexto, dono, mes);
        await banco
          .insertInto("card_items")
          .values({
            ...novo(contexto, alteracao),
            id: ids.novo(),
            card_id: dono.id,
            purchase_id: id,
            kind: "parcela",
            installment: posicao + 1,
            installments: campos.installments,
            description: campos.description,
            category: campos.category,
            amount_cents: valor,
            invoice_month: mes,
            closes_on: datas.fecha,
            due_on: datas.vence,
            occurred_on: campos.bought_on,
          })
          .execute();
      }
    },
    atualizar: naoSeExclui,
    async remover(contexto, id) {
      await tabelas(contexto)
        .updateTable("card_purchases")
        .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      await marcarExclusao(contexto, id, contexto.agora);
    },
  };

  const compraParaRestaurar: Entidade = {
    ...compra,
    async ler(contexto, id) {
      const lida = await compraGuardada(contexto, id);
      if (!lida || excluidoHaMuito(contexto, lida.deleted_at)) return null;
      return {
        versao: lida.version,
        campos: { deleted: lida.deleted_at !== null },
        alteradoEm: momento(lida.changed_at),
        canal: lida.changed_channel,
      };
    },
    async atualizar(contexto, id, { versao, agora, canal }) {
      await tabelas(contexto)
        .updateTable("card_purchases")
        .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      await marcarExclusao(contexto, id, null);
    },
  };

  /** O avulso: estorno, juros e ajuste. A parcela sai e volta pela compra. */
  const avulso = async (contexto: Contexto, id: Id) => {
    const [lido] = await itensDosCartoes(contexto, { id, comExcluidos: true });
    return lido && !lido.compra ? lido : null;
  };

  const item: Entidade = {
    tipo: "itemdafatura",
    async ler(contexto, id) {
      const lido = await avulso(contexto, id);
      if (!lido || lido.excluidoEm !== null) return null;
      return {
        versao: lido.version,
        campos: { description: lido.descricao },
        alteradoEm: momento(lido.alteradoEm),
        canal: lido.canal,
      };
    },
    async inserir(contexto, id, alteracao) {
      const campos = itemNovo.parse(alteracao.campos);
      const [dono] = await cartoesDoTitular(contexto, campos.card_id as Id);
      if (!dono) return;
      // Fatura já quitada não muda: o lançamento vai para a seguinte, como crédito ou cobrança.
      const faturas = await faturasDoCartaoGuardado(contexto, dono);
      let mes = campos.invoice_month;
      while (faturas.some((f) => f.mes === mes && f.aberto === 0 && f.pago > 0)) {
        mes = somarMeses(mes, 1);
      }
      const datas = await datasDoMes(contexto, dono, mes);
      await tabelas(contexto)
        .insertInto("card_items")
        .values({
          ...novo(contexto, alteracao),
          id,
          version: alteracao.versao,
          card_id: dono.id,
          purchase_id: null,
          kind: campos.kind,
          installment: null,
          installments: null,
          description: campos.description,
          category: campos.category,
          amount_cents: campos.kind === "estorno" ? -campos.amount_cents : campos.amount_cents,
          invoice_month: mes,
          closes_on: datas.fecha,
          due_on: datas.vence,
          occurred_on: hojeDe(contexto),
        })
        .execute();
    },
    atualizar: naoSeExclui,
    async remover(contexto, id) {
      await tabelas(contexto)
        .updateTable("card_items")
        .set({ deleted_at: contexto.agora, version: sql<number>`version + 1` })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
    },
  };

  const itemParaRestaurar: Entidade = {
    ...item,
    async ler(contexto, id) {
      const lido = await avulso(contexto, id);
      if (!lido || excluidoHaMuito(contexto, lido.excluidoEm)) return null;
      return {
        versao: lido.version,
        campos: { deleted: lido.excluidoEm !== null },
        alteradoEm: momento(lido.alteradoEm),
        canal: lido.canal,
      };
    },
    async atualizar(contexto, id, { versao, agora, canal }) {
      await tabelas(contexto)
        .updateTable("card_items")
        .set({ deleted_at: null, version: versao, changed_at: agora, changed_channel: canal })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
    },
  };

  return { compra, compraParaRestaurar, item, itemParaRestaurar };
}

export const pagamentoDeFatura: Entidade = {
  tipo: "pagamentodefatura",
  async ler(contexto, id) {
    const [lido] = await pagamentosDosCartoes(contexto, { id, comDesfeitos: true });
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { undone: lido.desfeitoEm !== null },
      alteradoEm: momento(lido.alteradoEm),
      canal: lido.canal,
    };
  },
  /** Pagamento, partes e lançamento na mesma transação. */
  async inserir(contexto, id, alteracao) {
    const campos = pagamentoDaFatura.parse(alteracao.campos);
    const [dono] = await cartoesDoTitular(contexto, campos.card_id as Id);
    if (!dono) return;
    const partes = partesDoPagamento(
      await faturasDoCartaoGuardado(contexto, dono),
      campos.amount_cents,
    );
    if (!partes) throw new Error("O pagamento passa do aberto.");
    const banco = tabelas(contexto);
    if (!campos.ledger_id) {
      await banco
        .insertInto("ledger_entries")
        .values({
          ...novo(contexto, alteracao),
          id,
          kind: "saida",
          amount_cents: campos.amount_cents,
          occurred_on: campos.paid_on,
          description: `Fatura ${dono.nome}`,
          // As categorias estão nas partes.
          category: null,
          account_id: campos.account_id,
          destination_id: null,
          origin: "manual",
        })
        .execute();
    }
    await banco
      .insertInto("card_payments")
      .values({
        ...novo(contexto, alteracao),
        id,
        version: alteracao.versao,
        card_id: dono.id,
        ledger_id: campos.ledger_id ?? id,
        linked: campos.ledger_id !== null,
        amount_cents: campos.amount_cents,
        paid_on: campos.paid_on,
      })
      .execute();
    await banco
      .insertInto("card_payment_parts")
      .values(
        partes.map((parte) => ({
          owner_id: contexto.titular,
          payment_id: id,
          invoice_month: parte.mes,
          category: parte.categoria,
          amount_cents: parte.valor,
        })),
      )
      .execute();
  },
  /** Desfazer: o pagamento sai da conta, e o lançamento que ele criou sai junto. */
  async atualizar(contexto, id, { versao, agora, canal }) {
    const [antes] = await pagamentosDosCartoes(contexto, { id });
    if (!antes) return;
    const banco = tabelas(contexto);
    await banco
      .updateTable("card_payments")
      .set({ undone_at: agora, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    if (antes.vinculado) return;
    await banco
      .updateTable("ledger_entries")
      .set({ deleted_at: agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", antes.lancamento)
      .where("deleted_at", "is", null)
      .execute();
  },
  remover: naoSeExclui,
};

export async function impedimentoDoCartaoCitado(
  contexto: Contexto,
  _id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const [dono] = await cartoesDoTitular(contexto, campos.card_id as Id);
  return dono ? null : cartaoIndisponivel;
}

/** Compra com parcela já paga não se apaga: o que houver de devolver é estorno. */
export async function impedimentoDaExclusaoDaCompra(
  contexto: Contexto,
  id: Id,
): Promise<Impedimento | null> {
  const itens = await itensDosCartoes(contexto, { compra: id });
  const partes = await partesDosPagamentos(contexto, itens[0]?.cartao);
  return itens.some((item) => partes.some((parte) => parte.mes === item.mes))
    ? { code: "compra_ja_paga", message: "Esta compra já tem parcela paga. Registre um estorno." }
    : null;
}

export async function impedimentoDaExclusaoDoItem(
  contexto: Contexto,
  id: Id,
): Promise<Impedimento | null> {
  const [item] = await itensDosCartoes(contexto, { id });
  if (!item) return null;
  const partes = await partesDosPagamentos(contexto, item.cartao);
  return partes.some((parte) => parte.mes === item.mes) ? faturaJaPaga : null;
}

export async function impedimentoDoPagamentoDaFatura(
  contexto: Contexto,
  _id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  const pedido = pagamentoDaFatura.parse(campos);
  const [dono] = await cartoesDoTitular(contexto, pedido.card_id as Id);
  if (!dono) return cartaoIndisponivel;
  const hoje = hojeDe(contexto);
  const futuro = recusaDoPagamento(pedido.paid_on as DiaCivil, hoje);
  if (futuro) return { code: "pagamento_no_futuro", message: futuro };
  const faturas = await faturasDoCartaoGuardado(contexto, dono);
  const aberto = somar(faturas.map((fatura) => fatura.aberto));
  // Pagar leva o total visto. Só com os valores ocultos ele não vem.
  const mudou =
    pedido.open_cents === undefined
      ? !(await preferenciaDeValores(contexto)).oculto
      : pedido.open_cents !== aberto;
  if (mudou) {
    return { code: "fatura_mudou", message: "A fatura mudou. Confira o valor em aberto." };
  }
  if (pedido.amount_cents > aberto) {
    return { code: "pagamento_acima", message: "O valor passa do que está em aberto." };
  }
  if (!pedido.ledger_id) {
    return contaBancariaInexistente(contexto, [pedido.account_id as Id | null]);
  }
  const [lancamento] = await lancamentosDoTitular(contexto, { id: pedido.ledger_id as Id });
  const serve =
    lancamento &&
    !lancamento.daBaixa &&
    lancamento.tipo === "saida" &&
    lancamento.valor === pedido.amount_cents &&
    lancamento.dia === pedido.paid_on &&
    !(await temPagamentoDeFatura(contexto, lancamento.id));
  return serve
    ? null
    : {
        code: "lancamento_indisponivel",
        message: "Este lançamento não serve para este pagamento.",
      };
}
