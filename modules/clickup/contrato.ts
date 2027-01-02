import { z } from "zod";

export const pedidoDeCatalogo = z.strictObject({ conexao: z.uuid() });

export const respostaCatalogo = z.object({
  itens: z.array(
    z.object({
      id: z.uuid(),
      workspace_id: z.string(),
      kind: z.enum(["workspace", "space", "list"]),
      external_id: z.string(),
      space_id: z.string(),
      name: z.string(),
      selected: z.boolean(),
      /** A chave vale, mas não alcança este espaço. */
      sem_acesso: z.boolean().optional(),
      loaded_at: z.iso.datetime().nullable(),
      version: z.number().int().positive(),
    }),
  ),
  situacoes: z.array(
    z.object({
      id: z.uuid(),
      workspace_id: z.string(),
      original_status: z.string(),
      local_group: z.enum(["open", "in_progress", "done"]),
      version: z.number().int().positive(),
    }),
  ),
  cargas: z.array(
    z.object({
      workspace_id: z.string(),
      next_page: z.number().int(),
      quantidade: z.number().int(),
      /** Marcada por nós para daqui a pouco: não é espera do ClickUp, e dá para adiantar. */
      adiada: z.boolean().optional(),
    }),
  ),
  perdas: z.number().int().nonnegative(),
  descobrindo: z.boolean(),
  /** O ClickUp pediu para esperar. */
  esperando: z.boolean(),
  /** O ClickUp não respondeu, e a nova tentativa está marcada. */
  semResposta: z.boolean(),
  /** A última busca de espaços acabou sem sucesso; o que já veio continua na lista. */
  falhou: z.boolean(),
  /** Quantas tarefas desta conexão estão aqui. Zero depois da carga não é falha: a tela diz. */
  tarefas: z.number().int().nonnegative().optional(),
});

export const semEntrada = z.strictObject({});

const TITULO_MAXIMO = 200;
const DESCRICAO_MAXIMA = 10_000;

export const tarefaRecebida = z.object({
  id: z.string().min(1),
  titulo: z.string().min(1).max(TITULO_MAXIMO),
  descricao: z.string().max(DESCRICAO_MAXIMA),
  /** O título ou a descrição passavam do tamanho da cópia; o texto inteiro está na origem. */
  cortada: z.boolean().optional(),
  espaco: z.string().min(1),
  lista: z.string().min(1),
  situacao: z.string().min(1),
  tipo: z.string().min(1),
  prazo: z.string().nullable(),
  fechadaEm: z.string().nullable(),
  responsaveis: z.array(z.string()),
  url: z.string().nullable(),
  // Só na tarefa relida para alterar (ADR 0109): a carga das páginas não os traz.
  markdown: z.string().max(50_000).optional(),
  atualizadaEm: z.string().nullable().optional(),
  situacoes: z.array(z.object({ nome: z.string().min(1), tipo: z.string().min(1) })).optional(),
  participantes: z
    .object({
      identidade: z.string(),
      pessoas: z.array(z.object({ id: z.string(), nome: z.string() })),
    })
    .optional(),
  conferidaEm: z.iso.datetime().optional(),
  falha: z.enum(["sem_acesso", "limite", "grande"]).optional(),
});
export type TarefaRecebida = z.infer<typeof tarefaRecebida>;

/** Corta deixando as reticências à vista, sem partir um caractere de duas unidades. */
function cortado(texto: string, maximo: number) {
  if (texto.length <= maximo) return texto;
  return `${texto.slice(0, maximo - 1).replace(/[\ud800-\udbff]$/, "")}…`;
}

/** Uma tarefa grande entra cortada e marcada: recusá-la prenderia a lista inteira. */
export function caberNaCopia<T extends { titulo: string; descricao: string }>(tarefa: T) {
  const titulo = cortado(tarefa.titulo, TITULO_MAXIMO);
  const descricao = cortado(tarefa.descricao, DESCRICAO_MAXIMA);
  return titulo === tarefa.titulo && descricao === tarefa.descricao
    ? tarefa
    : { ...tarefa, titulo, descricao, cortada: true };
}

export const pedidoDaAlteracao = z.strictObject({ tarefa: z.uuid() });

export const respostaDaAlteracao = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  titulo: z.string(),
  situacao: z.string(),
  situacoes: z.array(
    z.object({
      nome: z.string(),
      tipo: z.string(),
      grupo: z.enum(["open", "in_progress", "done"]),
    }),
  ),
  prazo: z.iso.date().nullable(),
  descricao: z.string(),
  conferidaEm: z.iso.datetime().nullable(),
  /** A leitura ainda vale para propor sobre ela. */
  lida: z.boolean(),
  falha: z.enum(["sem_acesso", "limite", "grande"]).nullable(),
  responsaveis: z.array(z.string()).optional(),
  participantes: z
    .object({
      identidade: z.string(),
      pessoas: z.array(z.object({ id: z.string(), nome: z.string() })),
    })
    .nullable()
    .optional(),
  podeAlterar: z.boolean(),
  fuso: z.string(),
  operacao: z.object({ id: z.uuid(), situacao: z.string() }).nullable(),
});

