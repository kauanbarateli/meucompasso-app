import { instante } from "@app/base/tempo";
import type { Operacao } from "@app/cliente/dados";

export type TipoDoPrimeiroEnvio = "leitura" | "conta" | "nota" | "habito";
type Identificadores = { entidade: string; operacao: string };
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const chaveDoPrimeiroEnvio = (tipo: TipoDoPrimeiroEnvio) => `primeiro-acesso.envio.${tipo}`;

/** Só identificadores do envio: texto e conta nunca vão ao armazenamento. */
export function identificadores(
  tipo: TipoDoPrimeiroEnvio,
  nova: () => Identificadores,
): Identificadores {
  const guardado = sessionStorage.getItem(chaveDoPrimeiroEnvio(tipo));
  if (guardado) {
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
    throw new Error("Não foi possível conferir o envio anterior. Tente novamente mais tarde.");
  }
  const criado = nova();
  sessionStorage.setItem(chaveDoPrimeiroEnvio(tipo), JSON.stringify(criado));
  return criado;
}

/** Como no envio da primeira tarefa: sair ou entrar elimina a retomada da aba anterior. */
export function esquecerPrimeirosEnvios() {
  for (const tipo of ["leitura", "conta", "nota", "habito"] as const) {
    try {
      sessionStorage.removeItem(chaveDoPrimeiroEnvio(tipo));
    } catch {}
  }
}

/** O instante do UUIDv7 é estável sem guardar outra informação no navegador. */
export function instanteDoPrimeiroEnvio(id: string): Operacao["created_at"] {
  return instante(new Date(Number.parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toISOString());
}
