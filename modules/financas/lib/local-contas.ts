/**
 * Contas a pagar e a receber no app sem conta, com baixa e desfazer, e as regras de
 * `entidades.ts` e `consultas.ts`. A baixa e o lançamento dela nascem e se desfazem na mesma
 * gravação. O app não movimenta dinheiro: só anota o que a pessoa diz que pagou ou recebeu.
 */
import { somar } from "@app/base/dinheiro";
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { DiaCivil, Instante } from "@app/base/tempo";
import type {
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  Impedimento,
  LeituraDaArea,
} from "@app/sync/area";
import {
  contaEditada,
  contaNova,
  contaPedida,
  mesPedido,
  pagamento,
  pagamentoDesfeito,
  restauracao,
  semEntrada,
  valoresOcultos,
} from "../contrato.ts";
import {
  type Categoria,
  listaDoMes,
  paraOPainel,
  recusaDoPagamento,
  saldoTotal,
} from "../dominio.ts";
import {
  type CamposDaContaAPagar,
  type CamposDaPreferencia,
  type CamposDaSerie,
  type CamposDoLancamento,
  type CamposDoPagamento,
  gravado,
  gravar,
  hojeDe,
  type Linha,
  marcas,
  momentoDe,
  mudar,
  nascimento,
  type Opcoes,
  preferenciaDeValores,
  TIPOS,
  todos,
} from "./local-base.ts";
import {
  contaBancariaInexistente,
  contasBancarias,
  movimentoAte,
  sigilosos,
} from "./local-razao.ts";

/** As contas a pagar, cada uma com o pagamento que vale e o que o lançamento dele diz. */
export function contasAPagar(
  leitura: LeituraDaArea,
  filtro: { id?: string; comExcluidas?: boolean; sentido?: "pagar" | "receber" } = {},
) {
  const { id, comExcluidas, sentido } = filtro;
  const pagamentos = new Map(
    todos<CamposDoPagamento>(leitura, TIPOS.pagamento)
      .filter((pago) => pago.undone_at === null)
      .map((pago) => [pago.bill_id, pago]),
  );
  const guardadas = id
    ? [gravado<CamposDaContaAPagar>(leitura, TIPOS.conta, id)].filter((linha) => !!linha)
    : todos<CamposDaContaAPagar>(leitura, TIPOS.conta);
  return guardadas
    .filter(
      (conta) =>
        !conta.emptied &&
        (comExcluidas || conta.deleted_at === null) &&
        (!sentido || conta.direction === sentido),
    )
    .map((conta) => {
      const pago = pagamentos.get(conta.id);
      // O lançamento da baixa tem o identificador do pagamento.
      const lancado = pago && gravado<CamposDoLancamento>(leitura, TIPOS.lancamento, pago.id);
      return {
        id: conta.id,
        version: conta.version,
        nome: conta.name,
        // Paga, o valor é o do pagamento.
        valor: pago?.amount_cents ?? conta.amount_cents,
        vencimento: conta.due_on,
        horaDoAviso: conta.alert_time,
        valorCadastrado: conta.amount_cents,
        contaBancaria: lancado?.account_id ?? null,
        categoria: lancado?.category ?? null,
        pagaEm: pago?.paid_on ?? null,
        alteradaEm: conta.changed_at,
        canal: conta.changed_channel,
        excluidaEm: conta.deleted_at,
        sentido: conta.direction,
        serie: conta.series_id,
      };
    });
}
export type ContaLocal = ReturnType<typeof contasAPagar>[number];

/**
 * O que os avisos precisam de cada conta a pagar, também da excluída: é assim que o aviso dela sai.
 * `ativa` é a que ainda está por pagar.
 */
