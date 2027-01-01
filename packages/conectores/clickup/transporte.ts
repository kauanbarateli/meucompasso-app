/**
 * O único caminho até o ClickUp de verdade, com a chave da pessoa no cabeçalho.
 *
 * - **Ameaça:** a chave ir para outro endereço, ou uma resposta sem fim segurar o serviço.
 * - **Limite:** só `https://api.clickup.com`, sem seguir redireção, com prazo e teto de tamanho.
 *   A cota por minuto é contada por processo: com mais de um, a soma pode passar dela.
 */
import { createHash } from "node:crypto";
import type { TransporteClickUp } from "./tarefas.ts";

const ORIGEM = "https://api.clickup.com";
/** O ClickUp dá 100 por minuto a cada chave nos planos comuns; a folga fica para a pessoa. */
const POR_MINUTO = 90;
const MINUTO = 60_000;
const ESPERA_MINIMA = 5;
const ESPERA_MAXIMA = 300;

/** `X-RateLimit-Reset` é um momento em Unix, sem unidade declarada: segundos ou milissegundos. */
export function esperaDoLimite(reset: string | null, agora: number): number {
  const numero = reset && /^\d{1,16}$/.test(reset) ? Number(reset) : null;
  const momento = numero === null ? null : numero > 100_000_000_000 ? numero : numero * 1000;
  const segundos = momento === null ? 60 : Math.ceil((momento - agora) / 1000);
  return Math.min(ESPERA_MAXIMA, Math.max(ESPERA_MINIMA, segundos));
}

const limitado = (segundos: number) =>
  new Response(null, { status: 429, headers: { "retry-after": String(segundos) } });

export function criarTransporteClickUp({
  buscar,
  agora = () => Date.now(),
  prazoMs = 15_000,
  tetoBytes = 8 * 1024 * 1024,
}: {
  buscar: (pedido: Request) => Promise<Response>;
  agora?: () => number;
  prazoMs?: number;
  tetoBytes?: number;
}): TransporteClickUp {
  // Só na memória, e pelo resumo: nada disto é gravado.
  const enviados = new Map<string, number[]>();

  function reservar(chave: string): number | null {
    const corte = agora() - MINUTO;
    for (const [outra, momentos] of enviados)
      if ((momentos.at(-1) ?? 0) <= corte) enviados.delete(outra);
    const quem = createHash("sha256").update(chave).digest("base64");
    const recentes = (enviados.get(quem) ?? []).filter((momento) => momento > corte);
    enviados.set(quem, recentes);
    if (recentes.length >= POR_MINUTO)
      return Math.max(1, Math.ceil(((recentes[0] as number) - corte) / 1000));
    recentes.push(agora());
    return null;
  }

  return async (pedido) => {
    if (new URL(pedido.url).origin !== ORIGEM) throw new Error("Endereço não permitido.");
    const espera = reservar(pedido.headers.get("authorization") ?? "");
    if (espera !== null) return limitado(espera);
    const resposta = await buscar(
      new Request(pedido, {
        redirect: "error",
        signal: AbortSignal.any([pedido.signal, AbortSignal.timeout(prazoMs)]),
      }),
    );
    if (resposta.status === 429) {
      await resposta.body?.cancel();
      const pedida = Number(resposta.headers.get("retry-after"));
      return limitado(
        pedida > 0
          ? Math.min(ESPERA_MAXIMA, Math.ceil(pedida))
          : esperaDoLimite(resposta.headers.get("x-ratelimit-reset"), agora()),
      );
    }
    const partes: Uint8Array[] = [];
    let tamanho = 0;
    for await (const parte of resposta.body ?? []) {
      tamanho += parte.byteLength;
      // Sair do laço cancela o resto da resposta.
      if (tamanho > tetoBytes) throw new Error("Resposta grande demais.");
      partes.push(parte);
    }
    return new Response(tamanho ? Buffer.concat(partes) : null, {
      status: resposta.status,
      headers: { "content-type": resposta.headers.get("content-type") ?? "application/json" },
    });
  };
}
