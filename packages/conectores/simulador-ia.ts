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
    async chamar(trechos, sinal, opcoes) {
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
      let texto = "Resposta sintética";
      if (opcoes?.operacao === "resumo_reuniao") {
        const falas = trechos.flatMap(({ texto }) => {
          try {
            const partes: unknown = JSON.parse(texto);
            return Array.isArray(partes) ? partes : [];
          } catch {
            return [];
          }
        });
        const ids = falas.flatMap((fala: unknown) =>
          fala && typeof fala === "object" && "id" in fala && typeof fala.id === "string"
            ? [fala.id]
            : [],
        );
        texto = JSON.stringify({
          pontos: ids.length ? [{ texto: "Ponto sintético", falas: [ids[0]] }] : [],
        });
      }
      return {
        texto,
        tokensEntrada: 10,
        tokensSaida: 5,
        custoEmMilionesimos: 200,
      };
    },
  };
}
