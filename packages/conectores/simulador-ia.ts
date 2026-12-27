import type { ProvedorDeIa, TrechoDaIa } from "./ia.ts";

type Resposta = "certa" | "malformada" | "recusada";
type Acontecimento =
  | { tipo: Resposta }
  | { tipo: "esperar"; iniciada?: () => void; ate: Promise<void>; depois?: Resposta };

/** Uma sugestão por fala com promessa em primeira pessoa; sem promessa, lista vazia. */
function tarefasSinteticas(trechos: readonly TrechoDaIa[]) {
  const promessa = /(?:^|\s)(?:envio|mando|vou|entrego|preciso|fico de)\s/i;
  const quando =
    /(?:depois de amanhã|amanhã|hoje|sexta-feira|dia \d{1,2})(?: às \d{1,2}(?::\d{2}|h))?/i;
  const tarefas = trechos.flatMap(({ texto }) => {
    try {
      const partes: unknown = JSON.parse(texto);
      if (!Array.isArray(partes)) return [];
      return partes.flatMap((fala: { id?: unknown; texto?: unknown }) =>
        typeof fala?.id === "string" && typeof fala.texto === "string" && promessa.test(fala.texto)
          ? [
              {
                titulo: fala.texto.slice(0, 200),
                fala: fala.id,
                quando: quando.exec(fala.texto)?.[0] ?? null,
              },
            ]
          : [],
      );
    } catch {
      return [];
    }
  });
  return JSON.stringify({ tarefas });
}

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
      chamadas.push(trechos.map((trecho) => ({ ...trecho })));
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
      if (opcoes?.operacao === "pergunta_livre") {
        const referencias = trechos.flatMap((trecho) =>
          trecho.tipo === "conteudo" && trecho.fonte && trecho.registro
            ? [{ fonte: trecho.fonte, id: trecho.registro }]
            : [],
        );
        const marca = trechos.find((trecho) => trecho.tipo === "contagem")?.texto;
        const contagem = marca === undefined ? null : Number(marca);
        texto = JSON.stringify({
          texto:
            contagem === null
              ? "Encontrei registros nas fontes consultadas."
              : `Há ${contagem} tarefas em aberto.`,
          referencias,
          contagem,
        });
      }
      if (opcoes?.operacao === "tarefas_reuniao") texto = tarefasSinteticas(trechos);
      return {
        texto,
        tokensEntrada: 10,
        tokensSaida: 5,
        custoEmMilionesimos: 200,
      };
    },
  };
}
