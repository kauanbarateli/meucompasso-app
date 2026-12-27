/** A lista do mês, o bloco do Painel e uma conta. */
import { somar } from "@app/base/dinheiro";
import type { Id } from "@app/base/identificadores";
import { diaCivilDe } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { contaPedida, mesPedido, semEntrada } from "../contrato.ts";
import {
  limitesDoMes,
  listaDoMes,
  paraOPainel,
  previsto,
  resultadoDoMes,
  saldoDaConta,
  saldoTotal,
} from "../dominio.ts";
import { type ContaGuardada, contasDoTitular } from "./leitura.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { contasBancariasDoTitular, lancamentosDoTitular, movimentoAte } from "./razao.ts";
import { seriesDoTitular } from "./serie.ts";

const LER = "financas.ler";
// Dinheiro e avisos ficam só no aplicativo até o ticket dos agentes (MC26-01).
const LEITURA = { soNoAplicativo: true, capacidadeDoAplicativo: LER } as const;
const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

/** Com os valores ocultos, o número não entra na resposta. */
const linha =
  (oculto: boolean) =>
  ({ id, version, nome, valor, vencimento, horaDoAviso, pagaEm }: ContaGuardada) => ({
    id,
    version,
    nome,
    valor: oculto ? null : valor,
    vencimento,
    horaDoAviso,
    pagaEm,
  });

const contasDoMes: Consulta<{ mes?: string | undefined }, unknown> = {
  ...LEITURA,
  entrada: mesPedido,
  async carregar(contexto, entrada) {
    const hoje = hojeDe(contexto);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = await preferenciaDeValores(contexto);
    // Oculto, a lista não vai, nem quantas são.
    if (preferencia.oculto) {
      return {
        ...preferencia,
        hoje,
        fuso: contexto.fuso,
        mes,
        contas: [],
        aPagar: null,
        vencidas: [],
        vencidasAPagar: null,
      };
    }
    const lista = listaDoMes(await contasDoTitular(contexto, { sentido: "pagar" }), mes, hoje);
    return {
      ...preferencia,
      hoje,
      fuso: contexto.fuso,
      mes,
      contas: lista.contas.map(linha(false)),
      aPagar: lista.aPagar,
      vencidas: lista.vencidas.map(linha(false)),
      vencidasAPagar: lista.vencidasAPagar,
    };
  },
  montar: (linhas) => linhas,
};

/** No Painel o nome segue à vista, sem o valor. */
const contasDoPainel: Consulta<object, unknown> = {
  ...LEITURA,
  entrada: semEntrada,
  async carregar(contexto) {
    const hoje = hojeDe(contexto);
    const preferencia = await preferenciaDeValores(contexto);
    const painel = paraOPainel(await contasDoTitular(contexto, { sentido: "pagar" }));
    const bancarias = await contasBancariasDoTitular(contexto);
    return {
      ...preferencia,
      temContasBancarias: bancarias.length > 0,
      saldo: preferencia.oculto
        ? null
        : saldoTotal(bancarias, await movimentoAte(contexto, hoje), hoje),
      hoje,
      fuso: contexto.fuso,
      linhas: painel.linhas.map(linha(preferencia.oculto)),
      faltam: painel.faltam,
    };
  },
  montar: (linhas) => linhas,
};

async function repeticaoDe(contexto: Contexto, id: Id | null, oculto: boolean) {
  const [serie] = id ? await seriesDoTitular(contexto, { ids: [id] }) : [];
  if (!serie) return null;
  return {
    id: serie.id,
    version: serie.version,
    frequencia: serie.frequencia,
    nome: serie.nome,
    valor: oculto ? null : serie.valor,
    horaDoAviso: serie.horaDoAviso,
    ate: serie.ate,
    pausada: serie.pausada,
    sucessora: serie.sucessora,
  };
}

