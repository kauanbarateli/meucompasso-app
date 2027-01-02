/**
 * Cartões no app sem conta: compras com parcelas, itens avulsos, faturas e pagamento, com as regras
 * de `cartao.ts`, `cartao-dados.ts` e `consultas-de-cartao.ts`. As partes de um pagamento ficam
 * dentro do registro dele. Compra e parcelas, ou pagamento e lançamento, são uma gravação só.
 */
import { dividirEmParcelas, somar } from "@app/base/dinheiro";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, somarDias } from "@app/base/tempo";
import type {
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  Impedimento,
  LeituraDaArea,
} from "@app/sync/area";
import {
  cartaoEditado,
  cartaoNovo,
  cartaoPedido,
  compraNova,
  itemNovo,
  pagamentoDaFatura,
  pagamentoDaFaturaDesfeito,
  restauracao,
  semEntrada,
} from "../contrato.ts";
import {
  type CategoriaDeGasto,
  calcularFaturas,
  datasDaFatura,
  type FaturaCalculada,
  faturaDaCompra,
  partesDoPagamento,
  recusaDoPagamento,
  saldoTotal,
  situacaoDaFatura,
  somarMeses,
} from "../dominio.ts";
import {
  type CamposDaCompra,
  type CamposDoCartao,
  type CamposDoItem,
  type CamposDoLancamento,
  type CamposDoPagamentoDaFatura,
  gravado,
  gravar,
  hojeDe,
  type Linha,
  marcas,
  momentoDe,
  mudar,
  nascimento,
  type Opcoes,
  porCriacao,
  preferenciaDeValores,
  TIPOS,
  todos,
} from "./local-base.ts";
import {
  contaBancariaInexistente,
  contasBancarias,
  lancamentos,
  sigilosos,
  temPagamentoDeFatura,
} from "./local-razao.ts";

/** Até quando um lançamento já registrado é oferecido para ligar ao pagamento. */
const DIAS_PARA_LIGAR = 90;

const cartaoIndisponivel: Impedimento = {
  code: "cartao_indisponivel",
  message: "Este cartão não está disponível.",
};
const faturaJaPaga: Impedimento = {
  code: "fatura_ja_paga",
  message: "Esta fatura já recebeu pagamento. Desfaça o pagamento para mudar.",
};
const naoSeExclui = () => {
  throw new Error("Este registro não se exclui.");
};

export function cartoesGuardados(leitura: LeituraDaArea, id?: string) {
  const guardados = id
    ? [gravado<CamposDoCartao>(leitura, TIPOS.cartao, id)].filter((linha) => !!linha)
    : todos<CamposDoCartao>(leitura, TIPOS.cartao).sort(porCriacao);
  return guardados.map((linha) => ({
    id: linha.id,
    version: linha.version,
    nome: linha.name,
    fechamento: linha.closing_day,
    vencimento: linha.due_day,
    alteradoEm: linha.changed_at,
    canal: linha.changed_channel,
  }));
}
export type CartaoLocal = ReturnType<typeof cartoesGuardados>[number];

export function itensDosCartoes(
  leitura: LeituraDaArea,
  filtro: { cartao?: string; id?: string; compra?: string; comExcluidos?: boolean } = {},
) {
  const { cartao, id, compra, comExcluidos } = filtro;
  const guardados = id
    ? [gravado<CamposDoItem>(leitura, TIPOS.item, id)].filter((linha) => !!linha)
    : todos<CamposDoItem>(leitura, TIPOS.item);
  return guardados
    .filter(
      (item) =>
        (!cartao || item.card_id === cartao) &&
        (!compra || item.purchase_id === compra) &&
        (comExcluidos || item.deleted_at === null),
    )
    .sort((a, b) => a.occurred_on.localeCompare(b.occurred_on) || a.id.localeCompare(b.id))
    .map((item) => ({
      id: item.id,
      version: item.version,
      cartao: item.card_id,
      compra: item.purchase_id,
      tipo: item.kind,
      parcela: item.installment,
      parcelas: item.installments,
      descricao: item.description,
      categoria: item.category,
      valor: item.amount_cents,
      mes: item.invoice_month,
      fecha: item.closes_on,
      vence: item.due_on,
      dia: item.occurred_on,
      alteradoEm: item.changed_at,
      canal: item.changed_channel,
      excluidoEm: item.deleted_at,
    }));
}
export type ItemLocal = ReturnType<typeof itensDosCartoes>[number];