export function contasParaAvisosNoAparelho(leitura: LeituraDaArea) {
  return {
    contas: contasAPagar(leitura, { comExcluidas: true, sentido: "pagar" }).map(
      ({ id, nome, vencimento, horaDoAviso, pagaEm, alteradaEm, excluidaEm }) => ({
        id,
        nome,
        vencimento,
        horaDoAviso,
        ativa: !excluidaEm && !pagaEm,
        excluida: excluidaEm !== null,
        mudadaEm: momentoDe(excluidaEm && excluidaEm > alteradaEm ? excluidaEm : alteradaEm),
      }),
    ),
    valoresAVista: !preferenciaDeValores(leitura).oculto,
  };
}

interface Baixa {
  paid_on: DiaCivil;
  account_id: string | null;
  category: Categoria | null;
}

/**
 * A baixa e o lançamento dela nascem juntos. Devolve o que gravou, ou nada quando a conta já tinha
 * uma baixa valendo.
 */
export function registrarBaixa(
  escrita: EscritaDaArea,
  ids: GeradorDeIds,
  contaId: string,
  baixa: Baixa,
  quando: { agora: Instante; canal: string },
) {
  const conta = gravado<CamposDaContaAPagar>(escrita, TIPOS.conta, contaId);
  const jaTem = todos<CamposDoPagamento>(escrita, TIPOS.pagamento).some(
    (pago) => pago.bill_id === contaId && pago.undone_at === null,
  );
  if (!conta || jaTem) return undefined;
  const id = ids.novo();
  gravar<CamposDoPagamento>(escrita, TIPOS.pagamento, id, 1, {
    bill_id: contaId,
    amount_cents: conta.amount_cents,
    paid_on: baixa.paid_on,
    created_at: quando.agora,
    undone_at: null,
  });
  gravar<CamposDoLancamento>(escrita, TIPOS.lancamento, id, 1, {
    // Receber é a mesma baixa, e cria uma entrada.
    kind: conta.direction === "receber" ? "entrada" : "saida",
    amount_cents: conta.amount_cents,
    occurred_on: baixa.paid_on,
    description: conta.name,
    category: baixa.category,
    account_id: baixa.account_id,
    destination_id: null,
    origin: "conta_a_pagar",
    deleted_at: null,
    ...nascimento(quando),
  });
  return { pagamento: { id, version: 1 }, lancamento: { id, version: 1 } };
}

