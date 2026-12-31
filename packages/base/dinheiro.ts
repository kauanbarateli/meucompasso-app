// Origem: Segundo Cérebro, revisão 61a4f73d, src/core/dinheiro/index.ts.
// A divisão em parcelas é nova. Registro em docs/origem.md.

/** Valores trafegam como inteiros seguros em centavos. */
export type Centavos = number;

function exigirCentavos(valor: number): void {
  if (!Number.isSafeInteger(valor)) {
    throw new RangeError("Valor monetário deve ser um inteiro seguro em centavos.");
  }
}

function partes(centavos: Centavos) {
  exigirCentavos(centavos);
  const negativo = centavos < 0;
  const modulo = BigInt(negativo ? -centavos : centavos);
  return { negativo, inteiro: modulo / 100n, fracao: String(modulo % 100n).padStart(2, "0") };
}

export function somar(valores: readonly Centavos[]): Centavos {
  return valores.reduce((total, valor) => {
    const soma = total + valor;
    exigirCentavos(valor);
    exigirCentavos(soma);
    return soma;
  }, 0);
}

/**
 * Regra única do resto: as parcelas são iguais e os centavos que sobram entram
 * todos na primeira.
 */
export function dividirEmParcelas(total: Centavos, parcelas: number): Centavos[] {
  exigirCentavos(total);
  if (!Number.isSafeInteger(parcelas) || parcelas < 1) {
    throw new RangeError("O número de parcelas deve ser um inteiro positivo.");
  }
  const resto = total % parcelas;
  const base = (total - resto) / parcelas;
  return Array.from({ length: parcelas }, (_, posicao) => (posicao === 0 ? base + resto : base));
}

export function formatarReais(centavos: Centavos, opcoes: { oculto?: boolean } = {}): string {
  if (opcoes.oculto) return "R$ ••••";
  const { negativo, inteiro, fracao } = partes(centavos);
  const comSinal = negativo ? (inteiro === 0n ? -0 : -inteiro) : inteiro;
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
    .formatToParts(comSinal)
    .map((parte) => (parte.type === "fraction" ? fracao : parte.value))
    .join("");
}

/** Para preencher um campo: sem símbolo e sem separador de milhar. */
export function formatarCentavos(centavos: Centavos): string {
  const { negativo, inteiro, fracao } = partes(centavos);
  return `${negativo ? "-" : ""}${inteiro},${fracao}`;
}

/**
 * Aceita pt-BR e decimal. O último separador marca os centavos. Casas a mais
 * arredondam para o centavo mais próximo, com empate em direção a +infinito,
 * como `Math.round`. A conta usa inteiros: "1,005" não perde centavo.
 */
export function lerReais(texto: string): Centavos | null {
  const limpo = texto.replace(/[^\d,.-]/g, "").trim();
  if (!limpo) return null;

  let normalizado = limpo;
  const virgula = limpo.lastIndexOf(",");
  const ponto = limpo.lastIndexOf(".");
  if (virgula > ponto) normalizado = limpo.replace(/\./g, "").replace(",", ".");
  else if (ponto > virgula) normalizado = limpo.replace(/,/g, "");

  const partesDoTexto = /^(-?)(\d*)(?:\.(\d*))?$/.exec(normalizado);
  if (!partesDoTexto || !/\d/.test(normalizado)) return null;
  const negativo = partesDoTexto[1] === "-";
  const inteiro = (partesDoTexto[2] || "0").replace(/^0+(?=\d)/, "");
  const fracao = partesDoTexto[3] ?? "";
  if (inteiro.length > 14) return null;

  let centavos = BigInt(inteiro) * 100n + BigInt(fracao.slice(0, 2).padEnd(2, "0"));
  const seguinte = fracao[2] ?? "0";
  const sobeModulo = negativo
    ? seguinte > "5" || (seguinte === "5" && /[1-9]/.test(fracao.slice(3)))
    : seguinte >= "5";
  if (sobeModulo) centavos += 1n;
  if (centavos > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  if (centavos === 0n) return 0;
  return Number(negativo ? -centavos : centavos);
}
