import { FalhaDeDados } from "@app/cliente/dados";
import { type CanalDaPonte, type CapaDoProjetoNoMac, driveDoMac } from "@app/cliente/mac";
import type { PortaDeRecorteNativo } from "@app/conta/interface";
import { avisoSemServico } from "@app/ui";
import type { CoordenadasDoRecorte } from "@app/ui/recorte-de-imagem";

/** A transferência fica nativa: a página só acompanha seu identificador e sua situação. */
export function criarRecorteDoMac(
  canal: CanalDaPonte,
  purpose: "foto_perfil" | "capa_painel" | "capa_projeto",
) {
  const drive = driveDoMac(canal);
  const transferencias = new Map<string, string>();
  async function descartar(id: string) {
    const transferencia = transferencias.get(id);
    transferencias.delete(id);
    if (transferencia) await drive.cancelar(transferencia);
    else await drive.descartarImagem(id);
  }
  async function esperar(sinal: AbortSignal, ms: number) {
    if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
    await new Promise<void>((resolve, reject) => {
      const prazo = setTimeout(() => {
        sinal.removeEventListener("abort", cancelar);
        resolve();
      }, ms);
      function cancelar() {
        clearTimeout(prazo);
        reject(new DOMException("Cancelado", "AbortError"));
      }
      sinal.addEventListener("abort", cancelar, { once: true });
    });
  }
  async function enviar(
    id: string,
    recorte: CoordenadasDoRecorte,
    sinal: AbortSignal,
    avisar: (texto: string) => void,
    projeto?: CapaDoProjetoNoMac,
  ) {
    if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
    let transferencia = transferencias.get(id);
    if (!transferencia) {
      transferencia = await drive.recortarImagem(id, recorte, purpose, projeto);
      transferencias.set(id, transferencia);
    }
    let desistencia: Promise<void> | undefined;
    const cancelar = () => {
      desistencia = descartar(id).catch(() => {});
    };
    sinal.addEventListener("abort", cancelar, { once: true });
    try {
      if (sinal.aborted) {
        cancelar();
        throw new DOMException("Cancelado", "AbortError");
      }
      let repetir = false;
      for (;;) {
        if (repetir) {
          await esperar(sinal, 5_000);
          try {
            await drive.iniciar({ transfer_id: transferencia });
          } catch (falha) {
            if (
              !(falha instanceof FalhaDeDados) ||
              !["sem_internet", "sem_resposta"].includes(falha.codigo)
            )
              throw falha;
            continue;
          }
          repetir = false;
        }
        const estado = await drive.estado(transferencia);
        if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
        if (estado.stage === "concluida" && estado.object_id) {
          transferencias.delete(id);
          return { id: estado.object_id, transferencia };
        }
        if (estado.stage === "cancelada") throw new Error("O envio foi cancelado.");
        if (estado.stage === "falhou") {
          if (estado.error && ["sem_internet", "sem_resposta"].includes(estado.error.code)) {
            avisar(
              avisoSemServico(
                "Sem conexão com o serviço. A imagem espera a conexão voltar.",
                undefined,
                "A imagem espera o serviço voltar.",
              ),
            );
            repetir = true;
            continue;
          }
          throw new Error(estado.error?.message ?? "Não foi possível enviar a imagem.");
        }
        await esperar(sinal, 600);
      }
    } finally {
      sinal.removeEventListener("abort", cancelar);
      // Quem cancelou só segue depois de o app desfazer o que já tinha feito.
      await desistencia;
    }
  }
  return { escolher: () => drive.escolherImagem(), descartar, enviar } satisfies Omit<
    PortaDeRecorteNativo,
    "semInternet"
  >;
}
