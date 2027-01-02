/**
 * A porta nativa com a forma de `fetch`, para os conectores do servidor rodarem no Mac sem mudar.
 * Aqui ficam o teto de chamadas e o que se sabe quando o pedido não volta. A chave não passa por
 * este arquivo: quem a acrescenta ao pedido é o Swift.
 */
import type { PortaDoClickUp, RespostaDaPorta } from "../contrato.ts";

export const CHAMADAS_POR_MINUTO = 90;
const UM_MINUTO = 60_000;
const ESPERA_SEM_PRAZO = 60;
const ESPERA_MINIMA = 5;
const ESPERA_MAXIMA = 300;

export function criarCota(agora: () => number) {
  const usos = new Map<string, number[]>();
  const adiadas = new Map<string, number>();
  return {
    /** Segundos até a conta poder chamar de novo. Zero: pode agora. */
    espera(conta: string): number {
      const momento = agora();
      const recentes = (usos.get(conta) ?? []).filter((uso) => uso > momento - UM_MINUTO);
      usos.set(conta, recentes);
      const doMinuto =
        recentes.length >= CHAMADAS_POR_MINUTO ? (recentes[0] ?? 0) + UM_MINUTO : momento;
      return Math.ceil((Math.max(doMinuto, adiadas.get(conta) ?? 0, momento) - momento) / 1000);
    },
    usar(conta: string) {
      usos.set(conta, [...(usos.get(conta) ?? []), agora()]);
    },
    /** A espera que o ClickUp pediu vale para as chamadas seguintes da mesma conta. */
    adiar(conta: string, segundos: number) {
      adiadas.set(conta, agora() + segundos * 1000);
    },
    agora,
  };
}
export type Cota = ReturnType<typeof criarCota>;

export type FalhaDaPorta = "sem_chave" | "sem_internet" | "sem_resposta";

function esperaPedida(
  { retryAfter, rateLimitReset }: Extract<RespostaDaPorta, { situacao: "resposta" }>,
  agora: number,
) {
  let segundos = ESPERA_SEM_PRAZO;
  if (retryAfter && /^\d{1,6}$/.test(retryAfter)) segundos = Number(retryAfter);
  else if (rateLimitReset && /^\d{1,15}$/.test(rateLimitReset)) {
    // O ClickUp manda o instante em segundos; em milissegundos, o número passa de 1e11.
    const valor = Number(rateLimitReset);
    segundos = Math.ceil(((valor > 1e11 ? valor : valor * 1000) - agora) / 1000);
  }
  return Math.min(ESPERA_MAXIMA, Math.max(ESPERA_MINIMA, segundos));
}

const limite = (segundos: number) =>
  new Response(null, { status: 429, headers: { "retry-after": String(segundos) } });

/**
 * O transporte de uma ação de uma conta. Depois dela, diz o que a resposta não diz: por que não
 * houve resposta, e se uma escrita pode ter chegado ao ClickUp.
 */
export function criarChamada(porta: PortaDoClickUp, cota: Cota, conta: string) {
  const estado = {
    falha: null as FalhaDaPorta | null,
    /** Falso: nada que grava saiu deste Mac, e a ação pode ser repetida. */
    podeTerGravado: false,
    async transportar(pedido: Request): Promise<Response> {
      const espera = cota.espera(conta);
      if (espera > 0) return limite(espera);
      const endereco = new URL(pedido.url);
      const metodo = pedido.method as "GET" | "POST" | "PUT";
      const corpo = metodo === "GET" ? null : await pedido.text();
      cota.usar(conta);
      let resposta: RespostaDaPorta;
      try {
        resposta = await porta.pedir(conta, {
          metodo,
          caminho: `${endereco.pathname}${endereco.search}`,
          corpo,
        });
      } catch {
        // A promessa recusada pela ponte não diz se o pedido saiu.
        resposta = { situacao: "sem_resposta" };
      }
      if (metodo !== "GET" && ["resposta", "sem_resposta"].includes(resposta.situacao))
        estado.podeTerGravado = true;
      if (resposta.situacao !== "resposta") {
        estado.falha = resposta.situacao;
        throw new Error("Sem resposta do ClickUp.");
      }
      if (resposta.status === 429) {
        const segundos = esperaPedida(resposta, cota.agora());
        cota.adiar(conta, segundos);
        return limite(segundos);
      }
      const semCorpo = [204, 205, 304].includes(resposta.status);
      return new Response(semCorpo ? null : resposta.corpo, { status: resposta.status });
    },
  };
  return estado;
}
export type Chamada = ReturnType<typeof criarChamada>;