export function entidadesDaConta({ ids, titular }: Opcoes) {
  const conta: EntidadeLocal = {
    tipo: TIPOS.conta,
    ler(leitura, id) {
      const [lida] = contasAPagar(leitura, { id });
      if (!lida) return null;
      return {
        versao: lida.version,
        campos: {
          name: lida.nome,
          amount_cents: lida.valorCadastrado,
          due_on: lida.vencimento,
          alert_time: lida.horaDoAviso,
          paid_on: lida.pagaEm,
          account_id: lida.contaBancaria,
          category: lida.categoria,
        },
        alteradoEm: momentoDe(lida.alteradaEm),
        canal: lida.canal,
      };
    },
    inserir(escrita, id, alteracao) {
      const campos = contaNova.parse(alteracao.campos);
      gravar<CamposDaContaAPagar>(escrita, TIPOS.conta, id, alteracao.versao, {
        name: campos.name,
        amount_cents: campos.amount_cents,
        due_on: campos.due_on as DiaCivil,
        alert_time: campos.alert_time,
        direction: campos.direction ?? "pagar",
        adjusted: false,
        series_id: null,
        series_period: null,
        series_mark: null,
        removed_by_series: false,
        deleted_at: null,
        ...nascimento(alteracao),
      });
    },
    atualizar(escrita, id, alteracao) {
      const { paid_on, account_id, category, ...dados } = alteracao.campos as Partial<Baixa> &
        Partial<CamposDaContaAPagar> & { paid_on?: DiaCivil | null };
      // Na baixa, o valor é só o que a pessoa viu: quem grava valor é a edição.
      if (paid_on !== undefined) delete dados.amount_cents;
      // Baixa e lançamento nascem e se desfazem juntos, nesta gravação.
      if (paid_on === null) {
        const pago = todos<CamposDoPagamento>(escrita, TIPOS.pagamento).find(
          (linha) => linha.bill_id === id && linha.undone_at === null,
        );
        if (pago) {
          mudar<CamposDoPagamento>(escrita, TIPOS.pagamento, pago.id, {
            undone_at: alteracao.agora,
          });
          mudar<CamposDoLancamento>(escrita, TIPOS.lancamento, pago.id, {
            deleted_at: alteracao.agora,
            ...marcas(alteracao),
          });
        }
      } else if (paid_on !== undefined) {
        registrarBaixa(
          escrita,
          ids,
          id,
          { paid_on, account_id: account_id ?? null, category: category ?? null },
          alteracao,
        );
      }
      mudar<CamposDaContaAPagar>(
        escrita,
        TIPOS.conta,
        id,
        {
          ...dados,
          // Mudada à mão, a repetição não mexe mais nela.
          ...(Object.keys(dados).length > 0 && { adjusted: true }),
          ...marcas(alteracao),
        },
        alteracao.versao,
      );
    },
    remover(escrita, id, alteracao) {
      mudar<CamposDaContaAPagar>(escrita, TIPOS.conta, id, { deleted_at: alteracao.agora });
    },
  };

  /** Para o desfazer e as Excluídas: enxerga tanto a excluída quanto a já restaurada. */
  const paraRestaurar: EntidadeLocal = {
    ...conta,
    ler(leitura, id) {
      const [lida] = contasAPagar(leitura, { id, comExcluidas: true });
      if (!lida) return null;
      return {
        versao: lida.version,
        campos: { deleted: lida.excluidaEm !== null },
        alteradoEm: momentoDe(lida.alteradaEm),
        canal: lida.canal,
      };
    },
    atualizar(escrita, id, alteracao) {
      mudar<CamposDaContaAPagar>(
        escrita,
        TIPOS.conta,
        id,
        { deleted_at: null, removed_by_series: false, ...marcas(alteracao) },
        alteracao.versao,
      );
      // O lançamento excluído enquanto a conta estava fora leva a baixa junto: ela volta a pagar.
      for (const pago of todos<CamposDoPagamento>(escrita, TIPOS.pagamento)) {
        if (pago.bill_id !== id || pago.undone_at !== null) continue;
        const lancado = gravado<CamposDoLancamento>(escrita, TIPOS.lancamento, pago.id);
        if (lancado && lancado.deleted_at !== null)
          mudar<CamposDoPagamento>(escrita, TIPOS.pagamento, pago.id, {
            undone_at: alteracao.agora,
          });
      }
    },
  };

  /** Uma por conta deste Mac. Antes da primeira mudança vale a versão 1, com os valores à vista. */
  const preferencia: EntidadeLocal = {
    tipo: TIPOS.preferencia,
    ler(leitura, id, momento) {
      if (id !== titular) return null;
      const lida = gravado<CamposDaPreferencia>(leitura, TIPOS.preferencia, id);
      return {
        versao: lida?.version ?? 1,
        campos: { hidden: lida?.hidden ?? false },
        alteradoEm: lida ? momentoDe(lida.changed_at) : momento.agora,
        canal: lida?.changed_channel ?? "mac",
      };
    },
    inserir() {
      throw new Error("A preferência já existe para toda conta.");
    },
    atualizar(escrita, id, alteracao) {
      gravar<CamposDaPreferencia>(escrita, TIPOS.preferencia, id, alteracao.versao, {
        hidden: alteracao.campos.hidden as boolean,
        ...marcas(alteracao),
      });
    },
    remover() {
      throw new Error("A preferência não se exclui.");
    },
  };

  return { conta, paraRestaurar, preferencia };
}

