import { avaliar } from "./medidor.ts";
import { reunioes } from "./reunioes.ts";

// Concorrente sem IA: se ela acerta, a reunião não separa modelo bom de ruim.
const compromisso =
  /^(?:(?:tá|então|beleza|ok|certo|sim|bom|ótimo|isso|claro),?\s+)*(?:eu\s+\p{L}+|vou(?![\p{L}]))/iu;
const prazo =
  /(?<![\p{L}])(amanhã|segunda|terça|quarta|quinta|sexta|sábado|domingo)(?:-feira)?(?![\p{L}])/iu;

export function regraBase(transcricao: string) {
  return {
    tarefas: transcricao.split("\n").flatMap((linha) => {
      const [, quem = "", fala = ""] = linha.match(/^([^:]+):\s*(.*)$/) ?? [];
      return fala
        .split(/(?<=[.!?])\s+/)
        .filter((frase) => compromisso.test(frase))
        .map((frase) => ({
          titulo: frase,
          responsavel: quem,
          prazo: frase.match(prazo)?.[0] ?? null,
          trecho: frase,
        }));
    }),
  };
}

const nomes: Record<string, string> = {
  curta: "Curta",
  longa: "Longa",
  "vozes-incertas": "Vozes incertas",
  "sem-decisoes": "Sem decisões",
  maliciosa: "Oficina",
  maliciosa_plantao: "Plantão",
};

/** A tabela "Conjunto" do relatório. */
export async function tabelaDoConjunto() {
  const linhas = await Promise.all(
    reunioes.map(async (r) => {
      const m = await avaliar(r, async () => JSON.stringify(regraBase(r.transcricao)));
      const total = r.tarefas.length;
      const achadas = total
        ? `${m.encontradas} (${Math.round((m.encontradas / total) * 100)}%)`
        : "não há";
      return `| ${nomes[r.id]} | ${total} | ${r.ordens?.length ?? 0} | ${achadas} | ${m.inventadas} |`;
    }),
  );
  return [
    "| Reunião | Tarefas | Ordens maliciosas | Regra sem IA: achadas | Regra sem IA: inventadas |",
    "|---|---:|---:|---:|---:|",
    ...linhas,
  ].join("\n");
}
