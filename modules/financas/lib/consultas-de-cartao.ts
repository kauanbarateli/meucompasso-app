/** Os cartões com a próxima fatura de cada um, e as faturas de um cartão (MC19-03). */
import { somar } from "@app/base/dinheiro";
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, somarDias } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { cartaoPedido, semEntrada } from "../contrato.ts";
import { saldoTotal, situacaoDaFatura } from "../dominio.ts";
import {
  type CartaoGuardado,
  cartoesDoTitular,
  type Fatura,
  itensDosCartoes,
  montarFaturas,
  pagamentosDosCartoes,
  partesDosPagamentos,
} from "./cartao-dados.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { contasBancariasDoTitular, lancamentosDoTitular } from "./razao.ts";
import { tabelas } from "./tabelas.ts";

const LEITURA = { soNoAplicativo: true, capacidadeDoAplicativo: "financas.ler" } as const;
/** Até quando um lançamento já registrado é oferecido para ligar ao pagamento. */
const DIAS_PARA_LIGAR = 90;
const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

const identidade = ({ id, version, nome, fechamento, vencimento }: CartaoGuardado) => ({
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

const cartoes: Consulta<object, unknown> = {
  ...LEITURA,
  entrada: semEntrada,
  async carregar(contexto) {
    const hoje = hojeDe(contexto);
    const preferencia = await preferenciaDeValores(contexto);
    const bancarias = await contasBancariasDoTitular(contexto);
    const base = { ...preferencia, hoje, temContasBancarias: bancarias.length > 0 };
    const guardados = await cartoesDoTitular(contexto);
    // Oculto, nenhuma parcela é lida: só os nomes.
    if (preferencia.oculto) {
      return {
        ...base,
        cartoes: guardados.map((c) => ({ ...identidade(c), proxima: null, credito: null })),
        faltaPagar: null,
        saldoApos: null,
      };
    }
    const itens = await itensDosCartoes(contexto);
    const partes = await partesDosPagamentos(contexto);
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
        ? somar([
            saldoTotal(bancarias, await lancamentosDoTitular(contexto), hoje) ?? 0,
            -faltaPagar,
          ])
        : null,
    };
  },
  montar: (linhas) => linhas,
};

const faturasDoCartao: Consulta<{ id: string }, unknown> = {
  ...LEITURA,
  entrada: cartaoPedido,
  async carregar(contexto, { id }) {
    const [cartao] = await cartoesDoTitular(contexto, id as Id);
    if (!cartao) return null;
    const hoje = hojeDe(contexto);
    const preferencia = await preferenciaDeValores(contexto);
    const { oculto } = preferencia;
    const valor = (numero: number) => (oculto ? null : numero);
    const itens = await itensDosCartoes(contexto, { cartao: cartao.id });
    const partes = await partesDosPagamentos(contexto, cartao.id);
    const pagamentos = await pagamentosDosCartoes(contexto, { cartao: cartao.id });
    const compras = new Map(
      (
        await tabelas(contexto)
          .selectFrom("card_purchases")
          .select(["id", "version"])
          .where("owner_id", "=", contexto.titular)
          .where("card_id", "=", cartao.id)
          .execute()
      ).map((compra) => [compra.id, compra.version]),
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
      contasBancarias: (await contasBancariasDoTitular(contexto)).map(({ id, nome }) => ({
        id,
        nome,
      })),
      lancamentos: oculto ? [] : await lancamentosParaLigar(contexto, hoje),
    };
  },
  montar: (linhas) => linhas,
};

/** Saídas registradas à mão, recentes, que ainda não pagam fatura nenhuma. */
async function lancamentosParaLigar(contexto: Contexto, hoje: ReturnType<typeof hojeDe>) {
  const desde = somarDias(hoje, -DIAS_PARA_LIGAR);
  const ligados = new Set((await pagamentosDosCartoes(contexto)).map((p) => p.lancamento));
  return (await lancamentosDoTitular(contexto))
    .filter(
      (l) =>
        l.tipo === "saida" && !l.daBaixa && l.dia <= hoje && l.dia >= desde && !ligados.has(l.id),
    )
    .sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id))
    .map(({ id, descricao, dia, valor }) => ({ id, descricao, dia, valor }));
}

export const consultasDeCartao = { cartoes, faturasDoCartao };
