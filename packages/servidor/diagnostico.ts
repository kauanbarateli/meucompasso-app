import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Diagnostico } from "./lib/diagnostico.ts";
import {
  type EntradaDaEntrega,
  type EnviarAlerta,
  enviarComRepeticao,
} from "./lib/regras-diagnostico.ts";

export { catalogoDeDiagnostico, type Diagnostico, filtrarDiagnostico } from "./lib/diagnostico.ts";
export { criarGuardaDiagnostica } from "./lib/guarda-diagnostica.ts";
export { criarRecebimentoDeDiagnostico } from "./lib/recebimento-diagnostico.ts";

export {
  type AlertaDeOperacao,
  type EnviarAlerta,
  enviarComRepeticao,
} from "./lib/regras-diagnostico.ts";

interface FontesDaEntrega {
  relogio: Relogio;
  depois(tarefa: () => Promise<void>): void;
  salvar(registros: readonly EntradaDaEntrega[]): Promise<void>;
  capacidade?: number;
}

/** Um envio em voo e uma fila limitada. A falha do destino fica em contadores locais. */
export function criarEntregaDiagnostica({
  relogio,
  depois,
  salvar,
  capacidade = 256,
}: FontesDaEntrega) {
  let agendado = false;
  let descartados = 0;
  let falhas = 0;
  let fila: EntradaDaEntrega[] = [];

  async function drenar() {
    try {
      while (fila.length > 0) {
        const lote = fila;
        fila = [];
        try {
          await salvar(lote);
        } catch {
          falhas++;
          descartados += lote.length;
        }
      }
    } finally {
      agendado = false;
    }
  }

  return {
    registrar(registro: Diagnostico, titular?: Id) {
      if (fila.length >= capacidade) {
        descartados++;
        return;
      }
      fila.push({ registro, observadoEm: relogio.agora(), ...(titular && { titular }) });
      if (agendado) return;
      agendado = true;
      try {
        depois(drenar);
      } catch {
        descartados += fila.length;
        falhas++;
        fila = [];
        agendado = false;
      }
    },
    contadores: () => ({ descartados, falhas }),
  };
}

export interface EstadoDaSonda {
  ler(): Promise<number>;
  guardar(falhasSeguidas: number): Promise<void>;
}

interface FontesDaSonda {
  endereco: string;
  relogio: Relogio;
  buscar?: typeof fetch;
  enviarAlerta?: EnviarAlerta;
  estado?: EstadoDaSonda;
}

export function criarSondaDeSaude({
  endereco,
  relogio,
  buscar = fetch,
  enviarAlerta,
  estado,
}: FontesDaSonda) {
  let seguidas: number | undefined;
  let falhasDeEnvio = 0;
  let pendente: Promise<boolean> | undefined;

  async function conferir() {
    const respondeu = await buscar(endereco, {
      signal: AbortSignal.timeout(2_000),
      redirect: "error",
      cache: "no-store",
    }).then(
      (resposta) => resposta.status === 204,
      () => false,
    );
    const anteriores = seguidas ?? (await estado?.ler()) ?? 0;
    const atuais = respondeu ? 0 : Math.min(anteriores + 1, 3);
    if (atuais !== anteriores) await estado?.guardar(atuais);
    seguidas = atuais;
    if (seguidas === 2) {
      if (enviarAlerta) {
        void enviarComRepeticao(
          enviarAlerta,
          {
            codigo: "servico_sem_resposta",
            contagem: seguidas,
            horario: relogio.agora(),
          },
          () => {
            falhasDeEnvio++;
          },
        );
      }
    }
    return respondeu;
  }

  return {
    conferir() {
      pendente ??= conferir().finally(() => {
        pendente = undefined;
      });
      return pendente;
    },
    contadores: () => ({ falhasDeEnvio }),
  };
}
