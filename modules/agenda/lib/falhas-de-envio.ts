import { FalhaDeDados } from "@app/cliente/dados";

// O serviço devolve essas recusas antes de gravar. Uma falha sem essa garantia conserva o pedido.
const RECUSAS_DEFINITIVAS = new Set([
  "invalido",
  "sem_sessao",
  "sem_permissao",
  "aceite_pendente",
  "nao_encontrado",
  "operacao_anterior_desconhecida",
  "app_desatualizado",
]);

export function envioIncerto(erro: unknown) {
  return !(erro instanceof FalhaDeDados && RECUSAS_DEFINITIVAS.has(erro.codigo));
}

/** A operação externa voltou a depender de uma decisão da pessoa. */
export function motivoDaProposta(motivo: string | null, conferindo: boolean) {
  if (conferindo) return "conferindo" as const;
  if (motivo === "version_changed") return "versao_mudou" as const;
  if (motivo === "not_applied") return "nao_feita" as const;
  if (motivo === "rate_limited") return "esperar" as const;
  return undefined;
}

/** Só traduzimos códigos conhecidos; os demais não inventam uma causa. */
export function motivoDaRecusa(motivo: string | null) {
  if (motivo === "no_permission") return "A conexão não permite mais alterar este evento.";
  if (motivo === "rejected") return "O Google não aceitou os dados do evento.";
  if (motivo === "not_found") return "O evento não está mais disponível no Google.";
  return "Não foi possível identificar o motivo.";
}

/** A mudança de início não deve ocultar o fim atual quando a origem mudou. */
export function comFimAtual<
  T extends { field: string; before: string | null; after: string | null },
>(
  mudancas: readonly T[],
  motivo: string | null,
  fim: string | null | undefined,
): readonly { field: string; before: string | null; after: string | null }[] {
  if (
    motivo !== "version_changed" ||
    !fim ||
    !mudancas.some(({ field }) => field === "start") ||
    mudancas.some(({ field }) => field === "end")
  )
    return mudancas;
  return [...mudancas, { field: "end", before: fim, after: fim }];
}
