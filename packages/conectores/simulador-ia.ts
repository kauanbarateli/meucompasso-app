import type { ProvedorDeIa, TrechoDaIa } from "./ia.ts";

type Resposta = "certa" | "malformada" | "recusada";
type Acontecimento =
  | { tipo: Resposta }
  | { tipo: "esperar"; iniciada?: () => void; ate: Promise<void>; depois?: Resposta };

async function esperar(ate: Promise<void>, sinal: AbortSignal) {
  await new Promise<void>((resolver, rejeitar) => {
    sinal.throwIfAborted();
    const parar = () => rejeitar(sinal.reason);
    sinal.addEventListener("abort", parar, { once: true });
    void ate.then(resolver, rejeitar).finally(() => sinal.removeEventListener("abort", parar));
  });
}

/** Usado só com dados sintéticos. A lista de chamadas permite conferir o que saiu. */
export function criarIaSimulada(): ProvedorDeIa & {
  programar(acontecimento: Acontecimento): void;
  chamadas: readonly (readonly TrechoDaIa[])[];
} {
  const chamadas: TrechoDaIa[][] = [];
  const fila: Acontecimento[] = [];
  return {
    chamadas,
    programar: (acontecimento) => fila.push(acontecimento),
    reservar: () => 10_000,
    async chamar(trechos, sinal) {
      sinal.throwIfAborted();
      chamadas.push(trechos.map(({ texto }) => ({ texto })));
      const passo = fila.shift() ?? { tipo: "certa" };
      if (passo.tipo === "esperar") {
        passo.iniciada?.();
        await esperar(passo.ate, sinal);
      }
      const resposta = passo.tipo === "esperar" ? (passo.depois ?? "certa") : passo.tipo;
      if (resposta === "recusada") throw new Error("Recusa sintética.");
      if (resposta === "malformada") return { texto: [] };
      return {
        texto: "Resposta sintética",
        tokensEntrada: 10,
        tokensSaida: 5,
        custoEmMilionesimos: 200,
      };
    },
  };
}
