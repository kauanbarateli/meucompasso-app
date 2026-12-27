import { PapelRecusado } from "../banco.ts";

/**
 * Só tipo, nome registrado, canal, código, duração, contagem e identificador do pedido.
 * Nenhum campo aqui aceita texto da pessoa, e o identificador dela não entra.
 */
export interface Diagnostico {
  evento: "comando" | "consulta" | "trabalho" | "limpeza" | "fila" | "interruptor";
  nome: string | null;
  canal: string | null;
  codigo: string;
  duracao_ms: number;
  request_id: string;
  /** Tentativa de um trabalho, ou quantas linhas a limpeza apagou. */
  contagem?: number;
  /** Classe do erro e código do banco, nunca a mensagem, que pode repetir valores. */
  falha?: { tipo: string; sqlstate: string | null };
}

export type RegistrarDiagnostico = (registro: Diagnostico) => void;

export function descreverFalha(erro: unknown): NonNullable<Diagnostico["falha"]> {
  if (erro instanceof Error && erro.cause instanceof PapelRecusado) erro = erro.cause;
  const codigo = (erro as { code?: unknown } | null)?.code;
  return {
    tipo: erro instanceof Error ? erro.constructor.name : typeof erro,
    sqlstate: typeof codigo === "string" && /^[0-9A-Z]{5}$/.test(codigo) ? codigo : null,
  };
}
