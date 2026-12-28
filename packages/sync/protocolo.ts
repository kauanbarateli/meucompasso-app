/**
 * O que trafega entre o cliente e o servidor, em `sync/v1`. Nomes de rede em inglês.
 *
 * O envelope do comando e o recibo são de FN-02. Aqui está o que a sincronização lê deles,
 * como descritos na arquitetura, para os dois lados desta prova falarem a mesma língua.
 */

export const CONTRATO = "sync/v1";

const KB = 1024;

/** Limites de partida, todos propostos. Lote e página param no que vier primeiro. */
export const LIMITES = {
  paginaDeMudancas: 500,
  bytesPorPagina: 700 * KB,
  comandosPorLote: 100,
  bytesPorLote: 200 * KB,
  /** Um comando sozinho tem de caber num lote, com o que o envolve. */
  bytesPorComando: 199 * KB,
  diasDeRetencao: 90,
  diasAteConferir: 60,
} as const;

/**
 * Bytes que o valor ocupa no corpo do pedido, em JSON e UTF-8. A conta é feita aqui porque o
 * motor do Mac roda no JavaScriptCore, onde não há `TextEncoder` nem `Buffer`.
 */
export function bytesDe(valor: unknown): number {
  let total = 0;
  for (const letra of JSON.stringify(valor)) {
    const ponto = letra.codePointAt(0) as number;
    total += ponto < 0x80 ? 1 : ponto < 0x800 ? 2 : ponto < 0x10000 ? 3 : 4;
  }
  return total;
}

/** Compara envelopes pelo conteúdo, independente da ordem das chaves dos objetos. */
export function impressaoDoComando(valor: unknown): string {
  function escrever(item: unknown): string | undefined {
    if (typeof item === "number" && !Number.isFinite(item)) return String(item);
    if (Array.isArray(item))
      return `[${Array.from(item, (valor) => escrever(valor) ?? "null").join(",")}]`;
    if (item === null || typeof item !== "object") return JSON.stringify(item);
    const objeto = item as Record<string, unknown>;
    const pares = Object.keys(objeto)
      .sort()
      .flatMap((chave) => {
        const valor = escrever(objeto[chave]);
        return valor === undefined ? [] : [`${JSON.stringify(chave)}:${valor}`];
      });
    return `{${pares.join(",")}}`;
  }
  return escrever(valor) ?? "undefined";
}

export type Valor = string | number | boolean | null | Valor[] | { [campo: string]: Valor };
export type Campos = Record<string, Valor>;
export type Alteracoes = Record<string, { seen?: Valor; next: Valor }>;

export interface Comando {
  contract: typeof CONTRATO;
  command: string;
  operation_id: string;
  entity_id: string;
  observed_version: number | null;
  after: string | null;
  changes: Alteracoes;
  created_at: string;
}

/** Lista o que se conhece sem fechar a porta: o serviço pode ganhar código novo dentro de `v1`. */
type Aberto<Conhecido extends string> = Conhecido | (string & {});

export interface Recibo {
  contract: typeof CONTRATO;
  operation_id: string;
  entity_id: string;
  result: "applied" | "conflict" | "rejected";
  code: Aberto<
    "invalido" | "nao_encontrado" | "operacao_anterior_sem_efeito" | "versao_antiga"
  > | null;
  /** Texto para a pessoa, quando há código. */
  message: string | null;
  version: number | null;
  change_number: number | null;
  recorded_at: string;
  conflicts: { field: string; current?: Valor }[];
  last_change: { channel: string; at: string } | null;
}

/** Recusa sem recibo: nada aconteceu e o mesmo comando pode voltar. */
export interface Recusa {
  code: Aberto<
    | "app_desatualizado"
    | "conflito_de_recibo"
    | "conta_excluida"
    | "conta_suspensa"
    | "indisponivel"
    | "limite"
    | "modulo_desativado"
    | "modulo_desligado"
    | "operacao_anterior_desconhecida"
    | "sem_permissao"
    | "sem_sessao"
  >;
  message: string;
}

export interface PedidoDeEnvio {
  contract: typeof CONTRATO;
  /** Volta na resposta. Sem ele, uma resposta atrasada passaria por resposta deste pedido. */
  request_id: string;
  /** A época em que o lote foi montado. Restaurado o servidor, a versão pode repetir. */
  epoch: string;
  commands: Comando[];
}

export type ResultadoDoComando =
  { operation_id: string; receipt: Recibo } | { operation_id: string; error: Recusa };

/** O lote inteiro foi recusado antes de qualquer comando, como sem sessão. */
export interface PedidoRecusado {
  contract: typeof CONTRATO;
  request_id: string;
  error: Recusa;
}

export type RespostaDeEnvio =
  | {
      contract: typeof CONTRATO;
      request_id: string;
      server_time: string;
      epoch: string;
      results: ResultadoDoComando[];
    }
  | PedidoRecusado;

export interface PedidoDeRecebimento {
  contract: typeof CONTRATO;
  request_id: string;
  /** Opaco para o cliente. Nulo pede a carga completa. */
  cursor: string | null;
  /** Sem lista, o serviço conserva a cópia antiga. */
  types?: string[];
}

export type Mudanca =
  | { type: string; entity_id: string; version: number; operation: "upsert"; fields: Campos }
  | { type: string; entity_id: string; version: number; operation: "delete" };

export type RespostaDeRecebimento =
  | {
      contract: typeof CONTRATO;
      request_id: string;
      status: "ok";
      server_time: string;
      epoch: string;
      /** Página da carga completa: a cópia só é trocada quando a última chega. */
      snapshot: boolean;
      changes: Mudanca[];
      cursor: string;
      has_more: boolean;
    }
  | {
      contract: typeof CONTRATO;
      request_id: string;
      status: "cursor_expired";
      server_time: string;
      epoch: string;
    }
  | PedidoRecusado;

export type Acao = "criar" | "editar" | "excluir";

/**
 * O que um comando faz. Quem cria manda todos os `campos`, com os padrões já preenchidos: sem
 * isso, a edição seguinte diria ter visto vazio onde o serviço gravou o padrão.
 */
export type EntradaDoCatalogo = { type: string } & (
  | { acao: "criar"; campos: readonly string[]; camposOpcionais?: readonly string[] }
  | {
      acao: "editar" | "excluir";
      /** Campos independentes só se apoiam em mudanças do mesmo campo. */
      porCampo?: true;
      /**
       * O registro existe sem linha na cópia, na versão 1 e com estes campos: o projeto de uma
       * tarefa que nunca foi ligada. Editá-lo não vira rascunho de registro excluído.
       */
      semRegistro?: Campos;
      acompanha?: Readonly<Record<string, readonly string[]>>;
      limpaAoNulo?: Readonly<Record<string, readonly string[]>>;
      /**
       * Recibo aplicado sem número de mudança diz que nada foi gravado. Com isto, a operação fica
       * parada, com este motivo, em vez de sair da fila como feita.
       */
      semGravar?: string;
      /** Ações com efeitos indiretos precisam ser refeitas separadas e na ordem original. */
      camposAfetados?: readonly string[];
      camposEfemeros?: readonly string[];
      /** Recalcula um pedido transitório quando a pessoa escolhe reenviá-lo. */
      aoRefazer?: { campo: string; ajustar(campos: Campos, alteracoes: Alteracoes): Alteracoes };
      projetarEfeitos?(campos: Campos, alteracoes: Alteracoes): Campos;
    }
);

/** Cada módulo entrega a sua parte; este pacote não conhece o produto. */
export type Catalogo = Readonly<Record<string, EntradaDoCatalogo>>;
