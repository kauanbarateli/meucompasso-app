import type { PortaDeNavegacao } from "@app/cliente/interface";

/** A casca sabe quando a pintura pode anteceder uma mudança em trânsito. */
export const observarRetomada: NonNullable<PortaDeNavegacao["observarRetomada"]> = (reler) => {
  let tipo: string | undefined;
  try {
    tipo = (
      performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined
    )?.type;
  } catch {
    // Sem informação confiável, prefere-se atualizar.
  }
  if (!tipo || tipo === "reload" || tipo === "back_forward") reler();
  const aoMostrar = (evento: PageTransitionEvent) => {
    if (evento.persisted) reler();
  };
  window.addEventListener("pageshow", aoMostrar);
  return () => window.removeEventListener("pageshow", aoMostrar);
};
