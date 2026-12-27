export type CodigoDaInterface = "falha_interface";

export interface AvisoDeDiagnostico {
  code: CodigoDaInterface;
  screen: string;
}

export type RelatarDiagnostico = (aviso: AvisoDeDiagnostico) => Promise<unknown>;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function idDoPedido(valor: unknown): string | undefined {
  return typeof valor === "string" && valor.length === 36 && ID.test(valor) ? valor : undefined;
}

const observadoresDeRenderizacao = new Set<() => void>();

/** Fronteiras React avisam sem transmitir erro, mensagem ou pilha. */
export function relatarFalhaDeRenderizacao() {
  for (const observar of observadoresDeRenderizacao) observar();
}

/** Eventos do navegador podem carregar texto e URLs. Só a ocorrência entra no aviso. */
export function observarErrosDaInterface(
  janela: Pick<EventTarget, "addEventListener" | "removeEventListener">,
  identificarTela: () => string,
  relatar: RelatarDiagnostico,
) {
  const ultimosEnvios = new Map<string, number>();
  const anotar = () => {
    try {
      const tela = identificarTela();
      const agora = Date.now();
      const ultimo = ultimosEnvios.get(tela);
      if (ultimo !== undefined && agora - ultimo < 60_000 && agora >= ultimo) return;
      ultimosEnvios.set(tela, agora);
      void Promise.resolve(relatar({ code: "falha_interface", screen: tela })).catch(() => {});
    } catch {
      // Uma falha do diagnóstico não gera outro erro da página.
    }
  };
  observadoresDeRenderizacao.add(anotar);
  janela.addEventListener("error", anotar);
  janela.addEventListener("unhandledrejection", anotar);
  return () => {
    observadoresDeRenderizacao.delete(anotar);
    janela.removeEventListener("error", anotar);
    janela.removeEventListener("unhandledrejection", anotar);
    ultimosEnvios.clear();
  };
}
