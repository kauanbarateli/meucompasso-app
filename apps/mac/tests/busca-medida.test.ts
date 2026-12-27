/**
 * O tempo da busca na cópia do Mac com 10 mil registros (MC23-01): até 300 ms no percentil 95.
 * Só roda por `pnpm medir:busca`. Parte da cópia já lida: não mede a abertura do armazém cifrado
 * nem a pintura da tela.
 */
import { documentoDoTexto } from "@app/notas/dominio";
import type { Visao } from "@app/sync/motor";
import { describe, expect, it } from "vitest";
import { criarProcuraNaCopia } from "../pacote/busca-local.ts";

const PALAVRAS = ["relatório", "campanha", "tipografia", "orçamento", "reunião", "contrato"];
const PERGUNTAS: [string, string | null][] = [
  ["campanha", null],
  ["orcam contrato", null],
  ["a", null],
  ["inexistente", null],
  ["a", "tarefa"],
  ["campanha", "nota"],
];
const AMOSTRAS = 60;
const palavra = (i: number) => PALAVRAS[i % PALAVRAS.length] as string;

const registros = Array.from({ length: 10_000 }, (_, i) => ({
  entity_id: `01990000-0000-7000-8000-${String(i).padStart(12, "0")}`,
  version: 1,
  situacao: "em_dia" as const,
  epoca: null,
  apos: null,
  ...(i % 10 === 0
    ? {
        type: "nota",
        fields: {
          title: `Nota ${i} ${palavra(i)}`,
          // Uma em cada cem é grande, perto de cem mil caracteres.
          content: documentoDoTexto(`${palavra(i)} anotada. `.repeat(i % 1000 === 0 ? 5_000 : 40)),
          first_line: "",
          changed_at: "2026-12-20T12:00:00.000Z",
        },
      }
    : {
        type: "tarefa",
        fields: {
          title: `Item ${i} ${palavra(i)}`,
          description: `Sobre ${palavra(i + 1)} e ${palavra(i + 2)}`,
          status: "open",
          changed_at: "2026-12-20T12:00:00.000Z",
        },
      }),
}));
const visao: Visao = { registros, pendencias: [] };

describe.skipIf(!process.env.MEDIR_BUSCA)("na cópia do Mac, com 10 mil registros", () => {
  it("responde em até 300 ms no percentil 95", { timeout: 180_000 }, async () => {
    const procurar = criarProcuraNaCopia(
      { visao: async () => visao, temLeituraConferida: async () => true },
      () => true,
      async () => [],
    );
    const tempos: number[] = [];
    for (let i = 0; i < AMOSTRAS; i++) {
      const [termo, grupo] = PERGUNTAS[i % PERGUNTAS.length] as [string, string | null];
      const antes = performance.now();
      const resposta = await procurar(termo, grupo, new Set());
      tempos.push(performance.now() - antes);
      if (termo === "campanha") expect(resposta.grupos.length).toBeGreaterThan(0);
    }
    const p95 = tempos.sort((x, y) => x - y)[Math.ceil(AMOSTRAS * 0.95) - 1] as number;
    console.log(`busca na cópia do Mac: p95 ${p95.toFixed(0)} ms`);
    expect(p95).toBeLessThanOrEqual(300);
  });
});
