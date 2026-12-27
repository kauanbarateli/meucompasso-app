/**
 * O que um módulo entrega ao serviço. O serviço não conhece o produto: ele guarda recibo,
 * numera a mudança e compara campos; o módulo diz como o próprio registro é lido e gravado.
 */
import type { Id } from "@app/base/identificadores";
import type { Fuso, Instante } from "@app/base/tempo";
import { sql, type Transaction } from "kysely";
import type { ZodType } from "zod";

/** Por onde o comando entrou. Vem da sessão, nunca do pedido. */
export type Canal = "web" | "mac" | "timbro" | "assistente" | "agente" | "trabalho";

/** Transação já no papel da pessoa. Cada módulo a vê com os tipos das próprias tabelas. */
// biome-ignore lint/suspicious/noExplicitAny: o serviço não conhece as tabelas dos módulos.
export type Transacao = Transaction<any>;

export interface Contexto {
  banco: Transacao;
  titular: Id;
  fuso: Fuso;
  agora: Instante;
  /** Capacidade da sessão deste pedido. Ausente vale como falso, inclusive em trabalhos. */
  temCapacidade?(capacidade: string): boolean;
}

/** Ordena escritas do titular que também podem executar comandos na própria transação. */
export async function travarContadorDeMudancas({ banco, titular }: Contexto): Promise<number> {
  const contador = await sql<{ last_change: string }>`
    INSERT INTO change_counters (owner_id) VALUES (${titular})
    ON CONFLICT (owner_id) DO UPDATE SET last_change = change_counters.last_change
    RETURNING last_change
  `.execute(banco);
  return Number(contador.rows[0]?.last_change);
}

export type Campos = Record<string, unknown>;

export interface Registro {
  versao: number;
  campos: Campos;
  alteradoEm: Instante;
  canal: Canal;
}

export interface Alteracao {
  versao: number;
  campos: Campos;
  agora: Instante;
  canal: Canal;
}

/** Como o módulo lê e grava um tipo de registro. Toda consulta filtra por `titular`. */
export interface Entidade {
  tipo: string;
  ler(contexto: Contexto, id: Id): Promise<Registro | null>;
  inserir(contexto: Contexto, id: Id, alteracao: Alteracao): Promise<void>;
  /** `campos` traz só o que muda. */
  atualizar(contexto: Contexto, id: Id, alteracao: Alteracao): Promise<void>;
  remover(contexto: Contexto, id: Id): Promise<void>;
}

/** Uma capacidade delegável ou o acesso reservado à primeira parte do aplicativo. */
export type AcessoDaOperacao =
  | { capacidade: string; soNoAplicativo?: never; capacidadeDoAplicativo?: never }
  | { capacidade?: never; soNoAplicativo: true; capacidadeDoAplicativo?: string };

export type Comando = AcessoDaOperacao & {
  operacao: "criar" | "editar" | "excluir";
  entidade: Entidade;
  /** Na criação, o registro inteiro. Na edição, só os campos enviados. */
  campos?: ZodType<Campos>;
  /** Regra pura do módulo. Devolve o motivo, sem repetir o que a pessoa escreveu. */
  regra?: (campos: Campos) => string | null;
  /** Campos que nunca entram em recibo, diário, valor atual de conflito ou diagnóstico. */
  sigilosos?: readonly string[];
};

/** Resultado da conferência do módulo contra o que está gravado, na mesma transação. */
export type Impedimento = { code: string; message: string } | { conflito: string };

export type ComandoComImpedimento = Comando & {
  /** Na mesma transação, após validar os campos e verificar conflitos. Na exclusão, campos é vazio. */
  impedimento?(contexto: Contexto, id: Id, campos: Campos): Promise<Impedimento | null>;
};

export type Consulta<Entrada = unknown, Linhas = unknown> = AcessoDaOperacao & {
  entrada: ZodType<Entrada>;
  /** Onde estão as linhas. */
  carregar(contexto: Contexto, entrada: Entrada): Promise<Linhas>;
  /** O que aparece. Nulo quer dizer que o registro pedido não existe para este titular. */
  montar(linhas: Linhas, entrada: Entrada): unknown;
};

export interface DadosDaConta {
  exportar(contexto: Contexto): Promise<unknown>;
  excluir(contexto: Contexto): Promise<void>;
}

/** O registro que originou o trabalho. Só tipo e identificador: quem executa lê o estado. */
export interface Alvo {
  tipo: string;
  id: Id;
}

export interface Acoes {
  /**
   * Um comando do próprio módulo, pelo caminho de todos: recibo com canal `trabalho`.
   * Trava o contador do titular até a transação terminar; por isso só existe em `gravar`.
   */
  comandar(
    comando: string,
    dados: { entityId: string; observedVersion?: number; changes?: Alteracoes },
  ): Promise<{ result: "applied" | "conflict" | "rejected"; code: string | null }>;
}

type Alteracoes = Record<string, { seen?: unknown; next: unknown }>;

/**
 * Uma leitura em transação curta e só de leitura, no papel do titular: escrever ou travar uma
 * linha dá erro. Entre uma leitura e outra, nada fica aberto.
 */
export type Ler = <T>(consulta: (contexto: Contexto) => Promise<T>) => Promise<T>;

