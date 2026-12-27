import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { Diagnostico } from "./diagnostico.ts";

export const GUARDA_DIAS = 30;
export const GUARDA_MS = GUARDA_DIAS * 86_400_000;
export const JANELA_DE_ERROS_MS = 5 * 60_000;
export const IDADE_DA_FILA_MS = 60 * 60_000;

export interface AlertaDeOperacao {
  codigo:
    | "erros_do_servidor"
    | "fila_atrasada"
    | "servico_sem_resposta"
    | "previsao_vencida"
    | "copia_atrasada"
    | "copia_incidente"
    | "cota_proxima"
    | "banco_indisponivel"
    | "sessao_indisponivel";
  contagem: number;
  horario: Instante;
  recurso?: string;
  limiar?: number;
  roteiro?: string;
}

export type EnviarAlerta = (alerta: AlertaDeOperacao) => void | Promise<void>;

export interface EntradaDaEntrega {
  titular?: Id;
  registro: Diagnostico;
  observadoEm: Instante;
}

/** O alerta nunca deve prender a gravação; cada tentativa tem prazo e espera crescente. */
export async function enviarComRepeticao(
  enviar: EnviarAlerta,
  alerta: AlertaDeOperacao,
  falhou: () => void,
) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    if (tentativa > 0)
      await new Promise<void>((resolve) => setTimeout(resolve, 250 * 2 ** (tentativa - 1)));
    let prazo: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve().then(() => enviar(alerta)),
        new Promise<never>((_, rejeitar) => {
          prazo = setTimeout(() => rejeitar(new Error("Prazo do alerta esgotado.")), 1_000);
        }),
      ]);
      return;
    } catch {
      falhou();
    } finally {
      clearTimeout(prazo);
    }
  }
}
