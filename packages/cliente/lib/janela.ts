/**
 * Qual janela está aberta, numa tela que abre uma de cada vez. Cada abertura tem número próprio,
 * e é por ele que se fecha: o aviso de uma janela que já saiu não leva a que foi pedida depois.
 */
export interface JanelaDaVez<Aberta> {
  aberta: Aberta | null;
  vez: number;
}

export const nenhumaJanela = { aberta: null, vez: 0 } as const;

export const abrirJanela = <Aberta>(
  antes: JanelaDaVez<Aberta>,
  nova: Aberta,
): JanelaDaVez<Aberta> => ({ aberta: nova, vez: antes.vez + 1 });

export const fecharJanela = <Aberta>(
  antes: JanelaDaVez<Aberta>,
  vez: number,
): JanelaDaVez<Aberta> => (antes.vez === vez ? { aberta: null, vez } : antes);

/** A chave, no estado do histórico, que diz de que janela é a entrada. */
export const MARCA_DA_JANELA = "__appJanela";

/**
 * A janela desmontada por fora não volta no histórico, e a entrada dela sobra. A sobra passa para
 * a janela de baixo, a de `anterior`: sem marca nenhuma, o próximo voltar que caísse nela fecharia
 * a de baixo junto. Sem janela por baixo, fica sem marca.
 */
export function entradaQueSobra(estado: object, anterior: unknown): Record<string, unknown> {
  const sobra: Record<string, unknown> = { ...estado };
  const deBaixo = (anterior as Record<string, unknown> | null | undefined)?.[MARCA_DA_JANELA];
  if (deBaixo === undefined) delete sobra[MARCA_DA_JANELA];
  else sobra[MARCA_DA_JANELA] = deBaixo;
  return sobra;
}

/**
 * O que a janela de `marca` faz quando o histórico volta e cai numa entrada marcada com `destino`.
 * Na própria marca, fica. Se foi ela que pediu a volta, o que havia por cima era uma sobra, e
 * volta mais uma vez.
 */
export function aoCair(destino: unknown, marca: string, pediuAVolta: boolean) {
  if (destino !== marca) return "segue";
  return pediuAVolta ? "volta-de-novo" : "fica";
}