/** Paga, o valor que vale é o do pagamento: mudar o da conta não mudaria nada do que se vê. */
function impedimentoDaEdicao(
  leitura: LeituraDaArea,
  id: string,
  campos: Readonly<Record<string, unknown>>,
): Impedimento | null {
  if (campos.amount_cents === undefined) return null;
  const [conta] = contasAPagar(leitura, { id });
  if (!conta?.pagaEm) return null;
  if (conta.sentido === "receber") {
    return {
      code: "valor_ja_recebido",
      message:
        "Este valor já foi recebido. Para mudar, desfaça o recebimento, corrija e registre de novo.",
    };
  }
  return {
    code: "valor_de_conta_paga",
    message:
      "Esta conta já foi paga. Para mudar o valor, desfaça o pagamento, corrija e pague de novo.",
  };
}

/** Com os valores ocultos, o número não entra na resposta. */
const linha =
  (oculto: boolean) =>
  ({ id, version, nome, valor, vencimento, horaDoAviso, pagaEm }: ContaLocal) => ({
    id,
    version,
    nome,
    valor: oculto ? null : valor,
    vencimento,
    horaDoAviso,
    pagaEm,
  });

const contasDoMes: ConsultaLocal<{ mes?: string | undefined }, unknown> = {
  entrada: mesPedido,
  carregar(leitura, entrada, momento) {
    const hoje = hojeDe(momento);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = preferenciaDeValores(leitura);
    const base = { ...preferencia, hoje, fuso: momento.fuso, mes };
    // Oculto, a lista não vai, nem quantas são.
    if (preferencia.oculto)
      return { ...base, contas: [], aPagar: null, vencidas: [], vencidasAPagar: null };
    const lista = listaDoMes(contasAPagar(leitura, { sentido: "pagar" }), mes, hoje);
    return {
      ...base,
      contas: lista.contas.map(linha(false)),
      aPagar: lista.aPagar,
      vencidas: lista.vencidas.map(linha(false)),
      vencidasAPagar: lista.vencidasAPagar,
    };
  },
  montar: (lidos) => lidos,
};

/** No Painel o nome segue à vista, sem o valor. */
const contasDoPainel: ConsultaLocal<object, unknown> = {
  entrada: semEntrada,
  carregar(leitura, _entrada, momento) {
    const hoje = hojeDe(momento);
    const preferencia = preferenciaDeValores(leitura);
    const painel = paraOPainel(contasAPagar(leitura, { sentido: "pagar" }));
    const bancarias = contasBancarias(leitura);
    return {
      ...preferencia,
      temContasBancarias: bancarias.length > 0,
      saldo: preferencia.oculto ? null : saldoTotal(bancarias, movimentoAte(leitura, hoje), hoje),
      hoje,
      fuso: momento.fuso,
      linhas: painel.linhas.map(linha(preferencia.oculto)),
      faltam: painel.faltam,
    };
  },
  montar: (lidos) => lidos,
};

/** A previsão do mês, separada do que já aconteceu. */
const previsaoDoMes: ConsultaLocal<{ mes?: string | undefined }, unknown> = {
  entrada: mesPedido,
  carregar(leitura, entrada, momento) {
    const hoje = hojeDe(momento);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = preferenciaDeValores(leitura);
    const base = { ...preferencia, hoje, fuso: momento.fuso, mes };
    if (preferencia.oculto) return { ...base, aReceber: null, aPagar: null, receber: [] };
    const contas = contasAPagar(leitura);
    const doSentido = (sentido: "pagar" | "receber") =>
      listaDoMes(
        contas.filter((conta) => conta.sentido === sentido),
        mes,
        hoje,
      );
    const receber = doSentido("receber");
    const pagar = doSentido("pagar");
    return {
      ...base,
      // O atrasado continua na previsão até ser recebido.
      aReceber: somar([receber.aPagar, receber.vencidasAPagar]),
      aPagar: somar([pagar.aPagar, pagar.vencidasAPagar]),
      receber: [...receber.vencidas, ...receber.contas].map(linha(false)),
    };
  },
  montar: (lidos) => lidos,
};

