export function derivarNoTrabalhador(
  senha: Uint8Array<ArrayBuffer>,
  sal: Uint8Array<ArrayBuffer>,
  cancelar?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolver, rejeitar) => {
    cancelar?.throwIfAborted();
    const trabalhador = new Worker(new URL("./argon2.worker.ts", import.meta.url), {
      type: "module",
    });
    const terminar = () => {
      trabalhador.terminate();
      cancelar?.removeEventListener("abort", abortar);
    };
    const falhar = () => {
      terminar();
      rejeitar(new Error("derivacao_indisponivel"));
    };
    const abortar = () => {
      terminar();
      rejeitar(new DOMException("Derivação cancelada.", "AbortError"));
    };
    trabalhador.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer> | null>) => {
      if (!data) {
        falhar();
        return;
      }
      terminar();
      resolver(data);
    };
    trabalhador.onerror = (evento) => {
      evento.preventDefault();
      falhar();
    };
    trabalhador.onmessageerror = falhar;
    cancelar?.addEventListener("abort", abortar, { once: true });
    try {
      trabalhador.postMessage({ senha, sal }, [senha.buffer, sal.buffer]);
    } catch {
      falhar();
    }
  });
}
