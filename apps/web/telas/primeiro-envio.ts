import { instante } from "@app/base/tempo";
import type { Operacao } from "@app/cliente/dados";

export type TipoDoPrimeiroEnvio = "leitura" | "conta" | "nota" | "habito";
export type Identificadores = { entidade: string; operacao: string };
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const chaveDoPrimeiroEnvio = (tipo: TipoDoPrimeiroEnvio) => `primeiro-acesso.envio.${tipo}`;

/** Só identificadores do envio: texto e conta nunca vão ao armazenamento. */
export function identificadores(
  tipo: TipoDoPrimeiroEnvio,
  nova: () => Identificadores,
): Identificadores {
  try {
    const guardado = sessionStorage.getItem(chaveDoPrimeiroEnvio(tipo));
    if (guardado) {
      try {
        const lido: unknown = JSON.parse(guardado);
        if (
          typeof lido === "object" &&
          lido !== null &&
          "entidade" in lido &&
          typeof lido.entidade === "string" &&
          "operacao" in lido &&
          typeof lido.operacao === "string" &&
          uuid7.test(lido.entidade) &&
          uuid7.test(lido.operacao)
        )
          return lido as Identificadores;
      } catch {
        // Uma entrada ilegível é tratada como ausente.
      }
    }
  } catch {
    // Sem armazenamento, a página ainda pode enviar; não há retomada após recarregar.
  }
  const criado = nova();
  try {
    sessionStorage.setItem(chaveDoPrimeiroEnvio(tipo), JSON.stringify(criado));
  } catch {}
  return criado;
}

export function esquecerPrimeiroEnvio(tipo: TipoDoPrimeiroEnvio) {
  try {
    sessionStorage.removeItem(chaveDoPrimeiroEnvio(tipo));
  } catch {}
}

/** Como no envio da primeira tarefa: sair ou entrar elimina a retomada da aba anterior. */
export function esquecerPrimeirosEnvios() {
  for (const tipo of ["leitura", "conta", "nota", "habito"] as const) {
    esquecerPrimeiroEnvio(tipo);
  }
}

/** O instante do UUIDv7 é estável sem guardar outra informação no navegador. */
export function instanteDoPrimeiroEnvio(id: string): Operacao["created_at"] {
  return instante(new Date(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toISOString());
}
