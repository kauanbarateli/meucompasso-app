import { FalhaDeDados } from "@app/cliente/dados";
import {
  type CanalDaPonte,
  type CapaDoLivroNoMac,
  type CapaDoProjetoNoMac,
  driveDoMac,
} from "@app/cliente/mac";
import type { PortaDeRecorteNativo } from "@app/conta/interface";
import { avisoSemServico } from "@app/ui";
import type { CoordenadasDoRecorte } from "@app/ui/recorte-de-imagem";

/** A transferência fica nativa: a página só acompanha seu identificador e sua situação. */
export function criarRecorteDoMac(
  canal: CanalDaPonte,
  purpose: "foto_perfil" | "capa_painel" | "capa_projeto" | "capa_livro",
) {
  const drive = driveDoMac(canal);
  const transferencias = new Map<string, string>();
  // As que pararam numa recusa: tentar de novo pede ao app que retome.
  const paradas = new Set<string>();
  async function descartar(id: string) {
    const transferencia = transferencias.get(id);
    transferencias.delete(id);
    paradas.delete(id);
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
    dono?: CapaDoProjetoNoMac | CapaDoLivroNoMac,
  ) {
    if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
    let transferencia = transferencias.get(id);
    if (!transferencia) {
      transferencia = await drive.recortarImagem(id, recorte, purpose, dono);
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
      const avisarEspera = () =>
        avisar(
          avisoSemServico(
            "Sem conexão com o serviço. A imagem espera a conexão voltar.",
            undefined,
            "A imagem espera o serviço voltar.",
          ),
        );
      let repetir = paradas.delete(id);
      let pausa = 0;
      for (;;) {
        if (repetir) {
          if (pausa) await esperar(sinal, pausa);
          pausa = 5_000;
          try {
            await drive.iniciar({ transfer_id: transferencia });
          } catch (falha) {
            if (
              !(falha instanceof FalhaDeDados) ||
              !["sem_internet", "sem_resposta"].includes(falha.codigo)
            )
              throw falha;
            avisarEspera();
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
            avisarEspera();
            repetir = true;
            pausa = 5_000;
            continue;
          }
          paradas.add(id);
          // A tela do livro reconhece o conflito pela palavra, e não oferece repetir.
          if (purpose === "capa_livro" && estado.error?.code === "conflito")
            throw new Error("conflito");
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
