/** Registro de exclusões em memória, para a construção e as provas. Some com o processo. */
import type { ContaExcluida, RegistroDeExclusoes } from "./exclusoes.ts";

export function simularRegistroDeExclusoes() {
  const anotadas: { exclusao: ContaExcluida; quando: string }[] = [];
  let falhas = 0;
  return {
    anotadas,
    /** As próximas chamadas falham, como um armazenamento fora do ar. */
    falhar(vezes = 1) {
      falhas = vezes;
    },
    async registrar(exclusao: ContaExcluida, quando: string) {
      if (falhas > 0) {
        falhas--;
        throw new Error("Registro de exclusões indisponível.");
      }
      anotadas.push({ exclusao: { ...exclusao }, quando });
    },
  } satisfies RegistroDeExclusoes & Record<string, unknown>;
}
