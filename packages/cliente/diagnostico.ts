export type CodigoDaInterface = "falha_interface" | "sem_resposta" | "formato_invalido";

export interface AvisoDeDiagnostico {
  code: CodigoDaInterface;
  screen: string;
}

export type RelatarDiagnostico = (aviso: AvisoDeDiagnostico) => Promise<unknown>;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function idDoPedido(valor: unknown): string | undefined {
  return typeof valor === "string" && valor.length === 36 && ID.test(valor) ? valor : undefined;
}

/** Eventos do navegador podem carregar texto e URLs. Só a ocorrência entra no aviso. */
export function observarErrosDaInterface(
  janela: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  identificarTela: () => string,
  relatar: RelatarDiagnostico,
) {
  const anotar = () => {
    try {
      void Promise.resolve(relatar({ code: "falha_interface", screen: identificarTela() })).catch(
        () => {},
      );
    } catch {
      // Uma falha do diagnóstico não gera outro erro da página.
    }
  };
  janela.addEventListener("error", anotar);
  janela.addEventListener("unhandledrejection", anotar);
  return () => {
    janela.removeEventListener("error", anotar);
    janela.removeEventListener("unhandledrejection", anotar);
  };
}
