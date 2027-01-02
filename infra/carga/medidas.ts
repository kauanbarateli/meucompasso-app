/** Percentil por posto mais próximo; uma amostra vazia não foi medida. */
export function percentil(amostras: readonly number[], p: number): number | null {
  if (!(p > 0 && p <= 1) || amostras.some((n) => !Number.isFinite(n) || n < 0)) {
    throw new RangeError("Amostra ou percentil inválido");
  }
  if (!amostras.length) return null;
  const ordenadas = [...amostras].sort((a, b) => a - b);
  return ordenadas[Math.ceil(p * ordenadas.length) - 1] ?? null;
}

/** Inspeciona também nomes de campos e texto aninhado; não inclui conteúdo no erro. */
export function conferirMarcas(
  resposta: unknown,
  propria: string,
  marcas: readonly string[],
): void {
  if (
    !marcas.includes(propria) ||
    new Set(marcas).size !== marcas.length ||
    marcas.some((m) => !m)
  ) {
    throw new Error("Marcas inválidas");
  }
  const texto = JSON.stringify(resposta);
  if (typeof texto !== "string") throw new Error("Resposta não serializável");
  for (const marca of marcas) {
    if (marca !== propria && texto.includes(marca))
      throw new Error("Marca de outra conta na resposta");
  }
}

export interface DadosDoRelatorio {
  ambiente: unknown;
  versao: string;
  volume: unknown;
  duracoes: readonly number[];
  erros: number;
  conexoes?: unknown;
  cotas?: unknown;
}

export function montarRelatorio({
  ambiente,
  versao,
  volume,
  duracoes,
  erros,
  conexoes,
  cotas,
}: DadosDoRelatorio) {
  return {
    ambiente,
    versao,
    volume,
    primeiro_bloco_ms: {
      p50: percentil(duracoes, 0.5),
      p95: percentil(duracoes, 0.95),
      p99: percentil(duracoes, 0.99),
      amostras: duracoes.length,
    },
    erros,
    conexoes: conexoes ?? null,
    cotas: cotas ?? null,
  };
}

export function relatorioTexto(relatorio: object): string {
  const exibir = (valor: unknown): string =>
    valor == null
      ? "não medido"
      : typeof valor === "object"
        ? (JSON.stringify(valor) ?? "não serializável")
        : String(valor);
  return `${Object.entries(relatorio)
    .map(([chave, valor]) => `${chave}: ${exibir(valor)}`)
    .join("\n")}\n`;
}

export interface LinhaDaLista {
  id: string;
  title?: string;
  name?: string;
}
/** A releitura usa valores únicos sintéticos, além dos identificadores esperados. */
export function conferirGravacaoNaLista(
  lista: readonly LinhaDaLista[],
  id: string,
  valor: string,
): void {
  if (
    !Array.isArray(lista) ||
    lista.filter((item) => item.id === id).length !== 1 ||
    lista.filter((item) => (item.title ?? item.name) === valor).length !== 1
  ) {
    throw new Error("Gravação confirmada ausente ou duplicada");
  }
}

export interface Amostra {
  inicio: number;
  ms: number;
}

/** O que os outros pedidos levaram enquanto algo pesado rodava: conta quem se sobrepôs à janela. */
export function duranteAJanela(amostras: readonly Amostra[], inicio: number, fim: number) {
  const dentro = amostras.filter((a) => a.inicio < fim && a.inicio + a.ms > inicio);
  const tempos = dentro.map((a) => a.ms);
  return {
    pedidos: dentro.length,
    p50_ms: percentil(tempos, 0.5),
    p95_ms: percentil(tempos, 0.95),
    maximo_ms: tempos.length ? Math.max(...tempos) : null,
  };
}

/** Um CSV sintético em que toda linha é um gasto distinto e leva a marca da conta. */
export function extratoSintetico(marca: string, linhas: number, ultimoDia: Date): string {
  const corpo = Array.from({ length: linhas }, (_, n) => {
    const dia = new Date(ultimoDia.getTime() - (n % 28) * 86_400_000).toISOString().slice(0, 10);
    const [ano, mes, numero] = dia.split("-");
    return `${numero}/${mes}/${ano};${marca} linha ${n + 1};-${Math.floor(n / 100) + 1},${String(n % 100).padStart(2, "0")}`;
  });
  return `data;descricao;valor\n${corpo.join("\n")}\n`;
}