export function pagamentosDosCartoes(
  leitura: LeituraDaArea,
  filtro: { cartao?: string; id?: string; comDesfeitos?: boolean } = {},
) {
  const { cartao, id, comDesfeitos } = filtro;
  const guardados = id
    ? [gravado<CamposDoPagamentoDaFatura>(leitura, TIPOS.pagamentoDaFatura, id)].filter(
        (linha) => !!linha,
      )
    : todos<CamposDoPagamentoDaFatura>(leitura, TIPOS.pagamentoDaFatura);
  return guardados
    .filter(
      (pago) => (!cartao || pago.card_id === cartao) && (comDesfeitos || pago.undone_at === null),
    )
    .sort(
      (a, b) =>
        a.paid_on.localeCompare(b.paid_on) ||
        a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id),
    )
    .map((pago) => ({
      id: pago.id,
      version: pago.version,
      cartao: pago.card_id,
      lancamento: pago.ledger_id,
      vinculado: pago.linked,
      valor: pago.amount_cents,
      dia: pago.paid_on,
      partes: pago.parts,
      alteradoEm: pago.changed_at,
      canal: pago.changed_channel,
      desfeitoEm: pago.undone_at,
    }));
}

/** As partes dos pagamentos que valem, com o pagamento e o cartão de cada uma. */
export function partesDosPagamentos(leitura: LeituraDaArea, cartao?: string) {
  return pagamentosDosCartoes(leitura, cartao ? { cartao } : {}).flatMap((pago) =>
    pago.partes.map((parte) => ({
      pagamento: pago.id,
      cartao: pago.cartao,
      mes: parte.invoice_month,
      categoria: parte.category,
      valor: parte.amount_cents,
    })),
  );
}

type Fatura = FaturaCalculada & { fecha: DiaCivil; vence: DiaCivil };

/** As faturas de um cartão. As datas são as dos itens dela, gravadas quando entraram. */
function montarFaturas(
  cartao: CartaoLocal,
  itens: readonly ItemLocal[],
  partes: ReturnType<typeof partesDosPagamentos>,
): Fatura[] {
  const doCartao = itens.filter((item) => item.cartao === cartao.id);
  return calcularFaturas(
    doCartao,
    partes.filter((parte) => parte.cartao === cartao.id),
  ).map((fatura) => {
    const gravada = doCartao.find((item) => item.mes === fatura.mes);
    const datas = gravada ?? datasDaFatura(fatura.mes, cartao);
    return { ...fatura, fecha: datas.fecha, vence: datas.vence };
  });
}

const faturasDe = (leitura: LeituraDaArea, cartao: CartaoLocal) =>
  montarFaturas(
    cartao,
    itensDosCartoes(leitura, { cartao: cartao.id }),
    partesDosPagamentos(leitura, cartao.id),
  );

/** Os lançamentos que são pagamento de fatura: a soma dos gastos usa as partes, e não eles. */
export const lancamentosDeFatura = (leitura: LeituraDaArea) =>
  new Set<string>(pagamentosDosCartoes(leitura).map((pago) => pago.lancamento));

interface GastoDoCartao {
  /** O lançamento do pagamento; no que o crédito quitou, o cartão. */
  id: Id;
  descricao: string;
  dia: DiaCivil;
  categoria: CategoriaDeGasto;
  valor: number;
}

