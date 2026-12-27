import type pg from "pg";
import {
  avaliarCopia,
  LIMITES_DA_COPIA,
  type SituacaoDaCopia,
} from "../../packages/base/politica-da-copia.ts";

interface FontesDoVigia {
  agora(): Date;
  medir(agora: Date): Promise<{ idadeMs: number | null; contagem: number }>;
  /** Uma rodada só confirma a origem depois de o acervo independente confirmar. */
  copiar(): Promise<void>;
  /** O destino da operação registra uma transição por episódio, sem conteúdo. */
  informar(situacao: SituacaoDaCopia, contagem: number, agora: Date): Promise<void>;
  /** Só o código é aceito no diagnóstico. */
  falha(codigo: "COPIA_INDISPONIVEL" | "DIAGNOSTICO_INDISPONIVEL"): void;
  protecaoLigada(): boolean;
}

/** Desperta após o commit e também em reserva; a posse no banco impede cópias simultâneas. */
export function criarVigiaDaCopia(fontes: FontesDoVigia) {
  let emCurso: Promise<void> | undefined;
  let outra = false;
  let encerrado = false;
  let intervalo: ReturnType<typeof setInterval> | undefined;

  async function informar() {
    const agora = fontes.agora();
    const medicao = await fontes.medir(agora);
    const situacao = avaliarCopia(medicao.idadeMs, fontes.protecaoLigada()).situacao;
    try {
      await fontes.informar(situacao, medicao.contagem, agora);
    } catch {
      fontes.falha("DIAGNOSTICO_INDISPONIVEL");
    }
    return medicao;
  }

  async function executar() {
    do {
      outra = false;
      try {
        const antes = await informar();
        if (antes.idadeMs !== null) {
          try {
            await fontes.copiar();
          } catch {
            fontes.falha("COPIA_INDISPONIVEL");
          }
          await informar();
        }
      } catch {
        fontes.falha("COPIA_INDISPONIVEL");
      }
    } while (outra && !encerrado);
  }

  function despertar(): Promise<void> {
    if (encerrado) return Promise.resolve();
    if (emCurso) {
      outra = true;
      return emCurso;
    }
    emCurso = executar().finally(() => {
      emCurso = undefined;
    });
    return emCurso;
  }

  return {
    despertar,
    iniciarReserva() {
      if (intervalo || encerrado) return;
      void despertar();
      intervalo = setInterval(() => {
        void despertar();
      }, LIMITES_DA_COPIA.intervaloDaReservaMs);
    },
    encerrar() {
      encerrado = true;
      if (intervalo) clearInterval(intervalo);
      intervalo = undefined;
      return emCurso ?? Promise.resolve();
    },
  };
}

/** A conexão é própria do executor; a notificação nunca contém dados da pessoa. */
export async function ouvirMudancasDaCopia(
  conexao: pg.Client,
  vigia: ReturnType<typeof criarVigiaDaCopia>,
) {
  const receber = (mensagem: pg.Notification) => {
    if (mensagem.channel === "recovery_pending") void vigia.despertar();
  };
  conexao.on("notification", receber);
  try {
    await conexao.query("LISTEN recovery_pending");
  } catch (erro) {
    conexao.off("notification", receber);
    throw erro;
  }
  vigia.iniciarReserva();
  return async () => {
    conexao.off("notification", receber);
    await conexao.query("UNLISTEN recovery_pending");
    await vigia.encerrar();
  };
}
