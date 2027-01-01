/**
 * O que o app do Mac entrega às telas de hábitos: a marca passa pela fila dele. No navegador não
 * há nada disto, e as telas falam direto com o serviço.
 */

import type { DiaCivil } from "@app/base/tempo";
import { avisoSemServico } from "@app/ui";
import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from "react";
import type { DiaConfirmado } from "../dominio.ts";

/** A marca que parou na fila e espera a pessoa. */
export interface MarcaPresa {
  operacao: string;
  id: string;
  dia: DiaCivil;
  marcado: boolean;
  motivo: string;
  podeTentar: boolean;
}

export interface EstadoDosHabitosNoMac {
  /** Muda a cada mudança nos hábitos da cópia ou da fila: a tela lê de novo. */
  revisao: number;
  presas: readonly MarcaPresa[];
}

export interface EscritaDeHabitosNoMac {
  /**
   * Grava na fila o dia como a pessoa quer, partindo do que a tela mostrava. Falso quando a cópia
   * ainda não tem o hábito: a tela então envia como no navegador.
   */
  marcar(id: string, dia: DiaCivil, marcado: boolean): Promise<boolean>;
  tentar(operacao: string): Promise<void>;
  descartar(operacao: string): Promise<void>;
  /** O mesmo objeto enquanto nada muda. */
  estado(): EstadoDosHabitosNoMac;
  observar(ouvir: () => void): () => void;
  /** As marcas que o serviço confirmou desde a última pergunta. */
  recolherConfirmados(): DiaConfirmado[];
}

export const PRECISA_DE_INTERNET = avisoSemServico("É preciso internet para salvar.");

const NoMac = createContext<{
  escrita?: EscritaDeHabitosNoMac | undefined;
  semInternet: boolean;
}>({ semInternet: false });

export function ProvedorDeHabitosNoMac({
  escrita,
  semInternet,
  children,
}: {
  escrita?: EscritaDeHabitosNoMac | undefined;
  semInternet: boolean;
  children: ReactNode;
}) {
  const valor = useMemo(() => ({ escrita, semInternet }), [escrita, semInternet]);
  return <NoMac.Provider value={valor}>{children}</NoMac.Provider>;
}

const semAssinar = () => () => {};
const semEstado = () => undefined;

export function useHabitosNoMac() {
  const { escrita, semInternet } = useContext(NoMac);
  const estado = useSyncExternalStore<EstadoDosHabitosNoMac | undefined>(
    escrita?.observar ?? semAssinar,
    escrita?.estado ?? semEstado,
    escrita?.estado ?? semEstado,
  );
  return { escrita, semInternet, estado };
}
