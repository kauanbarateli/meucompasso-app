/**
 * O que a área guarda neste Mac. A conta conectada é de Conexões, que a entrega por uma porta;
 * a chave não está em registro nenhum.
 */
import type { Id } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import type { AcessoDaArea, EscritaDaArea, LeituraDaArea } from "@app/sync/area";
import type { Campos } from "@app/sync/protocolo";
import type { PortaDoClickUp } from "../contrato.ts";
import type { ConectoresDoClickUp, TarefaDaPagina } from "./conectores.ts";

export const TIPOS = {
  tarefa: "clickup_tarefa",
  carga: "clickup_carga",
  busca: "clickup_descoberta",
  catalogo: "clickup_catalogo",
  situacao: "clickup_situacao",
  anotacao: "clickup_anotacao",
  operacao: "clickup_operacao",
} as const;

export const CONSULTAR_TAREFAS = "consultar_tarefas";
export const ALTERAR_TAREFAS = "alterar_tarefas";

export interface ContaDoClickUp {
  /** O identificador da conexão neste Mac. */
  id: string;
  /** O número da conta no ClickUp: é por ele que o Swift acha a chave. */
  conta: string;
  rotulo: string;
  situacao: "conectado" | "precisa_reconectar" | "desconectada";
  permissoes: readonly string[];
}

export interface ContasDoClickUp {
  listar(leitura: LeituraDaArea): ContaDoClickUp[];
  precisaReconectar(
    escrita: EscritaDaArea,
    id: string,
    motivo: "revogada" | null,
    agora: Instante,
  ): void;
  atualizou(escrita: EscritaDaArea, id: string, agora: Instante): void;
}

export interface DependenciasDoClickUp {
  porta: PortaDoClickUp;
  conectores: ConectoresDoClickUp;
  contas: ContasDoClickUp;
  novoId: () => Id;
  agora: () => Instante;
  /** Chama de novo depois do tempo pedido; o teste entrega o dele e anda o relógio. */
  agendar: (milissegundos: number, fazer: () => void) => void;
}

/** A tarefa como a origem a entregou, com o que só a conferência para alterar traz. */
export interface DadosDaTarefa extends TarefaDaPagina {
  cortada?: boolean;
  markdown?: string;
  atualizadaEm?: string | null;
  situacoes?: { nome: string; tipo: string }[];
  participantes?: { identidade: string; pessoas: { id: string; nome: string }[] };
  conferidaEm?: Instante;
  falha?: "sem_acesso" | "limite" | "grande";
}

export interface TarefaNoMac {
  workspace: string;
  externo: string;
  /** Uma entrada por conexão que enxerga a tarefa, marcada com a carga que a trouxe. */
  acessos: Record<string, { carga: string; dados: DadosDaTarefa }>;
  /** A conexão por onde conferir a tarefa antes de uma mudança. */
  conferir?: string | null;
}

export interface CargaNoMac {
  conexao: string;
  workspace: string;
  listas: string[];
  proxima: number;
  fechadasDesde: Instante;
  responsavel: string | null;
}

export interface BuscaDeEspacosNoMac {
  conexao: string;
  fila: { w: string; e: string; p?: string }[] | null;
  vistos: string[];
  trazer: boolean;
  /** Desistiu depois de várias falhas: fica para a tela dizer, até pedirem de novo. */
  falhou?: boolean;
}

export interface ItemDoCatalogo {
  conexao: string;
  workspace: string;
  kind: "workspace" | "space" | "list";
  external_id: string;
  space_id: string;
  name: string;
  selected: boolean;
  no_access: boolean;
  loaded_at: Instante | null;
  changed_at: Instante;
  changed_channel: string;
}

export interface SituacaoNoMac {
  conexao: string;
  workspace: string;
  original_status: string;
  local_group: "open" | "in_progress" | "done";
  changed_at: Instante;
  changed_channel: string;
}

export interface Lido<T> {
  id: string;
  versao: number;
  campos: T;
}

export function ler<T>(leitura: LeituraDaArea, tipo: string, id: string): Lido<T> | null {
  const registro = leitura.registro(tipo, id);
  return registro ? { id, versao: registro.version, campos: registro.fields as T } : null;
}

export function todos<T>(leitura: LeituraDaArea, tipo: string): Lido<T>[] {
  return leitura
    .registros(tipo)
    .map((r) => ({ id: r.entity_id, versao: r.version, campos: r.fields as T }));
}

export function gravar(
  escrita: EscritaDaArea,
  tipo: string,
  id: string,
  campos: object,
  versao?: number,
) {
  escrita.gravar({
    type: tipo,
    entity_id: id,
    version: versao ?? (escrita.registro(tipo, id)?.version ?? 0) + 1,
    fields: campos as Campos,
  });
}

/** A ponte recusa mensagem grande: uma gravação leva até este tanto de texto. */
const LOTE = 300_000;

export async function emLotes<T>(
  acesso: AcessoDaArea,
  itens: readonly T[],
  aplicar: (escrita: EscritaDaArea, lote: readonly T[]) => void,
  tamanho: (item: T) => number = (item) => JSON.stringify(item).length,
) {
  let lote: T[] = [];
  let soma = 0;
  for (const item of itens) {
    const deste = tamanho(item);
    if (lote.length && soma + deste > LOTE) {
      const cheio = lote;
      await acesso.transacao((escrita) => aplicar(escrita, cheio));
      lote = [];
      soma = 0;
    }
    lote.push(item);
    soma += deste;
  }
  if (lote.length) await acesso.transacao((escrita) => aplicar(escrita, lote));
}
