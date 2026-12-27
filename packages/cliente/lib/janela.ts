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