/**
 * O que os cartões põem na soma dos gastos entre `de` e `ate`: as partes de cada pagamento, no dia
 * do lançamento dele, e o que o crédito quitou, no vencimento. Este último soma zero.
 */
export function gastosDosCartoes(
  leitura: LeituraDaArea,
  de: string,
  ate: string,
  hoje: DiaCivil,
): GastoDoCartao[] {
  const porLancamento = new Map<string, GastoDoCartao>();
  for (const pago of pagamentosDosCartoes(leitura)) {
    const lancado = gravado<CamposDoLancamento>(leitura, TIPOS.lancamento, pago.lancamento);
    if (!lancado || lancado.deleted_at !== null) continue;
    const dia = lancado.occurred_on;
    if (dia < de || dia > ate) continue;
    for (const parte of pago.partes) {
      const chave = `${lancado.id} ${parte.category}`;
      const somado = porLancamento.get(chave)?.valor ?? 0;
      porLancamento.set(chave, {
        id: lancado.id,
        descricao: lancado.description,
        dia,
        categoria: parte.category,
        valor: somar([somado, parte.amount_cents]),
      });
    }
  }
  const gastos = [...porLancamento.values()];

  // Só há o que o crédito quite onde há item negativo.
  const itens = itensDosCartoes(leitura);
  const comCredito = new Set(itens.filter((item) => item.valor < 0).map((item) => item.cartao));
  if (!comCredito.size) return gastos;
  const partes = partesDosPagamentos(leitura);
  for (const cartao of cartoesGuardados(leitura)) {
    if (!comCredito.has(cartao.id)) continue;
    for (const { vence, cobertas } of montarFaturas(cartao, itens, partes)) {
      if (vence < de || vence > ate || vence > hoje) continue;
      for (const { categoria, valor } of cobertas) {
        const descricao = `Crédito na fatura de ${cartao.nome}`;
        gastos.push({ id: cartao.id, descricao, dia: vence, categoria, valor });
      }
    }
  }
  return gastos;
}

/** As datas da fatura daquele mês: as que ela já tem, ou as do cartão hoje. */
function datasDoMes(leitura: LeituraDaArea, dono: CartaoLocal, mes: string) {
  const gravada = itensDosCartoes(leitura, { cartao: dono.id }).find((item) => item.mes === mes);
  return gravada ?? datasDaFatura(mes, dono);
}

const cartao: EntidadeLocal = {
  tipo: TIPOS.cartao,
  ler(leitura, id) {
    const [lido] = cartoesGuardados(leitura, id);
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { name: lido.nome, closing_day: lido.fechamento, due_day: lido.vencimento },
      alteradoEm: momentoDe(lido.alteradoEm),
      canal: lido.canal,
    };
  },
  inserir(escrita, id, alteracao) {
    gravar(escrita, TIPOS.cartao, id, alteracao.versao, {
      ...cartaoNovo.parse(alteracao.campos),
      ...nascimento(alteracao),
    });
  },
  atualizar(escrita, id, alteracao) {
    mudar(
      escrita,
      TIPOS.cartao,
      id,
      { ...alteracao.campos, ...marcas(alteracao) },
      alteracao.versao,
    );
    const [depois] = cartoesGuardados(escrita, id);
    if (!depois) return;
    // O dia novo vale para o que ainda não fechou. O item continua na mesma fatura.
    const hoje = hojeDe(alteracao);
    const doCartao = itensDosCartoes(escrita, { cartao: id, comExcluidos: true });
    const abertos = new Set(doCartao.filter((item) => item.fecha > hoje).map((item) => item.mes));
    for (const item of doCartao) {
      if (!abertos.has(item.mes)) continue;
      const datas = datasDaFatura(item.mes, depois);
      mudar<CamposDoItem>(
        escrita,
        TIPOS.item,
        item.id,
        { closes_on: datas.fecha, due_on: datas.vence },
        item.version,
      );
    }
  },
  remover: naoSeExclui,
};

