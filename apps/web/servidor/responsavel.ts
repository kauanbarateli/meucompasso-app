/**
 * Quem responde pelos dados e por onde falar. É configuração do ambiente: nenhum nome nem
 * endereço fica no repositório, e sem eles o serviço publicado não abre o cadastro.
 */
export interface Responsavel {
  nome: string;
  contato: string;
}

/** Nulo enquanto faltar um dos dois: meio contato não serve. */
export function responsavelPelosDados(
  { RESPONSAVEL_PELOS_DADOS, CONTATO_PARA_DADOS }: Record<string, string | undefined> = process.env,
): Responsavel | null {
  const nome = RESPONSAVEL_PELOS_DADOS?.trim();
  const contato = CONTATO_PARA_DADOS?.trim();
  return nome && contato ? { nome, contato } : null;
}
