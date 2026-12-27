/**
 * Onde a exclusão de conta é anotada fora do banco. O armazenamento de verdade entra com a
 * recuperação (OP-06); sem registro configurado, nenhuma conta é excluída, porque uma
 * restauração a traria de volta (ADR 0070).
 */
import type { RegistroDeExclusoes } from "@app/conectores/exclusoes";
import { registroDeExclusoesEmArquivo } from "@app/conectores/exclusoes-em-arquivo";
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";

const LOCAIS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function registroDeExclusoesDoAmbiente(
  ambiente: Readonly<Record<string, string | undefined>>,
  origem: string,
): RegistroDeExclusoes | undefined {
  const arquivo = ambiente.EXCLUSOES_ARQUIVO;
  if (arquivo) {
    // Ameaça: um serviço publicado anotar num arquivo que some com o disco dele.
    if (!LOCAIS.has(new URL(origem).hostname))
      throw new Error("EXCLUSOES_ARQUIVO só vale em endereço local.");
    return registroDeExclusoesEmArquivo(arquivo);
  }
  return ambiente.NODE_ENV === "test" ? simularRegistroDeExclusoes() : undefined;
}