export function entidadesDoCartao({ ids }: Opcoes) {
  /** A compra e as parcelas dela nascem, saem e voltam juntas. */
  const marcarParcelas = (
    escrita: Parameters<EntidadeLocal["atualizar"]>[0],
    compraId: string,
    excluidaEm: string | null,
  ) => {
    for (const item of itensDosCartoes(escrita, { compra: compraId, comExcluidos: true }))
      mudar<CamposDoItem>(escrita, TIPOS.item, item.id, { deleted_at: excluidaEm });
  };

  const compra: EntidadeLocal = {
    tipo: TIPOS.compra,
    ler(leitura, id) {
      const lida = gravado<CamposDaCompra>(leitura, TIPOS.compra, id);
      if (!lida || lida.deleted_at !== null) return null;
      return {
        versao: lida.version,
        campos: { description: lida.description },
        alteradoEm: momentoDe(lida.changed_at),
        canal: lida.changed_channel,
      };
    },
    inserir(escrita, id, alteracao) {
      const campos = compraNova.parse(alteracao.campos);
      const [dono] = cartoesGuardados(escrita, campos.card_id);
      if (!dono) return;
      const comprada = campos.bought_on as DiaCivil;
      gravar<CamposDaCompra>(escrita, TIPOS.compra, id, alteracao.versao, {
        ...campos,
        bought_on: comprada,
        deleted_at: null,
        ...nascimento(alteracao),
      });
      const primeira = faturaDaCompra(comprada, dono);
      const partes = dividirEmParcelas(campos.amount_cents, campos.installments);
      for (const [posicao, valor] of partes.entries()) {
        const mes = somarMeses(primeira, posicao);
        const datas = datasDoMes(escrita, dono, mes);
        gravar<CamposDoItem>(escrita, TIPOS.item, ids.novo(), 1, {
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
          occurred_on: comprada,
          deleted_at: null,
          ...nascimento(alteracao),
        });
      }
    },
    atualizar: naoSeExclui,
    remover(escrita, id, alteracao) {
      mudar<CamposDaCompra>(escrita, TIPOS.compra, id, { deleted_at: alteracao.agora });
      marcarParcelas(escrita, id, alteracao.agora);
    },
  };

  const compraParaRestaurar: EntidadeLocal = {
    ...compra,
    ler(leitura, id) {
      const lida = gravado<CamposDaCompra>(leitura, TIPOS.compra, id);
      if (!lida) return null;
      return {
        versao: lida.version,
        campos: { deleted: lida.deleted_at !== null },
        alteradoEm: momentoDe(lida.changed_at),
        canal: lida.changed_channel,
      };
    },
    atualizar(escrita, id, alteracao) {
      mudar<CamposDaCompra>(
        escrita,
        TIPOS.compra,
        id,
        { deleted_at: null, ...marcas(alteracao) },
        alteracao.versao,
      );
      marcarParcelas(escrita, id, null);
    },
  };

  /** O avulso: estorno, juros e ajuste. A parcela sai e volta pela compra. */
  const avulso = (leitura: LeituraDaArea, id: string) => {
    const [lido] = itensDosCartoes(leitura, { id, comExcluidos: true });
    return lido && !lido.compra ? lido : null;
  };

  const item: EntidadeLocal = {
    tipo: TIPOS.item,
    ler(leitura, id) {
      const lido = avulso(leitura, id);
      if (!lido || lido.excluidoEm !== null) return null;
      return {
        versao: lido.version,
        campos: { description: lido.descricao },
        alteradoEm: momentoDe(lido.alteradoEm),
        canal: lido.canal,
      };
    },
    inserir(escrita, id, alteracao) {
      const campos = itemNovo.parse(alteracao.campos);
      const [dono] = cartoesGuardados(escrita, campos.card_id);
      if (!dono) return;
      // Fatura já quitada não muda: o lançamento vai para a seguinte, como crédito ou cobrança.
      const faturas = faturasDe(escrita, dono);
      let mes: string = campos.invoice_month;
      while (faturas.some((f) => f.mes === mes && f.aberto === 0 && f.pago > 0)) {
        mes = somarMeses(mes, 1);
      }
      const datas = datasDoMes(escrita, dono, mes);
      gravar<CamposDoItem>(escrita, TIPOS.item, id, alteracao.versao, {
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
        occurred_on: hojeDe(alteracao),
        deleted_at: null,
        ...nascimento(alteracao),
      });
    },
    atualizar: naoSeExclui,
    remover(escrita, id, alteracao) {
      mudar<CamposDoItem>(escrita, TIPOS.item, id, { deleted_at: alteracao.agora });
    },
  };

  const itemParaRestaurar: EntidadeLocal = {
    ...item,
    ler(leitura, id) {
      const lido = avulso(leitura, id);
      if (!lido) return null;
      return {
        versao: lido.version,
        campos: { deleted: lido.excluidoEm !== null },
        alteradoEm: momentoDe(lido.alteradoEm),
        canal: lido.canal,
      };
    },
    atualizar(escrita, id, alteracao) {
      mudar<CamposDoItem>(
        escrita,
        TIPOS.item,
        id,
        { deleted_at: null, ...marcas(alteracao) },
        alteracao.versao,
      );
    },
  };

  /** Pagamento, partes e lançamento na mesma gravação. */
  const pagamento: EntidadeLocal = {
    tipo: TIPOS.pagamentoDaFatura,
    ler(leitura, id) {
      const [lido] = pagamentosDosCartoes(leitura, { id, comDesfeitos: true });
      if (!lido) return null;
      return {
        versao: lido.version,
        campos: { undone: lido.desfeitoEm !== null },
        alteradoEm: momentoDe(lido.alteradoEm),
        canal: lido.canal,
      };
    },
    inserir(escrita, id, alteracao) {
      const campos = pagamentoDaFatura.parse(alteracao.campos);
      const [dono] = cartoesGuardados(escrita, campos.card_id);
      if (!dono) return;
      const partes = partesDoPagamento(faturasDe(escrita, dono), campos.amount_cents);
      if (!partes) throw new Error("O pagamento passa do aberto.");
      const pagoEm = campos.paid_on as DiaCivil;
      if (!campos.ledger_id) {
        gravar<CamposDoLancamento>(escrita, TIPOS.lancamento, id, 1, {
          kind: "saida",
          amount_cents: campos.amount_cents,
          occurred_on: pagoEm,
          description: `Fatura ${dono.nome}`,
          // As categorias estão nas partes.
          category: null,
          account_id: campos.account_id,
          destination_id: null,
          origin: "manual",
          deleted_at: null,
          ...nascimento(alteracao),
        });
      }
      gravar<CamposDoPagamentoDaFatura>(escrita, TIPOS.pagamentoDaFatura, id, alteracao.versao, {
        card_id: dono.id,
        ledger_id: campos.ledger_id ?? id,
        linked: campos.ledger_id !== null,
        amount_cents: campos.amount_cents,
        paid_on: pagoEm,
        parts: partes.map((parte) => ({
          invoice_month: parte.mes,
          category: parte.categoria,
          amount_cents: parte.valor,
        })),
        undone_at: null,
        ...nascimento(alteracao),
      });
    },
    /** Desfazer: o pagamento sai da conta, e o lançamento que ele criou sai junto. */
    atualizar(escrita, id, alteracao) {
      const [antes] = pagamentosDosCartoes(escrita, { id });
      if (!antes) return;
      mudar<CamposDoPagamentoDaFatura>(
        escrita,
        TIPOS.pagamentoDaFatura,
        id,
        { undone_at: alteracao.agora, ...marcas(alteracao) },
        alteracao.versao,
      );
      if (antes.vinculado) return;
      const lancado = gravado<CamposDoLancamento>(escrita, TIPOS.lancamento, antes.lancamento);
      if (lancado && lancado.deleted_at === null)
        mudar<CamposDoLancamento>(escrita, TIPOS.lancamento, lancado.id, {
          deleted_at: alteracao.agora,
        });
    },
    remover: naoSeExclui,
  };

  return { compra, compraParaRestaurar, item, itemParaRestaurar, pagamento };
}

