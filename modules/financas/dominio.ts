/**
 * Regras puras da conta a pagar: o valor digitado, o que está vencido, os totais e a ordem em que
 * aparece. Valor é sempre centavo inteiro, e o dia de hoje chega por parâmetro.
 */
import { type Centavos, somar } from "@app/base/dinheiro";
import { type DiaCivil, somarDias } from "@app/base/tempo";

export const VALOR_MINIMO: Centavos = 1;
export const VALOR_MAXIMO: Centavos = 999_999_999;
export const TAMANHO_DO_NOME = 80;
export const CONTAS_NO_PAINEL = 4;
export const DIAS_PARA_DESFAZER_EXCLUSAO = 30;

/**
 * Aceita "148", "148,00", "1.148", "1.148,00" e "148.00". Ponto com duas casas no fim é decimal;
 * com grupos de três, é milhar. O resto não se adivinha.
 */
export function lerValor(texto: string): Centavos | null {
  const limpo = texto.replace(/^\s*R\$/, "").replace(/\s/g, "");
  const lido =
    /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(limpo) ?? /^(\d+)\.(\d{2})$/.exec(limpo);
  if (!lido) return null;
  const reais = (lido[1] as string).replace(/\./g, "");
  if (reais.length > 9) return null;
  const centavos = Number(reais) * 100 + Number((lido[2] ?? "").padEnd(2, "0"));
  return centavos >= VALOR_MINIMO && centavos <= VALOR_MAXIMO ? centavos : null;
}

/** A conta como as listas a leem. */
export interface Conta {
  nome: string;
  valor: Centavos;
  vencimento: DiaCivil;
  pagaEm: DiaCivil | null;
}

export const vencida = (conta: Pick<Conta, "vencimento" | "pagaEm">, hoje: DiaCivil) =>
  conta.pagaEm === null && conta.vencimento < hoje;

export const diasEntre = (de: DiaCivil, ate: DiaCivil) =>
  Math.round((Date.parse(ate) - Date.parse(de)) / 86_400_000);

/** "2027-03" mais um número de meses. */
export function somarMeses(mes: string, quantidade: number): string {
  const [ano = 0, numero = 0] = mes.split("-").map(Number);
  const total = ano * 12 + (numero - 1) + quantidade;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** O primeiro e o último dia do mês. */
export function limitesDoMes(mes: string): { de: DiaCivil; ate: DiaCivil } {
  const de = `${mes}-01` as DiaCivil;
  return { de, ate: somarDias(`${somarMeses(mes, 1)}-01` as DiaCivil, -1) };
}

const porVencimento = (a: Conta, b: Conta) =>
  a.vencimento.localeCompare(b.vencimento) || a.nome.localeCompare(b.nome, "pt-BR");

const emAberto = (contas: readonly Conta[]) =>
  somar(contas.filter(({ pagaEm }) => pagaEm === null).map(({ valor }) => valor));

/**
 * As do mês pedido, pagas ou não, e à parte as vencidas de outros meses. Cada grupo tem o seu
 * total, e o que foi pago não entra em nenhum.
 */
export function listaDoMes<C extends Conta>(contas: readonly C[], mes: string, hoje: DiaCivil) {
  const doMes = contas.filter(({ vencimento }) => vencimento.startsWith(mes)).sort(porVencimento);
  const vencidas = contas
    .filter((conta) => !conta.vencimento.startsWith(mes) && vencida(conta, hoje))
    .sort(porVencimento);
  return {
    contas: doMes,
    aPagar: emAberto(doMes),
    vencidas,
    vencidasAPagar: emAberto(vencidas),
  };
}

/** No Painel, só o que falta pagar: as vencidas vêm primeiro, por serem as mais antigas. */
export function paraOPainel<C extends Conta>(contas: readonly C[]) {
  const abertas = contas.filter(({ pagaEm }) => pagaEm === null).sort(porVencimento);
  return {
    linhas: abertas.slice(0, CONTAS_NO_PAINEL),
    faltam: Math.max(0, abertas.length - CONTAS_NO_PAINEL),
  };
}

export const recusaDoPagamento = (pagaEm: DiaCivil, hoje: DiaCivil) =>
  pagaEm > hoje ? "A data do pagamento não pode ser no futuro." : null;