/** Do detalhe da operação externa, só o que a janela do ClickUp mostra e devolve. */
export const respostaDaOperacao = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  status: z.enum([
    "proposed",
    "confirmed",
    "executing",
    "uncertain",
    "done",
    "canceled",
    "refused",
    "manual_review",
  ]),
  reason: z.string().nullable(),
  content: z
    .object({
      title: z.string(),
      action: z.string(),
      account: z.string(),
      destination: z.string(),
      consequence: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          before: z.string().nullable(),
          after: z.string().nullable(),
          previous: z.string().nullable().optional(),
        }),
      ),
    })
    .nullable(),
  seal: z.string().nullable(),
  expired: z.boolean(),
  checking: z.boolean(),
  can_repropose: z.boolean(),
  repropose_from: z.string().nullable(),
});

/** O identificador da tarefa vai em um caminho do provedor: só o que ele usa. */
const identificadorDaTarefa = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/);

export const pedidoDeBusca = z.strictObject({
  termo: z.string().trim().min(2).max(200),
  /** O ponto de onde a resposta anterior parou. */
  continuar: z.string().max(2_000).optional(),
});
export const pedidoDeTarefa = z.strictObject({
  identificador: identificadorDaTarefa,
  conexao: z.uuid().optional(),
});

const tarefaEncontrada = z.object({
  conexao: z.uuid(),
  conta: z.string(),
  workspace: z.string(),
  id: z.string(),
  titulo: z.string(),
  espaco: z.string(),
  lista: z.string(),
  responsaveis: z.array(z.string()),
  situacao: z.string(),
  prazo: z.iso.date().nullable(),
  url: z.url().nullable(),
});
const falhaDaBusca = z.object({
  conta: z.string(),
  motivo: z.enum(["reconectar", "indisponivel"]),
});
/** Preenchido quando o provedor pediu para esperar: antes disso não adianta continuar. */
const esperarSegundos = z.number().int().positive().nullable();

export const respostaDaBusca = z.object({
  tarefas: z.array(tarefaEncontrada),
  continuar: z.string().nullable(),
  parcial: z.boolean(),
  esperarSegundos,
  paginas: z.number().int().nonnegative(),
  semEspacos: z.boolean(),
  falhas: z.array(falhaDaBusca),
});
export const respostaDaTarefaDoClickUp = z.object({
  tarefa: tarefaEncontrada.nullable(),
  esperarSegundos,
  falhas: z.array(falhaDaBusca),
});

export type TarefaEncontrada = z.infer<typeof tarefaEncontrada>;
export type RespostaDaBusca = z.infer<typeof respostaDaBusca>;

/* App local do Mac (ADR 0153). O servidor não usa nada daqui para baixo. */

/** O formato das chaves pessoais do ClickUp. O Swift confere o mesmo antes de guardar. */
export const FORMATO_DA_CHAVE_DO_CLICKUP = /^pk_[A-Za-z0-9_]{8,200}$/;
/** Onde a pessoa gera a própria chave: Settings > Apps > API Token. */
export const ONDE_ACHAR_A_CHAVE_DO_CLICKUP = "https://app.clickup.com/settings/apps";

/** O que a página pede ao ClickUp. Endereço e cabeçalhos são do Swift. */
export interface PedidoAoClickUp {
  metodo: "GET" | "POST" | "PUT";
  /** Começa com `/api/v2/`, já com a consulta codificada. */
  caminho: string;
  /** JSON, ou nulo sem corpo. */
  corpo: string | null;
}

export type RespostaDaPorta =
  /** O ClickUp respondeu, com qualquer código. */
  | {
      situacao: "resposta";
      status: number;
      corpo: string;
      /** Os cabeçalhos `Retry-After` e `X-RateLimit-Reset`, como vieram. */
      retryAfter: string | null;
      rateLimitReset: string | null;
    }
  /** Não há chave desta conta no Chaveiro. Nada saiu. */
  | { situacao: "sem_chave" }
  /** Com certeza nada saiu do Mac. */
  | { situacao: "sem_internet" }
  /** O pedido pode ter chegado: prazo, queda no meio ou resposta grande demais. */
  | { situacao: "sem_resposta" };

/**
 * A porta que o Swift cumpre. Só ele fala com `https://api.clickup.com` e só ele tem a chave.
 * `conta` é o `user.id` do ClickUp, em texto.
 */
export interface PortaDoClickUp {
  /** Testa a chave em `GET /api/v2/user` e só em 200 a guarda no Chaveiro sob o `user.id`. */
  conectar(chave: string): Promise<RespostaDaPorta>;
  /** Resolve quando a chave não existe mais; rejeita se o Chaveiro não a apagou. */
  desconectar(conta: string): Promise<void>;
  pedir(conta: string, pedido: PedidoAoClickUp): Promise<RespostaDaPorta>;
}