function impedimentoDoCartaoCitado(
  leitura: LeituraDaArea,
  _id: Id,
  campos: Readonly<Record<string, unknown>>,
): Impedimento | null {
  return cartoesGuardados(leitura, campos.card_id as string).length ? null : cartaoIndisponivel;
}

/** Compra com parcela já paga não se apaga: o que houver de devolver é estorno. */
function impedimentoDaExclusaoDaCompra(leitura: LeituraDaArea, id: Id): Impedimento | null {
  const itens = itensDosCartoes(leitura, { compra: id });
  const partes = partesDosPagamentos(leitura, itens[0]?.cartao);
  return itens.some((item) => partes.some((parte) => parte.mes === item.mes))
    ? { code: "compra_ja_paga", message: "Esta compra já tem parcela paga. Registre um estorno." }
    : null;
}

function impedimentoDaExclusaoDoItem(leitura: LeituraDaArea, id: Id): Impedimento | null {
  const [item] = itensDosCartoes(leitura, { id });
  if (!item) return null;
  const partes = partesDosPagamentos(leitura, item.cartao);
  return partes.some((parte) => parte.mes === item.mes) ? faturaJaPaga : null;
}

const impedimentoDoPagamentoDaFatura: NonNullable<ComandoLocal["impedimento"]> = (
  leitura,
  _id,
  campos,
  momento,
) => {
  const pedido = pagamentoDaFatura.parse(campos);
  const [dono] = cartoesGuardados(leitura, pedido.card_id);
  if (!dono) return cartaoIndisponivel;
  const futuro = recusaDoPagamento(pedido.paid_on as DiaCivil, hojeDe(momento));
  if (futuro) return { code: "pagamento_no_futuro", message: futuro };
  const aberto = somar(faturasDe(leitura, dono).map((fatura) => fatura.aberto));
  // Pagar leva o total visto. Só com os valores ocultos ele não vem.
  const mudou =
    pedido.open_cents === undefined
      ? !preferenciaDeValores(leitura).oculto
      : pedido.open_cents !== aberto;
  if (mudou) {
    return { code: "fatura_mudou", message: "A fatura mudou. Confira o valor em aberto." };
  }
  if (pedido.amount_cents > aberto) {
    return { code: "pagamento_acima", message: "O valor passa do que está em aberto." };
  }
  if (!pedido.ledger_id) return contaBancariaInexistente(leitura, [pedido.account_id]);
  const [lancado] = lancamentos(leitura, { id: pedido.ledger_id });
  const serve =
    lancado &&
    !lancado.daBaixa &&
    lancado.tipo === "saida" &&
    lancado.valor === pedido.amount_cents &&
    lancado.dia === pedido.paid_on &&
    !temPagamentoDeFatura(leitura, lancado.id);
  return serve
    ? null
    : {
        code: "lancamento_indisponivel",
        message: "Este lançamento não serve para este pagamento.",
      };
};

