import { readFileSync } from "node:fs";

/** Média publicada: 1 milhão de tokens são cerca de 555 mil palavras ou 2,5 milhões de caracteres.
 * Fica com a maior das duas contas. */
export function estimarTokens(texto: string) {
  const palavras = texto.split(/\s+/).filter(Boolean).length;
  return Math.ceil(Math.max((palavras * 1000) / 555, [...texto].length / 2.5));
}

const longa = readFileSync(new URL("./reunioes/longa.txt", import.meta.url), "utf8");
export const premissas = {
  entrada: estimarTokens(longa),
  saida: 1000,
  pessoas: 100,
  reunioesPorPessoa: 8,
};
export const modelos: Record<
  string,
  { fornecedor: string; precoEntrada: number; precoSaida: number }
> = {
  "claude-haiku-5-5": { fornecedor: "anthropic", precoEntrada: 0.1, precoSaida: 0.5 },
  "claude-sonnet-5-6": { fornecedor: "anthropic", precoEntrada: 2, precoSaida: 10 },
  "gpt-6-luna": { fornecedor: "openai", precoEntrada: 0.1, precoSaida: 0.5 },
  "gpt-6.1-terra": { fornecedor: "openai", precoEntrada: 1, precoSaida: 5 },
};
export function projetar({
  entrada,
  saida,
  precoEntrada,
  precoSaida,
  pessoas,
  reunioesPorPessoa,
}: {
  entrada: number;
  saida: number;
  precoEntrada: number;
  precoSaida: number;
  pessoas: number;
  reunioesPorPessoa: number;
}) {
  const porReuniao = (entrada * precoEntrada + saida * precoSaida) / 1_000_000;
  return {
    porReuniao,
    total:
      ((entrada * precoEntrada + saida * precoSaida) * pessoas * reunioesPorPessoa) / 1_000_000,
  };
}

/** Sem raciocínio: só a resposta. Saída cheia: o raciocínio é cobrado como saída até o limite. */
export function projetarModelo(
  modelo: string,
  { entrada = premissas.entrada, saidaMaxima }: { entrada?: number; saidaMaxima: number },
) {
  const config = modelos[modelo];
  if (!config) throw new Error("modelo inválido");
  const base = { ...premissas, ...config, entrada };
  return {
    semRaciocinio: projetar(base),
    comSaidaCheia: projetar({ ...base, saida: saidaMaxima }),
  };
}