function repeticaoDe(leitura: LeituraDaArea, id: string | null, oculto: boolean) {
  const serie: Linha<CamposDaSerie> | undefined = id
    ? gravado<CamposDaSerie>(leitura, TIPOS.serie, id)
    : undefined;
  if (!serie) return null;
  return {
    id: serie.id,
    version: serie.version,
    frequencia: serie.frequency,
    nome: serie.name,
    valor: oculto ? null : serie.amount_cents,
    horaDoAviso: serie.alert_time,
    ate: serie.until_on,
    pausada: serie.paused,
    sucessora: serie.successor_id,
  };
}

const detalheDaConta: ConsultaLocal<{ id: string }, unknown> = {
  entrada: contaPedida,
  carregar(leitura, { id }, momento) {
    const [conta] = contasAPagar(leitura, { id });
    if (!conta) return null;
    const preferencia = preferenciaDeValores(leitura);
    return {
      ...linha(preferencia.oculto)(conta),
      ...preferencia,
      sentido: conta.sentido,
      repeticao: repeticaoDe(leitura, conta.serie, preferencia.oculto),
      hoje: hojeDe(momento),
      contaBancaria: conta.contaBancaria,
      categoria: conta.categoria,
      // Para escolher na baixa.
      contasBancarias: contasBancarias(leitura).map(({ id, nome }) => ({ id, nome })),
    };
  },
  montar: (lidos) => lidos,
};

export const consultasDaConta = { contasDoMes, contasDoPainel, detalheDaConta, previsaoDoMes };

export function comandosDaConta(opcoes: Opcoes): Record<string, ComandoLocal> {
  const { conta, paraRestaurar, preferencia } = entidadesDaConta(opcoes);
  return {
    criarContaAPagar: { operacao: "criar", entidade: conta, campos: contaNova, sigilosos },
    editarContaAPagar: {
      operacao: "editar",
      entidade: conta,
      campos: contaEditada,
      sigilosos,
      impedimento: impedimentoDaEdicao,
    },
    pagarConta: {
      operacao: "editar",
      entidade: conta,
      campos: pagamento,
      sigilosos,
      // Pagamento no futuro, ou um segundo dia para o que já foi pago, não entram.
      impedimento(leitura, id, campos, momento) {
        const pagaEm = campos.paid_on as DiaCivil;
        const recusa = recusaDoPagamento(pagaEm, hojeDe(momento));
        if (recusa) return { code: "pagamento_no_futuro", message: recusa };
        const [lida] = contasAPagar(leitura, { id });
        if (lida?.pagaEm && lida.pagaEm !== pagaEm) {
          return lida.sentido === "receber"
            ? { code: "ja_recebida", message: "Este valor já está recebido." }
            : { code: "ja_paga", message: "Esta conta já está paga." };
        }
        return contaBancariaInexistente(leitura, [campos.account_id]);
      },
      // O mesmo pagamento, no mesmo dia, já está feito: repetir não muda nada.
      jaCumprido: (atual, campos) =>
        atual.campos.paid_on !== null &&
        atual.campos.paid_on === campos.paid_on &&
        ["amount_cents", "account_id", "category"].every(
          (nome) => campos[nome] === undefined || campos[nome] === atual.campos[nome],
        ),
      exigeVersaoVista: (campos) => campos.amount_cents === undefined,
    },
    desfazerPagamento: {
      operacao: "editar",
      entidade: conta,
      campos: pagamentoDesfeito,
      sigilosos,
      semJuncao: true,
    },
    excluirContaAPagar: { operacao: "excluir", entidade: conta },
    restaurarContaAPagar: { operacao: "editar", entidade: paraRestaurar, campos: restauracao },
    mudarValoresOcultos: { operacao: "editar", entidade: preferencia, campos: valoresOcultos },
  };
}