const identidade = ({ id, version, nome, fechamento, vencimento }: CartaoLocal) => ({
  id,
  version,
  nome,
  fechamento,
  vencimento,
});

/** A próxima a vencer com algo em aberto. Sem nenhuma por vencer, a última das vencidas. */
function proximaDe(faturas: readonly Fatura[], hoje: string) {
  const abertas = faturas.filter((fatura) => fatura.aberto > 0);
  const proxima = abertas.find((fatura) => fatura.vence >= hoje) ?? abertas.at(-1);
  if (!proxima) return null;
  return {
    mes: proxima.mes,
    vence: proxima.vence,
    aberto: proxima.aberto,
    vencidas: somar(
      abertas.filter((fatura) => fatura.mes < proxima.mes).map((fatura) => fatura.aberto),
    ),
  };
}

const cartoes: ConsultaLocal<object, unknown> = {
  entrada: semEntrada,
  carregar(leitura, _entrada, momento) {
    const hoje = hojeDe(momento);
    const preferencia = preferenciaDeValores(leitura);
    const bancarias = contasBancarias(leitura);
    const base = { ...preferencia, hoje, temContasBancarias: bancarias.length > 0 };
    const guardados = cartoesGuardados(leitura);
    // Oculto, nenhuma parcela é lida: só os nomes.
    if (preferencia.oculto) {
      return {
        ...base,
        cartoes: guardados.map((c) => ({ ...identidade(c), proxima: null, credito: null })),
        faltaPagar: null,
        saldoApos: null,
      };
    }
    const itens = itensDosCartoes(leitura);
    const partes = partesDosPagamentos(leitura);
    const lidos = guardados.map((cartao) => {
      const faturas = montarFaturas(cartao, itens, partes);
      return {
        ...identidade(cartao),
        proxima: proximaDe(faturas, hoje),
        credito: faturas.at(-1)?.credito ?? 0,
      };
    });
    const faltaPagar = somar(
      lidos.flatMap(({ proxima }) => (proxima ? [proxima.aberto, proxima.vencidas] : [])),
    );
    return {
      ...base,
      cartoes: lidos,
      faltaPagar,
      saldoApos: bancarias.length
        ? somar([saldoTotal(bancarias, lancamentos(leitura), hoje) ?? 0, -faltaPagar])
        : null,
    };
  },
  montar: (lidos) => lidos,
};