/** A previsão do mês, separada do que já aconteceu. */
const previsaoDoMes: Consulta<{ mes?: string | undefined }, unknown> = {
  ...LEITURA,
  entrada: mesPedido,
  async carregar(contexto, entrada) {
    const hoje = hojeDe(contexto);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = await preferenciaDeValores(contexto);
    const base = { ...preferencia, hoje, fuso: contexto.fuso, mes };
    if (preferencia.oculto) return { ...base, aReceber: null, aPagar: null, receber: [] };
    const contas = await contasDoTitular(contexto);
    const receber = listaDoMes(
      contas.filter((conta) => conta.sentido === "receber"),
      mes,
      hoje,
    );
    const pagar = listaDoMes(
      contas.filter((conta) => conta.sentido === "pagar"),
      mes,
      hoje,
    );
    return {
      ...base,
      // O atrasado continua na previsão até ser recebido.
      aReceber: somar([receber.aPagar, receber.vencidasAPagar]),
      aPagar: somar([pagar.aPagar, pagar.vencidasAPagar]),
      receber: [...receber.vencidas, ...receber.contas].map(linha(false)),
    };
  },
  montar: (linhas) => linhas,
};

const detalheDaConta: Consulta<{ id: string }, unknown> = {
  ...LEITURA,
  entrada: contaPedida,
  async carregar(contexto, { id }) {
    const [conta] = await contasDoTitular(contexto, { ids: [id as Id] });
    if (!conta) return null;
    const preferencia = await preferenciaDeValores(contexto);
    return {
      ...linha(preferencia.oculto)(conta),
      ...preferencia,
      sentido: conta.sentido,
      repeticao: await repeticaoDe(contexto, conta.serie, preferencia.oculto),
      hoje: hojeDe(contexto),
      contaBancaria: conta.contaBancaria,
      categoria: conta.categoria,
      // Para escolher na baixa.
      contasBancarias: (await contasBancariasDoTitular(contexto)).map(({ id, nome }) => ({
        id,
        nome,
      })),
    };
  },
  montar: (linhas) => linhas,
};

/** O que o mês diz do dinheiro: saldo, resultado e lançamentos. */
const extratoDoMes: Consulta<{ mes?: string | undefined }, unknown> = {
  ...LEITURA,
  entrada: mesPedido,
  async carregar(contexto, entrada) {
    const hoje = hojeDe(contexto);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = await preferenciaDeValores(contexto);
    const { oculto } = preferencia;
    const bancarias = await contasBancariasDoTitular(contexto);
    // Oculto, nenhum lançamento é lido. À vista, vêm só os do mês; o saldo chega somado.
    const lancamentos = oculto ? [] : await lancamentosDoTitular(contexto, limitesDoMes(mes));
    const movimento = oculto ? [] : await movimentoAte(contexto, hoje);
    return {
      ...preferencia,
      temContasBancarias: bancarias.length > 0,
      hoje,
      mes,
      contasBancarias: bancarias.map((conta) => ({
        id: conta.id,
        version: conta.version,
        nome: conta.nome,
        tipo: conta.tipo,
        saldoInicial: oculto ? null : conta.saldoInicial,
        saldo: oculto ? null : saldoDaConta(conta, movimento, hoje),
      })),
      saldo: oculto ? null : saldoTotal(bancarias, movimento, hoje),
      resultado: oculto ? null : resultadoDoMes(lancamentos, mes, hoje),
      lancamentos: lancamentos
        .sort((a, b) => b.dia.localeCompare(a.dia) || b.id.localeCompare(a.id))
        .map((l) => ({
          id: l.id,
          version: l.version,
          tipo: l.tipo,
          valor: l.valor,
          dia: l.dia,
          descricao: l.descricao,
          categoria: l.categoria,
          conta: l.conta,
          destino: l.destino,
          daBaixa: l.daBaixa,
          daContaExcluida: l.daContaExcluida,
          previsto: previsto(l, hoje),
        })),
    };
  },
  montar: (linhas) => linhas,
};

export const consultas = {
  contasDoMes,
  contasDoPainel,
  detalheDaConta,
  extratoDoMes,
  previsaoDoMes,
};