/**
 * Um trabalho tem duas partes. `preparar` lê e calcula, sem segurar ninguém, e pode demorar.
 * `gravar` é uma transação curta no papel do titular, que o banco interrompe se passar de 3 s:
 * o que ela gravar só vale se o trabalho for concluído nela, e por isso o efeito acontece uma
 * vez. Chamada a serviço de fora não entra em `gravar`: desfazer a transação não a desfaz.
 */
export interface Trabalho<Preparado = unknown> {
  /** Falso cancela, sem efeito. */
  permitido?(contexto: Contexto, alvo: Alvo): Promise<boolean>;
  preparar?(alvo: Alvo, ler: Ler): Promise<Preparado>;
  /** O registro pode ter mudado desde a preparação: leia de novo o que decide a gravação. */
  gravar(contexto: Contexto, alvo: Alvo, acoes: Acoes, preparado: Preparado): Promise<void>;
}

/** O provedor pediu para esperar. A próxima tentativa não vem antes disso. */
export class EsperarAntes extends Error {
  readonly segundos: number;

  constructor(segundos: number) {
    super("Espera pedida.");
    this.name = "EsperarAntes";
    this.segundos = segundos;
  }
}

/** Registros excluídos que o módulo ainda guarda, e por quanto tempo. */
export interface Excluidos {
  prazoEmDias: number;
  /** Apaga de vez o que este titular excluiu antes do instante dado. */
  apagarAnteriores(contexto: Contexto, instante: Instante): Promise<void>;
}

/** Trabalho avulso, como o de hora marcada. O da mudança o próprio comando grava. */
export async function agendar(
  { banco, titular, agora }: Contexto,
  trabalho: {
    id: Id;
    modulo: string;
    tipo: string;
    entidade: Id;
    para?: Instante;
    /** Conta conectada: um trabalho por vez em cada uma. */
    conta?: Id;
  },
): Promise<void> {
  await banco
    .insertInto("jobs")
    .values({
      owner_id: titular,
      id: trabalho.id,
      kind: trabalho.modulo,
      entity_type: trabalho.tipo,
      entity_id: trabalho.entidade,
      created_at: agora,
      run_at: trabalho.para ?? null,
      connection_id: trabalho.conta ?? null,
    })
    .execute();
}

/** O que uma coluna guarda. Baixar os dados e excluir a conta partem daqui. */
export type NaturezaDaColuna =
  /** Escrito ou escolhido pela pessoa, inclusive cópias guardadas em outra tabela. */
  | "texto"
  /** Diz ou ajuda a dizer quem é: nome, e-mail, senha derivada, identificador do titular. */
  | "identificacao"
  | "tecnico";

/** Uma tabela do banco, para o inventário de dados pessoais. */
export type DeclaracaoDeTabela = {
  /** Com o esquema: `public.tasks`. */
  tabela: string;
  colunas: Readonly<Record<string, NaturezaDaColuna>>;
} & (
  | {
      /** Em linguagem de gente: a frase aparece na política de privacidade. */
      guarda: string;
      para: string;
      /** O que o código de fato faz, e não o que se pretende fazer. */
      prazo: string;
      /** Quem recebe, pelo identificador da lista de fornecedores de quem monta. */
      recebe: readonly string[];
    }
  | { semDadoPessoal: string }
);

/** Finalidade declarada por um módulo; o serviço aplica ainda os tetos gerais. */
export interface FinalidadeDeArquivo {
  tamanhoMaximo: number;
  tipos: readonly string[];
  imagem: boolean;
  ladoMaximo?: number;
  /** A entrada que o módulo mantém para este objeto, quando a finalidade exige uma. */
  lerEntrada?(
    banco: Transacao,
    titular: Id,
    objeto: Id,
  ): Promise<{ nome: string; cancelada: boolean } | null>;
}

export interface ModuloNoServidor {
  id: string;
  /** Se faltar, segue o acesso usual. Se recusar o titular, suas operações ficam invisíveis. */
  liberado?(titular: Id): boolean;
  finalidadesDeArquivo?: Readonly<Record<string, FinalidadeDeArquivo>>;
  comandos: Record<string, Comando>;
  // biome-ignore lint/suspicious/noExplicitAny: cada consulta tem os próprios tipos.
  consultas: Record<string, Consulta<any, any>>;
  /** Tipos de registro cuja mudança grava um trabalho para este módulo, na mesma transação. */
  acompanha?: readonly string[];
  /** Executa os trabalhos gravados para este módulo. */
  trabalho?: Trabalho;
  excluidos?: Excluidos;
  /** Obrigatório: cada tabela do módulo, coluna por coluna. Sem ele, não compila. */
  inventario: readonly DeclaracaoDeTabela[];
  /** Obrigatório: módulo que guarda dado e não sabe exportar e excluir não compila. */
  dadosDaConta: DadosDaConta;
}

export function definirServidor<const M extends ModuloNoServidor>(modulo: M): M {
  return modulo;
}

/** A conta por trás da sessão. Entregue ao serviço por quem monta os módulos. */
export interface LeitorDeConta {
  /**
   * `aceitos` é, de cada texto, a maior versão que o titular aceitou. Vem na mesma leitura da
   * conta: a trava do aceite não custa consulta a mais.
   */
  ler(
    banco: Transacao,
    titular: Id,
  ): Promise<{ fuso: Fuso; aceitos?: Readonly<Record<string, number>> } | null>;
}