/** Saídas registradas à mão, recentes, que ainda não pagam fatura nenhuma. */
function lancamentosParaLigar(leitura: LeituraDaArea, hoje: DiaCivil) {
  const desde = somarDias(hoje, -DIAS_PARA_LIGAR);
  const ligados = lancamentosDeFatura(leitura);
  return lancamentos(leitura)
    .filter(
      (l) =>
        l.tipo === "saida" && !l.daBaixa && l.dia <= hoje && l.dia >= desde && !ligados.has(l.id),
    )
    .sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id))
    .map(({ id, descricao, dia, valor }) => ({ id, descricao, dia, valor }));
}

const faturasDoCartao: ConsultaLocal<{ id: string }, unknown> = {
  entrada: cartaoPedido,
  carregar(leitura, { id }, momento) {
    const [cartao] = cartoesGuardados(leitura, id);
    if (!cartao) return null;
    const hoje = hojeDe(momento);
    const preferencia = preferenciaDeValores(leitura);
    const { oculto } = preferencia;
    const valor = (numero: number) => (oculto ? null : numero);
    const itens = itensDosCartoes(leitura, { cartao: cartao.id });
    const partes = partesDosPagamentos(leitura, cartao.id);
    const pagamentos = pagamentosDosCartoes(leitura, { cartao: cartao.id });
    const compras = new Map<string, number>(
      todos<CamposDaCompra>(leitura, TIPOS.compra)
        .filter((compra: Linha<CamposDaCompra>) => compra.card_id === cartao.id)
        .map((compra) => [compra.id, compra.version]),
    );
    const faturas = montarFaturas(cartao, itens, partes);
    return {
      ...preferencia,
      hoje,
      cartao: identidade(cartao),
      totalAberto: valor(somar(faturas.map((fatura) => fatura.aberto))),
      faturas: faturas.map((fatura) => ({
        mes: fatura.mes,
        fecha: fatura.fecha,
        vence: fatura.vence,
        situacao: situacaoDaFatura(fatura, fatura, hoje),
        total: valor(fatura.total),
        pago: valor(fatura.pago),
        aberto: valor(fatura.aberto),
        credito: valor(fatura.credito),
        abertos: oculto ? [] : fatura.abertos,
        itens: itens
          .filter((item) => item.mes === fatura.mes)
          .map((item) => ({
            id: item.id,
            version: item.version,
            tipo: item.tipo,
            descricao: item.descricao,
            categoria: item.categoria,
            valor: valor(item.valor),
            dia: item.dia,
            parcela: item.parcela,
            parcelas: item.parcelas,
            compra: item.compra
              ? { id: item.compra, version: compras.get(item.compra) ?? 1 }
              : null,
          })),
        pagamentos: pagamentos.flatMap((pagamento) => {
          const nesta = partes.filter(
            (parte) => parte.pagamento === pagamento.id && parte.mes === fatura.mes,
          );
          if (!nesta.length) return [];
          return [
            {
              id: pagamento.id,
              version: pagamento.version,
              dia: pagamento.dia,
              valor: valor(somar(nesta.map((parte) => parte.valor))),
            },
          ];
        }),
      })),
      contasBancarias: contasBancarias(leitura).map(({ id, nome }) => ({ id, nome })),
      lancamentos: oculto ? [] : lancamentosParaLigar(leitura, hoje),
    };
  },
  montar: (lidos) => lidos,
};

