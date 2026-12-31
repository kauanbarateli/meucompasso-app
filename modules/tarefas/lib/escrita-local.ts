import type { Fuso } from "@app/base/tempo";
import type { ValorNaFila } from "@app/cliente/envio";
import type { Tarefa, TarefaDoDia } from "../dominio.ts";
import type { PedidoDaTarefa } from "./salvamento.ts";

export interface EstadoDaTarefaNoMac {
  situacao: string;
  acao: { tipo: "corrigir" | "conferir"; operacao: string } | null;
  motivo: string | null;
}

export interface EscritaDeTarefasNoPainel {
  salvar(
    pedido: PedidoDaTarefa,
    fuso: Fuso,
    corrigida?: Tarefa,
    manterPrazo?: boolean,
  ): Promise<Tarefa>;
  concluir(tarefa: TarefaDoDia, concluida: boolean): Promise<void>;
  alterarLocal?(
    tarefa: Tarefa,
    command: string,
    changes: Record<string, ValorNaFila>,
  ): Promise<{ tarefa: Tarefa | null; operationId: string | null }>;
  desfazerLocal?(operationId: string): Promise<void>;
  confirmarReenvio(id: string, operacao: string): Promise<void>;
  estado(id: string): EstadoDaTarefaNoMac | undefined;
  observar(ouvir: () => void): () => void;
}
