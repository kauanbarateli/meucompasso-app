/** Catálogo fechado de módulos cuja informação pode virar fonte do assistente. */
export const MODULOS_FONTE = ["tarefas", "biblioteca", "arquivos", "notas", "reunioes"] as const;

export type FonteDoModulo = { modulo: (typeof MODULOS_FONTE)[number] };
export type Fonte = FonteDoModulo | { conexao: string };
export type FonteConferida = { fonte: Fonte; versao: number };

export function validarFontesDoAssistente(fontes: readonly FonteDoModulo[]): void {
  const modulos = new Set<string>();
  for (const { modulo } of fontes) {
    if (!MODULOS_FONTE.includes(modulo) || modulos.has(modulo)) {
      throw new Error("Fonte de inteligência artificial inválida.");
    }
    modulos.add(modulo);
  }
}

export function chaveDaFonte(fonte: Fonte): string {
  return "modulo" in fonte ? `modulo:${fonte.modulo}` : `conexao:${fonte.conexao.toLowerCase()}`;
}

/** Uma escolha vale só para a fonte exata e para a versão na qual foi conferida. */
export function conferirFontes(
  fontes: readonly Fonte[],
  autorizadas: ReadonlyMap<string, number>,
): FonteConferida[] {
  const conferidas = new Map<string, FonteConferida>();
  for (const fonte of fontes) {
    const chave = chaveDaFonte(fonte);
    const versao = autorizadas.get(chave);
    if (versao !== undefined) conferidas.set(chave, { fonte, versao });
  }
  return [...conferidas.values()];
}

export function centavosDoCusto(milionesimos: number): number {
  if (!Number.isSafeInteger(milionesimos) || milionesimos < 0) {
    throw new RangeError("Custo inválido.");
  }
  return Math.ceil(milionesimos / 10_000);
}

export function reservarNoTeto(
  teto: number | null,
  comprometido: number,
  reserva: number,
): "sem_teto" | "teto_atingido" | "reservado" {
  if (teto === null) return "sem_teto";
  const livre = teto - comprometido;
  return livre > 0 && reserva <= livre ? "reservado" : "teto_atingido";
}

/**
 * A janela do pagamento só fica aberta enquanto a proposta espera. Decidida em outro aparelho, ela
 * some, e o aviso das falhas volta para o cartão.
 */
export function naJanelaDoPagamento(
  proposta: { risk: string; state: string } | undefined,
): boolean {
  return proposta?.risk === "financeira" && proposta.state === "pendente";
}