export const consultasDoCartao = { cartoes, faturasDoCartao };

export function comandosDoCartao(opcoes: Opcoes): Record<string, ComandoLocal> {
  const doCartao = entidadesDoCartao(opcoes);
  const noCartao = [...sigilosos, "open_cents"];
  return {
    criarCartao: { operacao: "criar", entidade: cartao, campos: cartaoNovo, sigilosos: noCartao },
    editarCartao: {
      operacao: "editar",
      entidade: cartao,
      campos: cartaoEditado,
      sigilosos: noCartao,
    },
    criarCompra: {
      operacao: "criar",
      entidade: doCartao.compra,
      campos: compraNova,
      sigilosos: noCartao,
      impedimento: impedimentoDoCartaoCitado,
      regra: (dados) => {
        const { amount_cents, installments } = dados as {
          amount_cents: number;
          installments: number;
        };
        return amount_cents < installments
          ? "Cada parcela precisa de pelo menos um centavo."
          : null;
      },
    },
    lancarNaFatura: {
      operacao: "criar",
      entidade: doCartao.item,
      campos: itemNovo,
      sigilosos: noCartao,
      impedimento: impedimentoDoCartaoCitado,
      regra: (dados) => {
        const { kind, category, amount_cents } = dados as {
          kind: string;
          category: string;
          amount_cents: number;
        };
        if (!amount_cents || (kind !== "ajuste" && amount_cents < 0)) return "Informe o valor.";
        return (kind === "juros") === (category === "juros")
          ? null
          : "A categoria Juros é dos juros, e só deles.";
      },
    },
    excluirCompra: {
      operacao: "excluir",
      entidade: doCartao.compra,
      impedimento: impedimentoDaExclusaoDaCompra,
    },
    excluirItemDaFatura: {
      operacao: "excluir",
      entidade: doCartao.item,
      impedimento: impedimentoDaExclusaoDoItem,
    },
    restaurarCompra: {
      operacao: "editar",
      entidade: doCartao.compraParaRestaurar,
      campos: restauracao,
    },
    restaurarItemDaFatura: {
      operacao: "editar",
      entidade: doCartao.itemParaRestaurar,
      campos: restauracao,
    },
    pagarFatura: {
      operacao: "criar",
      entidade: doCartao.pagamento,
      campos: pagamentoDaFatura,
      sigilosos: noCartao,
      impedimento: impedimentoDoPagamentoDaFatura,
    },
    desfazerPagamentoDeFatura: {
      operacao: "editar",
      entidade: doCartao.pagamento,
      campos: pagamentoDaFaturaDesfeito,
    },
  };
}
