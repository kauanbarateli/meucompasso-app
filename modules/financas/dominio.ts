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

/** O saldo inicial pode ser zero ou negativo. */
export function lerSaldo(texto: string): Centavos | null {
  const limpo = texto.replace(/\s|R\$/g, "");
  const negativo = limpo.startsWith("-") || limpo.startsWith("−");
  const modulo = negativo ? limpo.slice(1) : limpo;
  if (/^0+(?:[.,]0{1,2})?$/.test(modulo)) return 0;
  const centavos = lerValor(modulo);
  return centavos === null ? null : negativo ? -centavos : centavos;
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

// Lançamentos e saldo (MC18-02). Lançamento é o que aconteceu; com dia no futuro, é previsto.

export const MOVIMENTOS = ["entrada", "saida", "transferencia"] as const;
export type Movimento = (typeof MOVIMENTOS)[number];

export const CATEGORIAS = [
  "alimentacao",
  "moradia",
  "transporte",
  "saude",
  "educacao",
  "lazer",
  "trabalho",
  "outros",
] as const;
export type Categoria = (typeof CATEGORIAS)[number];
export const ROTULOS_DAS_CATEGORIAS: Readonly<Record<Categoria, string>> = {
  alimentacao: "Alimentação",
  moradia: "Moradia",
  transporte: "Transporte",
  saude: "Saúde",
  educacao: "Educação",
  lazer: "Lazer",
  trabalho: "Trabalho",
  outros: "Outros",
};

export const TIPOS_DE_CONTA = ["corrente", "poupanca", "dinheiro", "investimento"] as const;
export type TipoDeConta = (typeof TIPOS_DE_CONTA)[number];
export const ROTULOS_DOS_TIPOS_DE_CONTA: Readonly<Record<TipoDeConta, string>> = {
  corrente: "Conta corrente",
  poupanca: "Poupança",
  dinheiro: "Dinheiro",
  investimento: "Investimento",
};

/** O que o saldo e o resultado precisam saber de um lançamento. */
export interface Lancamento {
  tipo: Movimento;
  valor: Centavos;
  dia: DiaCivil;
  /** Sem conta bancária, não muda saldo. */
  conta: string | null;
  /** Só na transferência. */
  destino: string | null;
}

export interface ContaBancaria {
  id: string;
  saldoInicial: Centavos;
}

export const previsto = (lancamento: Pick<Lancamento, "dia">, hoje: DiaCivil) =>
  lancamento.dia > hoje;

/** Quanto o lançamento muda uma conta. A transferência tira de uma e põe na outra. */
function efeito(lancamento: Lancamento, conta: string): Centavos {
  const { tipo, valor } = lancamento;
  if (tipo === "transferencia") {
    return lancamento.destino === conta ? valor : lancamento.conta === conta ? -valor : 0;
  }
  if (lancamento.conta !== conta) return 0;
  return tipo === "entrada" ? valor : -valor;
}

/** O saldo se calcula: o inicial mais o que já aconteceu até hoje. Nada é guardado pronto. */
export const saldoDaConta = (
  conta: ContaBancaria,
  lancamentos: readonly Lancamento[],
  hoje: DiaCivil,
) =>
  somar([
    conta.saldoInicial,
    ...lancamentos.filter((l) => !previsto(l, hoje)).map((l) => efeito(l, conta.id)),
  ]);

/** Nulo é "sem saldo", que não é zero: não há conta bancária. */
export function saldoTotal(
  contas: readonly ContaBancaria[],
  lancamentos: readonly Lancamento[],
  hoje: DiaCivil,
): Centavos | null {
  return contas.length
    ? somar(contas.map((conta) => saldoDaConta(conta, lancamentos, hoje)))
    : null;
}

/** Entradas menos saídas que já aconteceram no mês. Transferir não é ganho nem gasto. */
export function resultadoDoMes(
  lancamentos: readonly Lancamento[],
  mes: string,
  hoje: DiaCivil,
): Centavos {
  return somar(
    lancamentos
      .filter((l) => l.dia.startsWith(mes) && !previsto(l, hoje) && l.tipo !== "transferencia")
      .map((l) => (l.tipo === "entrada" ? l.valor : -l.valor)),
  );
}

export function recusaDoLancamento({
  tipo,
  conta,
  destino,
}: Pick<Lancamento, "tipo" | "conta" | "destino">): string | null {
  if (tipo !== "transferencia") {
    return destino ? "Só a transferência tem conta de destino." : null;
  }
  if (!conta || !destino) return "Escolha de qual conta sai e em qual entra.";
  return conta === destino ? "Escolha duas contas diferentes." : null;
}

// Gastos por período (MC19-01). Gasto é a saída que já aconteceu; transferir não é gastar.

export const PERIODOS = ["semana", "mes"] as const;
export type Periodo = (typeof PERIODOS)[number];

const diaDoMesDe = (dia: DiaCivil) => Number(dia.slice(8, 10));

/**
 * Semana são os sete dias que terminam hoje, contra os sete antes deles. Mês é o mês até hoje,
 * contra o anterior. A comparação vai só até onde os dois têm dia: em 31 de março, até o último
 * de fevereiro.
 */
export function janelasDeGasto(periodo: Periodo, hoje: DiaCivil) {
  if (periodo === "semana") {
    const de = somarDias(hoje, -6);
    return { de, ate: hoje, anteriorDe: somarDias(hoje, -13), diasAnteriores: 7, comparaveis: 7 };
  }
  const mes = hoje.slice(0, 7);
  const anterior = limitesDoMes(somarMeses(mes, -1));
  const diasAnteriores = diaDoMesDe(anterior.ate);
  return {
    de: limitesDoMes(mes).de,
    ate: hoje,
    anteriorDe: anterior.de,
    diasAnteriores,
    comparaveis: Math.min(diaDoMesDe(hoje), diasAnteriores),
  };
}

/** O que saiu num dia numa categoria: é o que o banco devolve. */
export interface Soma {
  dia: DiaCivil;
  categoria: CategoriaDeGasto | null;
  valor: Centavos;
}

/** Inteiros que fecham em 100: o que sobra do arredondamento vai para os maiores restos. */
function porcentagens(valores: readonly Centavos[]): number[] {
  const total = somar(valores);
  if (!total) return valores.map(() => 0);
  const exatas = valores.map((valor) => (valor * 100) / total);
  const inteiras = exatas.map(Math.floor);
  const porResto = exatas
    .map((exata, posicao) => ({ posicao, resto: exata - Math.floor(exata) }))
    .sort((a, b) => b.resto - a.resto);
  for (const { posicao } of porResto.slice(0, 100 - somar(inteiras))) {
    inteiras[posicao] = (inteiras[posicao] as number) + 1;
  }
  return inteiras;
}

/** O gasto de cada categoria entre dois dias, da maior para a menor. */
export function gastosPorCategoria(somas: readonly Soma[], de: DiaCivil, ate: DiaCivil) {
  const porCategoria = new Map<CategoriaDeGasto | null, Centavos>();
  for (const { dia, categoria, valor } of somas) {
    if (dia < de || dia > ate) continue;
    porCategoria.set(categoria, somar([porCategoria.get(categoria) ?? 0, valor]));
  }
  const rotulo = (categoria: CategoriaDeGasto | null) =>
    categoria ? ROTULOS_DOS_GASTOS[categoria] : "Sem categoria";
  return (
    [...porCategoria]
      .map(([categoria, valor]) => ({ categoria, valor }))
      // Categoria que o crédito zerou não aparece.
      .filter(({ valor }) => valor !== 0)
      .sort(
        (a, b) =>
          b.valor - a.valor || rotulo(a.categoria).localeCompare(rotulo(b.categoria), "pt-BR"),
      )
  );
}

/**
 * A única soma dos gastos. `somas` pode trazer qualquer dia: o que não é do período nem do
 * anterior fica de fora. O total e as categorias são dos gastos de cada dia, nunca das barras.
 */
export function gastosDoPeriodo(periodo: Periodo, hoje: DiaCivil, somas: readonly Soma[]) {
  const janelas = janelasDeGasto(periodo, hoje);
  const porDia = new Map<string, Centavos>();
  for (const { dia, valor } of somas) porDia.set(dia, somar([porDia.get(dia) ?? 0, valor]));

  let acumulado = 0;
  let acumuladoAnterior = 0;
  const dias = Array.from({ length: diasEntre(janelas.de, janelas.ate) + 1 }, (_, posicao) => {
    const dia = somarDias(janelas.de, posicao);
    const gasto = porDia.get(dia) ?? 0;
    acumulado = somar([acumulado, gasto]);
    let anterior: { dia: DiaCivil; gasto: Centavos; acumulado: Centavos } | null = null;
    // O mês anterior pode ser mais curto: aí não há par para o dia.
    if (posicao < janelas.diasAnteriores) {
      const outro = somarDias(janelas.anteriorDe, posicao);
      const gastoDoOutro = porDia.get(outro) ?? 0;
      acumuladoAnterior = somar([acumuladoAnterior, gastoDoOutro]);
      anterior = { dia: outro, gasto: gastoDoOutro, acumulado: acumuladoAnterior };
    }
    return { dia, gasto, acumulado, anterior };
  });

  const categorias = gastosPorCategoria(somas, janelas.de, janelas.ate);
  const partes = porcentagens(
    // Categoria que o estorno deixou negativa não tem parte no todo.
    categorias.map(({ valor }) => Math.max(0, valor)),
  );

  const ultimoComparado = dias[janelas.comparaveis - 1] as (typeof dias)[number];
  return {
    de: janelas.de,
    ate: janelas.ate,
    total: acumulado,
    comparacao: {
      ate: ultimoComparado.dia,
      atual: ultimoComparado.acumulado,
      anteriorDe: janelas.anteriorDe,
      anteriorAte: somarDias(janelas.anteriorDe, janelas.comparaveis - 1),
      anterior: ultimoComparado.anterior?.acumulado ?? 0,
    },
    dias,
    categorias: categorias.map((linha, posicao) => ({
      ...linha,
      porcentagem: partes[posicao] as number,
    })),
  };
}
export type Gastos = ReturnType<typeof gastosDoPeriodo>;

/** Três degraus redondos que cobrem o maior valor, de R$ 1,00 para cima. */
export function degrauDaEscala(maximo: Centavos): Centavos {
  const alvo = Math.max(maximo / 3, 100);
  const base = 10 ** Math.floor(Math.log10(alvo));
  return [1, 2, 2.5, 5, 10]
    .map((vezes) => vezes * base)
    .find((degrau) => degrau >= alvo) as Centavos;
}

/** Dia 29 a 31 em mês curto é o último dia do mês. */
export function noMes(mes: string, dia: number): DiaCivil {
  const ultimo = Number(limitesDoMes(mes).ate.slice(8));
  return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, "0")}` as DiaCivil;
}

// Cartão, parcelas e fatura (MC19-03). Compra não é gasto: o gasto nasce do pagamento. Nenhum
// total é guardado: a fatura se calcula dos itens e das partes dos pagamentos.

export const PARCELAS_NO_MAXIMO = 48;
export const TAMANHO_DO_NOME_DO_CARTAO = 60;
export const TIPOS_DE_ITEM = ["parcela", "estorno", "juros", "ajuste"] as const;
export type TipoDeItem = (typeof TIPOS_DE_ITEM)[number];
export const ROTULOS_DOS_TIPOS_DE_ITEM: Readonly<Record<TipoDeItem, string>> = {
  parcela: "Parcela",
  estorno: "Estorno",
  juros: "Juros",
  ajuste: "Ajuste",
};

/** Juros têm categoria própria, que só a fatura usa. */
export const CATEGORIAS_DE_GASTO = [...CATEGORIAS, "juros"] as const;
export type CategoriaDeGasto = (typeof CATEGORIAS_DE_GASTO)[number];
export const ROTULOS_DOS_GASTOS: Readonly<Record<CategoriaDeGasto, string>> = {
  ...ROTULOS_DAS_CATEGORIAS,
  juros: "Juros",
};

export interface DiasDoCartao {
  fechamento: number;
  vencimento: number;
}

export interface DatasDaFatura {
  /** O mês em que vence, que dá o nome à fatura. */
  mes: string;
  fecha: DiaCivil;
  vence: DiaCivil;
}

export function datasDaFatura(mes: string, { fechamento, vencimento }: DiasDoCartao) {
  // Vencimento antes do fechamento no calendário é do mês seguinte ao do fechamento.
  const mesDoFechamento = vencimento > fechamento ? mes : somarMeses(mes, -1);
  return {
    mes,
    fecha: noMes(mesDoFechamento, fechamento),
    vence: noMes(mes, vencimento),
  } satisfies DatasDaFatura;
}

/** O mês da fatura de uma compra. No dia do fechamento ela já vai para a seguinte. */
export function faturaDaCompra(dia: DiaCivil, { fechamento, vencimento }: DiasDoCartao): string {
  const mes = dia.slice(0, 7);
  const mesDoFechamento = dia < noMes(mes, fechamento) ? mes : somarMeses(mes, 1);
  return vencimento > fechamento ? mesDoFechamento : somarMeses(mesDoFechamento, 1);
}

export interface ValorPorCategoria {
  categoria: CategoriaDeGasto;
  valor: Centavos;
}

const porMaiorValor = (a: ValorPorCategoria, b: ValorPorCategoria) =>
  b.valor - a.valor ||
  ROTULOS_DOS_GASTOS[a.categoria].localeCompare(ROTULOS_DOS_GASTOS[b.categoria], "pt-BR");

/**
 * Divide `valor` na proporção do que está em aberto. `valor` não passa da soma, e os abertos são
 * positivos. O centavo que sobra vai para a de maior valor em aberto e, no empate, para a primeira
 * em ordem alfabética; se sobram mais, um para cada uma, nessa ordem.
 */
export function ratear(valor: Centavos, abertos: readonly ValorPorCategoria[]) {
  const total = BigInt(somar(abertos.map((aberto) => aberto.valor)));
  if (!total) return [];
  const partes = [...abertos].sort(porMaiorValor).map(({ categoria, valor: aberto }) => ({
    categoria,
    // O produto passa do inteiro seguro: a conta é feita com inteiros grandes.
    valor: Number((BigInt(valor) * BigInt(aberto)) / total),
  }));
  const resto = valor - somar(partes.map((parte) => parte.valor));
  return partes
    .map((parte, posicao) => (posicao < resto ? { ...parte, valor: parte.valor + 1 } : parte))
    .filter((parte) => parte.valor !== 0);
}

export interface LancadoNaFatura extends ValorPorCategoria {
  mes: string;
}

export interface FaturaCalculada {
  mes: string;
  /** A soma dos itens. Negativa quando há mais estorno que compra. */
  total: Centavos;
  /** A soma das partes dos pagamentos. */
  pago: Centavos;
  /** O que falta pagar, já descontado o crédito das anteriores. Nunca negativo. */
  aberto: Centavos;
  /** O que falta por categoria. As negativas são crédito, usado no primeiro pagamento. */
  abertos: ValorPorCategoria[];
  /** O crédito que passa para a fatura seguinte, em valor positivo. */
  credito: Centavos;
  /** O que o crédito quitou: conta como gasto no vencimento, e soma zero. */
  cobertas: ValorPorCategoria[];
}

/** As faturas de um cartão, da mais antiga para a mais nova, com o crédito passando adiante. */
export function calcularFaturas(
  itens: readonly LancadoNaFatura[],
  partes: readonly LancadoNaFatura[],
): FaturaCalculada[] {
  const meses = [...new Set([...itens, ...partes].map(({ mes }) => mes))].sort();
  let credito: ValorPorCategoria[] = [];
  return meses.map((mes) => {
    const porCategoria = new Map<CategoriaDeGasto, Centavos>();
    const juntar = ({ categoria, valor }: ValorPorCategoria, sinal = 1) =>
      porCategoria.set(categoria, somar([porCategoria.get(categoria) ?? 0, sinal * valor]));
    const dosItens = itens.filter((item) => item.mes === mes);
    const dasPartes = partes.filter((parte) => parte.mes === mes);
    for (const valor of credito) juntar(valor);
    for (const item of dosItens) juntar(item);
    for (const parte of dasPartes) juntar(parte, -1);
    const sobra = [...porCategoria]
      .map(([categoria, valor]) => ({ categoria, valor }))
      .filter(({ valor }) => valor !== 0)
      .sort(porMaiorValor);
    const soma = somar(sobra.map(({ valor }) => valor));
    let cobertas: ValorPorCategoria[] = [];
    credito = [];
    if (soma <= 0) {
      const devidas = sobra.filter(({ valor }) => valor > 0);
      const negativas = sobra
        .filter(({ valor }) => valor < 0)
        .map(({ categoria, valor }) => ({ categoria, valor: -valor }));
      const usado = ratear(somar(devidas.map(({ valor }) => valor)), negativas);
      cobertas = [...devidas, ...usado.map((u) => ({ ...u, valor: -u.valor }))];
      credito = negativas
        .map(({ categoria, valor }) => ({
          categoria,
          valor: (usado.find((u) => u.categoria === categoria)?.valor ?? 0) - valor,
        }))
        .filter(({ valor }) => valor !== 0);
    }
    return {
      mes,
      total: somar(dosItens.map(({ valor }) => valor)),
      pago: somar(dasPartes.map(({ valor }) => valor)),
      aberto: Math.max(0, soma),
      abertos: soma > 0 ? sobra : [],
      credito: Math.max(0, -soma),
      cobertas,
    };
  });
}

/**
 * As partes de um pagamento, da fatura mais antiga para a mais nova. A soma delas é sempre o valor
 * pago. Nulo: o valor passa do que está em aberto.
 */
export function partesDoPagamento(
  faturas: readonly Pick<FaturaCalculada, "mes" | "aberto" | "abertos">[],
  valor: Centavos,
): LancadoNaFatura[] | null {
  let resta = valor;
  const partes: LancadoNaFatura[] = [];
  for (const { mes, aberto, abertos } of [...faturas].sort((a, b) => a.mes.localeCompare(b.mes))) {
    if (aberto <= 0 || resta <= 0) continue;
    const quita = Math.min(resta, aberto);
    const creditos = abertos.filter((a) => a.valor < 0);
    const usado = -somar(creditos.map((a) => a.valor));
    const devidas = abertos.filter((a) => a.valor > 0);
    partes.push(...[...creditos, ...ratear(quita + usado, devidas)].map((p) => ({ ...p, mes })));
    resta -= quita;
  }
  return resta ? null : partes;
}

export const SITUACOES_DA_FATURA = ["aberta", "fechada", "parcial", "vencida", "paga"] as const;
export type SituacaoDaFatura = (typeof SITUACOES_DA_FATURA)[number];
export const ROTULOS_DAS_SITUACOES: Readonly<Record<SituacaoDaFatura, string>> = {
  aberta: "Aberta",
  fechada: "Fechada",
  parcial: "Paga em parte",
  vencida: "Vencida",
  paga: "Paga",
};

/** Zerada por crédito, sem dinheiro, conta como paga no vencimento: é só leitura. */
export function situacaoDaFatura(
  { aberto, pago }: { aberto: Centavos; pago: Centavos },
  { fecha, vence }: Pick<DatasDaFatura, "fecha" | "vence">,
  hoje: DiaCivil,
): SituacaoDaFatura {
  if (aberto <= 0 && (pago > 0 || hoje >= vence)) return "paga";
  if (aberto > 0 && hoje > vence) return "vencida";
  if (aberto > 0 && pago > 0) return "parcial";
  return hoje >= fecha ? "fechada" : "aberta";
}

// Orçamento e metas (MC19-02). O gasto é o do MC19-01: a mesma soma, por categoria.

export const TAMANHO_DO_NOME_DA_META = 80;

/** Categoria que não está aqui não tem limite. */
export type Limites = Readonly<Partial<Record<Categoria, Centavos>>>;

/** Só diz 100% quem usou exatamente o limite: passando, arredonda para cima. */
export const porcentagemUsada = (gasto: Centavos, limite: Centavos) =>
  (gasto > limite ? Math.ceil : Math.floor)((gasto * 100) / limite);

/**
 * O mês contra os limites. O total é a soma dos limites; o gasto é o de todas as categorias, com
 * ou sem limite. Sem limite nenhum, não há porcentagem.
 */
export function calcularOrcamento(limites: Limites, gastos: ReturnType<typeof gastosPorCategoria>) {
  const porCategoria = new Map(gastos.map(({ categoria, valor }) => [categoria, valor]));
  // Categoria com limite aparece mesmo sem gasto.
  const comLimite = CATEGORIAS.flatMap((categoria) => {
    const limite = limites[categoria];
    if (!limite) return [];
    const gasto = porCategoria.get(categoria) ?? 0;
    return [{ categoria, gasto, limite, porcentagem: porcentagemUsada(gasto, limite) }];
  }).sort((a, b) => b.limite - a.limite);
  // Os juros da fatura contam no gasto, e não têm limite a definir.
  const limitadas = new Set<CategoriaDeGasto | null>(comLimite.map((linha) => linha.categoria));
  const semLimite = gastos
    .filter(({ categoria }) => !limitadas.has(categoria))
    .map(({ categoria, valor }) => ({ categoria, gasto: valor, limite: null, porcentagem: null }));
  const limite = somar(comLimite.map((linha) => linha.limite));
  const gasto = somar(gastos.map(({ valor }) => valor));
  return {
    limite,
    gasto,
    porcentagem: limite ? porcentagemUsada(gasto, limite) : null,
    linhas: [...comLimite, ...semLimite],
  };
}

/** Quanto já foi separado para a meta. A porcentagem pode passar de 100. */
export function progressoDaMeta(alvo: Centavos, aportes: readonly Centavos[]) {
  const separado = somar(aportes);
  return { separado, porcentagem: Math.floor((separado * 100) / alvo) };
}

export {
  type EfeitoDoExtrato,
  type LinhaDoExtrato,
  lerExtratoCsv,
  type MapaDoExtrato,
  type OcorrenciaImportada,
  type PossivelVinculo,
  planejarReversaoDoExtrato,
  preverExtrato,
  protegerTextoNaPlanilha,
} from "./lib/extrato.ts";
export { type LinhaDoOfx, lerExtratoOfx, MoedaDoOfxInvalida } from "./lib/ofx.ts";
