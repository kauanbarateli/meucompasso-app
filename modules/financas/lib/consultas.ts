/** A lista do mês, o bloco do Painel e uma conta. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { contaPedida, mesPedido, semEntrada } from "../contrato.ts";
import { listaDoMes, paraOPainel } from "../dominio.ts";
import { type ContaGuardada, contasDoTitular } from "./leitura.ts";

const LER = "financas.ler";
const hojeDe = ({ agora, fuso }: Contexto) => diaCivilDe(agora, fuso);

const linha = ({ id, version, nome, valor, vencimento, horaDoAviso, pagaEm }: ContaGuardada) => ({
  id,
  version,
  nome,
  valor,
  vencimento,
  horaDoAviso,
  pagaEm,
});

const contasDoMes: Consulta<{ mes?: string | undefined }, unknown> = {
  capacidade: LER,
  entrada: mesPedido,
  async carregar(contexto, entrada) {
    const hoje = hojeDe(contexto);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const lista = listaDoMes(await contasDoTitular(contexto), mes, hoje);
    return {
      hoje,
      mes,
      contas: lista.contas.map(linha),
      aPagar: lista.aPagar,
      vencidas: lista.vencidas.map(linha),
      vencidasAPagar: lista.vencidasAPagar,
    };
  },
  montar: (linhas) => linhas,
};

const contasDoPainel: Consulta<object, unknown> = {
  capacidade: LER,
  entrada: semEntrada,
  async carregar(contexto) {
    const painel = paraOPainel(await contasDoTitular(contexto));
    return {
      hoje: hojeDe(contexto),
      fuso: contexto.fuso,
      linhas: painel.linhas.map(linha),
      faltam: painel.faltam,
    };
  },
  montar: (linhas) => linhas,
};

const detalheDaConta: Consulta<{ id: string }, unknown> = {
  capacidade: LER,
  entrada: contaPedida,
  async carregar(contexto, { id }) {
    const [conta] = await contasDoTitular(contexto, { ids: [id as Id] });
    return conta ? { ...linha(conta), hoje: hojeDe(contexto) } : null;
  },
  montar: (linhas) => linhas,
};

export const consultas = { contasDoMes, contasDoPainel, detalheDaConta };
