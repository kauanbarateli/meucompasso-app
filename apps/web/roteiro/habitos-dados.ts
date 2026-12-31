/** Os dados sintéticos dos cenários de hábitos, só para a porta em memória. */
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { HabitoEmMemoria } from "./memoria/habitos.ts";

/** Quatro hábitos com duas semanas de passado, como o quadro. Só na porta em memória. */
export async function semear(page: Page) {
  const habito = (
    nome: string,
    icone: string,
    vezes: number,
    marcas: string[],
    inicio = "2026-03-02",
  ) => ({
    id: randomUUID(),
    version: 1,
    nome,
    icone,
    inicio,
    metas: [{ desde: inicio, vezes }],
    paradas: [],
    marcas,
  });
  const dias = (...numeros: number[]) =>
    numeros.map((n) => `2026-03-${String(n).padStart(2, "0")}`);
  const habitos = [
    habito("Caminhar", "steps", 3, dias(2, 3, 4, 9, 10, 11, 16, 17)),
    habito("Ler por 20 min", "book", 5, dias(2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 16)),
    habito("Estudar", "graduation", 3, dias(3, 10, 11, 12, 17)),
    // Marca no dia 10, para a escala do mês chegar ao último passo.
    habito("Meditar", "sprout", 3, dias(10), "2026-03-09"),
  ] as unknown as HabitoEmMemoria[];
  await page.evaluate((lista) => window.memoria.comHabitos(lista), habitos);
  await page.reload();
}
