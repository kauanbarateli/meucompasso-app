/** Registro de finalidades, compartilhado por quem lê e por quem recebe arquivos. */
import type { FinalidadeDeArquivo, ModuloNoServidor } from "../modulo.ts";

export function finalidadesDosModulos(modulos: readonly ModuloNoServidor[]) {
  const finalidades: Record<string, FinalidadeDeArquivo> = Object.create(null);
  for (const modulo of modulos) {
    for (const [nome, finalidade] of Object.entries(modulo.finalidadesDeArquivo ?? {})) {
      if (Object.hasOwn(finalidades, nome)) throw new Error("Finalidade duplicada.");
      finalidades[nome] = finalidade;
    }
  }
  return finalidades;
}

/** O módulo que declarou a finalidade. */
export const donoDaFinalidade = (modulos: readonly ModuloNoServidor[], finalidade: string) =>
  modulos.find((modulo) => Object.hasOwn(modulo.finalidadesDeArquivo ?? {}, finalidade));
