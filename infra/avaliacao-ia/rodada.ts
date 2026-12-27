import { chamar as chamarApi, type Pedido, preparar, type Resposta } from "./adaptadores.ts";
import { modelos } from "./custo.ts";
import { calcularReserva } from "./limites.ts";
import { avaliar } from "./medidor.ts";
import { type Reuniao, reunioes } from "./reunioes.ts";
import { ocultar } from "./segredos.ts";

type Resultado = {
  modelo: string;
  reuniao: string;
  duracaoMs: number;
  entrada: number | null;
  saida: number | null;
  custoMicros: number | null;
  erro: string | null;
  http?: number;
} & Partial<Omit<Awaited<ReturnType<typeof avaliar>>, "erro" | "itens" | "fora">>;

// Raciocínio conta como saída; 25 mil é a folga que a OpenAI recomenda para começar.
export const maxSaida = 25_000;
export const prazoRespostaMs = 300_000;
export const limitePadrao = 100000;

export function estimarPedido(modelo: string, reuniao: Reuniao, limiteBytes = limitePadrao) {
  const config = Object.hasOwn(modelos, modelo) ? modelos[modelo] : undefined;
  if (!config) throw new Error("modelo inválido");
  const pedido = preparar({
    fornecedor: config.fornecedor,
    modelo,
    texto: reuniao.transcricao,
    chave: "x".repeat(512),
    maxSaida,
  });
  const bytes = Buffer.byteLength(JSON.stringify({ metodo: "POST", ...pedido }), "utf8") + 1024;
  return { bytes, reserva: calcularReserva({ modelo, bytes, maxSaida, limiteBytes }) };
}

export function custoInformado(modelo: string, resposta: Resposta) {
  const config = modelos[modelo];
  const uso = resposta.detalhes;
  if (!config || !uso) return null;
  let entrada = config.precoEntrada;
  let saida = config.precoSaida;
  if (modelo === "claude-haiku-5-5" && uso.input_tokens > 100000) {
    entrada *= 5;
    saida *= 5;
  }
  if (config.fornecedor === "openai" && uso.input_tokens > 272000) {
    entrada *= 2;
    saida *= 1.5;
  }
  if (config.fornecedor === "anthropic") {
    const leitura = uso.cache_read_input_tokens;
    const escrita = uso.cache_creation_input_tokens;
    if (
      !Number.isSafeInteger(leitura) ||
      !Number.isSafeInteger(escrita) ||
      leitura !== 0 ||
      escrita !== 0
    )
      return null;
    return Math.ceil(uso.input_tokens * entrada + uso.output_tokens * saida);
  }
  const d = uso.input_tokens_details;
  const leitura = d?.cached_tokens,
    escrita = d?.cache_write_tokens,
    // Sem escrita, a divisão por prazo pode não vir.
    curto = d?.cache_write_tokens_details?.ttl_30m_tokens ?? (escrita === 0 ? 0 : undefined),
    longo = d?.cache_write_tokens_details?.ttl_12h_tokens ?? (escrita === 0 ? 0 : undefined);
  if (
    typeof leitura !== "number" ||
    typeof escrita !== "number" ||
    typeof curto !== "number" ||
    typeof longo !== "number" ||
    [leitura, escrita, curto, longo].some((n) => !Number.isSafeInteger(n) || n < 0) ||
    leitura + escrita > uso.input_tokens ||
    curto + longo !== escrita
  )
    return null;
  const desconto = modelo === "gpt-6.1-terra" ? 0.05 : 0.1;
  return Math.ceil(
    (uso.input_tokens - leitura - escrita) * entrada +
      leitura * entrada * desconto +
      curto * entrada * 1.25 +
      longo * entrada * 2.5 +
      uso.output_tokens * saida,
  );
}

export async function rodar({
  teto,
  chaves,
  chamar = chamarApi,
  casos,
  limiteBytes = limitePadrao,
  guardar,
}: {
  teto: number;
  chaves: Record<string, string | undefined>;
  chamar?: (pedido: Pedido) => Promise<Resposta>;
  casos?: { modelo: string; reuniao: Reuniao }[];
  limiteBytes?: number;
  guardar?: (registro: object) => void;
}) {
  if (!Number.isSafeInteger(teto) || teto <= 0) throw new Error("teto obrigatório");
  const itens =
    casos ??
    Object.keys(modelos).flatMap((modelo) => reunioes.map((reuniao) => ({ modelo, reuniao })));
  const resultados: Resultado[] = [];
  let reservado = 0;
  for (const { modelo, reuniao } of itens) {
    const config = Object.hasOwn(modelos, modelo) ? modelos[modelo] : undefined;
    const chave = config && chaves[config.fornecedor];
    if (!config || !chave || chave.length > 512) throw new Error("configuração inválida");
    const estimativa = estimarPedido(modelo, reuniao, limiteBytes);
    if (estimativa.reserva > teto - reservado) return { resultados, reservado, parou: true };
    reservado += estimativa.reserva;
    const inicio = performance.now();
    const recebido: { valor?: Resposta; http?: number } = {};
    try {
      const metricas = await avaliar(
        reuniao,
        async (signal) => {
          try {
            recebido.valor = await chamar({
              fornecedor: config.fornecedor,
              modelo,
              texto: reuniao.transcricao,
              chave,
              maxSaida,
              signal,
            });
          } catch (erro) {
            const { http } = erro as { http?: number };
            if (http) recebido.http = http;
            throw erro;
          }
          // Antes de medir: resposta cortada ou inválida também foi paga.
          const { texto, cortada, entrada, saida, detalhes } = recebido.valor;
          guardar?.({ modelo, reuniao: reuniao.id, texto, cortada, entrada, saida, detalhes });
          return recebido.valor;
        },
        { prazoMs: prazoRespostaMs },
      );
      const uso = recebido.valor;
      if (!uso) throw new Error("falha do fornecedor");
      const custo = custoInformado(modelo, uso);
      if (custo !== null && custo <= estimativa.reserva) reservado -= estimativa.reserva - custo;
      // O detalhe por item fica para a folha, que lê a resposta guardada.
      const { itens: _itens, fora: _fora, ...nota } = metricas;
      const titulos = ocultar(nota.titulos, Object.values(chaves));
      resultados.push({
        modelo,
        reuniao: reuniao.id,
        duracaoMs: Math.round(performance.now() - inicio),
        entrada: uso.entrada,
        saida: uso.saida,
        custoMicros: custo,
        ...nota,
        titulos,
      });
    } catch (erro) {
      const erros = ["tempo esgotado", "resposta cortada", "resposta inválida"];
      const custo = recebido.valor ? custoInformado(modelo, recebido.valor) : null;
      if (custo !== null && custo <= estimativa.reserva) reservado -= estimativa.reserva - custo;
      resultados.push({
        modelo,
        reuniao: reuniao.id,
        duracaoMs: Math.round(performance.now() - inicio),
        entrada: recebido.valor?.entrada ?? null,
        saida: recebido.valor?.saida ?? null,
        custoMicros: custo,
        erro:
          erro instanceof Error && erros.includes(erro.message)
            ? erro.message
            : "falha do fornecedor",
        ...(recebido.http ? { http: recebido.http } : {}),
      });
      // Chave, modelo ou pedido recusado se repete nas chamadas seguintes.
      if (recebido.http && recebido.http < 500) return { resultados, reservado, parou: true };
    }
  }
  return { resultados, reservado, parou: false };
}
