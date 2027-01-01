/**
 * O que um módulo entrega ao serviço. O serviço não conhece o produto: ele guarda recibo,
 * numera a mudança e compara campos; o módulo diz como o próprio registro é lido e gravado.
 */
import type { Id } from "@app/base/identificadores";
import type { Fuso, Instante } from "@app/base/tempo";
import { type SelectQueryBuilder, sql, type Transaction } from "kysely";
import type { ZodType } from "zod";
import { LIMITES } from "./lib/limites.ts";

/** Por onde o comando entrou. Vem da sessão, nunca do pedido. */
export const CANAIS = ["web", "mac", "timbro", "assistente", "agente", "trabalho"] as const;
export type Canal = (typeof CANAIS)[number];

/** Transação já no papel da pessoa. Cada módulo a vê com os tipos das próprias tabelas. */
// biome-ignore lint/suspicious/noExplicitAny: o serviço não conhece as tabelas dos módulos.
export type Transacao = Transaction<any>;

export interface Contexto {
  banco: Transacao;
  titular: Id;
  fuso: Fuso;
  agora: Instante;
  /** Marca opaca da sessão; trabalhos não possuem sessão. */
  sessao?: string;
  /** A sessão pertence ao aplicativo; ausente vale como falso. */
  doAplicativo?: boolean;
  /** O app instalado que fez o pedido. O navegador e os trabalhos não têm. */
  aparelho?: { cliente: string; id: string };
  /** A versão que o app do Mac declarou neste comando. O navegador não declara. */
  versaoDoApp?: string;
  cadastro?: Instante | undefined;
  /** Capacidade da sessão deste pedido. Ausente vale como falso, inclusive em trabalhos. */
  temCapacidade?(capacidade: string): boolean;
  /** A conferência do pedido direto, para o segundo comando reservado. Ausente: não alcança. */
  alcanca?(acesso: AcessoDaOperacao): boolean;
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

/**
 * O que muda fora de um comando, como o que o expurgo apaga, também entra no diário: sem isto, a
 * cópia guardaria o que já saiu. O número de cada mudança segue o contador do titular.
 */
export async function anotarNoDiario(contexto: Contexto, mudancas: readonly RegistroMudado[]) {
  if (!mudancas.length) return;
  const { banco, titular, agora } = contexto;
  const anterior = await travarContadorDeMudancas(contexto);
  await sql`
    INSERT INTO change_log
      (owner_id, change_number, entity_type, entity_id, entity_version, operation_id, changed_at)
    SELECT ${titular}, ${anterior}::bigint + m.posicao, m.tipo, m.id, m.versao,
           gen_random_uuid(), ${agora}::timestamptz
    FROM unnest(
      ${mudancas.map(({ tipo }) => tipo)}::text[],
      ${mudancas.map(({ id }) => id)}::uuid[],
      ${mudancas.map(({ versao }) => versao)}::int[]
    ) WITH ORDINALITY AS m(tipo, id, versao, posicao)
  `.execute(banco);
  await sql`UPDATE change_counters SET last_change = ${anterior + mudancas.length}
    WHERE owner_id = ${titular}`.execute(banco);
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
  | {
      capacidade: string;
      soNoAplicativo?: never;
      capacidadeDoAplicativo?: never;
      recusaDita?: never;
    }
  | {
      capacidade?: never;
      soNoAplicativo: true;
      capacidadeDoAplicativo?: string;
      /** Quem é de fora ouve que não pode (403), em vez de não achar a operação. */
      recusaDita?: true;
    };

export type Comando = AcessoDaOperacao & {
  operacao: "criar" | "editar" | "excluir";
  entidade: Entidade;
  /** Uma confirmação por iniciativa da pessoa entra na métrica de atividade. */
  acaoUtil?: true;
  /** Grava na linha da conta: a transação a trava forte desde a abertura. */
  escreveNaConta?: true;
  /**
   * Só conta num comando reservado ao aplicativo: aceita ser o segundo comando de outro. Sem
   * isto, nenhuma junta o alcança; com isto, ainda valem a sessão do aplicativo e a capacidade.
   */
  podeSerJunto?: true;
  /** Na criação, o registro inteiro. Na edição, só os campos enviados. */
  campos?: ZodType<Campos>;
  /** Regra pura do módulo. Devolve o motivo, sem repetir o que a pessoa escreveu. */
  regra?: (campos: Campos) => string | null;
  /** Rejeita edição baseada em versão antiga, mesmo que os campos vistos coincidam. */
  versaoExata?: boolean;
  /** Campos que nunca entram em recibo, diário, valor atual de conflito ou diagnóstico. */
  sigilosos?: readonly string[];
  /** Exige passe técnico conferido e travado na transação do comando. */
  passe?: ConfiguracaoDoPasse;
  /** Reserva a tentativa antes de conferir a credencial, pela mesma via da leitura privada. */
  tentativas?: ConfiguracaoDasTentativas;
  /** Exige a senha atual da conta; a tentativa é sempre limitada pelo titular. */
  confirmarSenhaDaConta?: { campo: string };
  /** Após gravar, pede um aviso genérico de segurança sem afetar a transação. */
  alertaDeSeguranca?: true;
  /** Revoga passes do recurso na mesma transação de uma troca de credencial. */
  invalidarPasses?: { grupo: string; campoRecurso: string };
  /** Em bytes, quando o corpo deste comando precisa passar do limite geral do pedido. */
  corpoMaximo?: number;
  /** O `corpoMaximo` só vale para o pedido que anuncia este comando no cabeçalho. */
  corpoPeloNome?: true;
};

/** Resultado da conferência do módulo contra o que está gravado, na mesma transação. */
export type Impedimento = { code: string; message: string } | { conflito: string };

/** Outro registro que muda junto: o comando de outro módulo, pelo caminho de todos. */
export interface ComandoJunto {
  comando: string;
  entityId: Id;
  observedVersion?: number;
  changes?: Alteracoes;
  /** O que o comando principal responde quando este não é aplicado. Sem ela, a resposta deste. */
  recusa?: { code: string; message: string };
}

/** Um registro que mudou por efeito de outro comando, e a versão em que ficou. */
export interface RegistroMudado {
  tipo: string;
  id: Id;
  versao: number;
}

/** Um registro que a gravação do comando mudou, conhecido só depois dela (ADR 0138). */
export interface EfeitoDaGravacao extends RegistroMudado {
  /** Lido da própria linha: outro que não o titular do comando desfaz tudo. */
  titular: string;
  /** Na criação, o identificador passa a usado. */
  mudanca: "criacao" | "alteracao" | "exclusao";
}

export type ComandoComImpedimento = Comando & {
  /**
   * Só na criação: o mesmo identificador, com o registro ainda ali, grava por cima dele, e o
   * impedimento recusa o que já se encerrou. Para o que um aparelho escreve sozinho e cuja
   * versão só se confere em outro comando. Identificador usado e sem registro responde que o
   * registro mudou, e não que o pedido está errado. Vindo de aplicativo de fora, a marca não vale.
   */
  regravavel?: true;
  /**
   * O que só um serviço de fora responde, ou uma conta demorada sem banco (ler um arquivo),
   * feito antes da transação do comando, sem nenhuma aberta, e entregue a `impedimento`, que
   * confere de novo o que o banco diz. Onde ninguém
   * perguntou, como num trabalho da fila, `impedimento` recebe `undefined` e tem de recusar.
   * `gravar` é uma transação curta à parte, para o que a resposta do serviço muda por si.
   */
  conferirAntes?(ler: Ler, gravar: Ler, id: Id, campos: Campos): Promise<unknown>;
  /** Na mesma transação, após validar os campos e verificar conflitos. Na exclusão, campos é vazio. */
  impedimento?(
    contexto: Contexto,
    id: Id,
    campos: Campos,
    conferido?: unknown,
  ): Promise<Impedimento | null>;
  /**
   * O que se pede já está feito, por este aparelho ou por outro: responde aplicado, na versão
   * atual, sem gravar e sem comparar o que a pessoa via. Só na edição.
   */
  jaCumprido?(atual: Registro, campos: Campos): boolean;
  /**
   * O registro não se junta por campo: só grava quem partiu da versão que está gravada, e os
   * valores vistos não são comparados. Só na edição.
   */
  semJuncao?: boolean;
  /**
   * O pedido não traz o que permita comparar com o que a pessoa viu: se o registro já não é o da
   * tela, é conflito. Só na edição.
   */
  exigeVersaoVista?(campos: Campos): boolean;
  /** Divergências que dependem da semântica do pedido, comparadas dentro da transação. */
  conflitosAdicionais?(
    atual: Registro,
    campos: Campos,
  ): readonly { field: string; current?: unknown }[];
  /** Outro comando antes de inserir, sob a mesma trava e transação. Só na criação. */
  juntoNaCriacao?(contexto: Contexto, id: Id, campos: Campos): Promise<ComandoJunto | null>;
  /** Outros registros criados no mesmo ato: entram no diário na mesma transação. */
  tambemMudamNaCriacao?(
    contexto: Contexto,
    id: Id,
    campos: Campos,
  ): Promise<readonly RegistroMudado[]>;
  /**
   * Um comando de outro registro, na mesma transação e antes de gravar este. Não sendo aplicado,
   * este é recusado e nada muda. Só na edição.
   */
  junto?(contexto: Contexto, id: Id, campos: Campos, atual: Registro): Promise<ComandoJunto | null>;
  /**
   * Os outros registros que a gravação muda sem comando próprio, lidos antes dela. Cada um entra
   * no diário, para quem guarda cópia os ler de novo. Só na edição.
   */
  tambemMudam?(contexto: Contexto, id: Id, campos: Campos): Promise<readonly RegistroMudado[]>;
  /**
   * Os outros registros que a gravação criou, mudou ou excluiu, quando só se sabe depois dela.
   * Roda na mesma transação, depois de gravar e antes de numerar o diário e fechar o recibo, com
   * o contador do titular já travado; na exclusão, campos é vazio. O serviço os põe no diário, nos
   * identificadores usados e na fila de quem acompanha: não os anote aqui (ADR 0138).
   */
  efeitosDepoisDeGravar?(
    contexto: Contexto,
    id: Id,
    campos: Campos,
  ): Promise<readonly EfeitoDaGravacao[]>;
};

export type Consulta<Entrada = unknown, Linhas = unknown> = AcessoDaOperacao & {
  /**
   * A entrada vem no corpo, por POST, e nunca no endereço: é o texto que a pessoa digitou, que
   * não pode parar em registro de acesso nem em histórico (ADR 0098).
   */
  entradaNoCorpo?: true;
  entrada: ZodType<Entrada>;
  /** Onde estão as linhas. */
  carregar(contexto: Contexto, entrada: Entrada): Promise<Linhas>;
  /** Leitura sem os efeitos opcionais quando a escrita está pausada. */
  carregarSemEfeito?(contexto: Contexto, entrada: Entrada): Promise<Linhas>;
  /** Com esta entrada a leitura abre outra transação: não vai no lote (ADR 0134). */
  sozinhaQuando?(entrada: Entrada): boolean;
  /** O que aparece. Nulo quer dizer que o registro pedido não existe para este titular. */
  montar(linhas: Linhas, entrada: Entrada): unknown;
  /**
   * Leitura na hora em um serviço de fora (MC12-02), no lugar de `carregar` e `montar`: roda sem
   * transação aberta e lê o banco só por `ler`. Nulo é item que não existe. `gravar` é uma
   * transação curta à parte, para o que a resposta do serviço muda por si. Ver `consultaDeFora`.
   */
  deFora?(
    ler: Ler,
    entrada: Entrada,
    contar: (quantos: number) => void,
    gravar: Ler,
  ): Promise<unknown>;
};

/** A consulta de fora não tem o que carregar numa transação, e quem tentar falha. */
export function consultaDeFora<Entrada>(
  declaracao: AcessoDaOperacao & {
    entrada: ZodType<Entrada>;
    deFora: NonNullable<Consulta<Entrada>["deFora"]>;
  },
): Consulta<Entrada, never> {
  return {
    ...declaracao,
    entradaNoCorpo: true,
    carregar: () => Promise.reject(new Error("consulta_de_fora_em_transacao")),
    montar: () => null,
  };
}

/** Como `consultaDeFora`, para a entrada que só leva identificadores e pode ir no endereço. */
export function consultaDeForaPeloEndereco<Entrada>(
  declaracao: Parameters<typeof consultaDeFora<Entrada>>[0],
): Consulta<Entrada, never> {
  const { entradaNoCorpo: _, ...consulta } = consultaDeFora(declaracao);
  return consulta;
}

export type CampoDaCopia = {
  rotulo: string;
  formato?: "instante" | "dia" | "arquivos" | "arquivo-da-copia";
  /** Protege texto pessoal se a leitura for copiada para uma planilha. */
  protegerPlanilha?: boolean;
} & (
  | { valores?: never; codigos?: never }
  | {
      valores: Readonly<Record<string, string>>;
      /** Códigos declarados pela regra do módulo, conferidos contra os rótulos. */
      codigos: readonly string[];
    }
);

export interface LeituraDaCopia {
  titulo: string;
  arquivo: string;
  campos: Readonly<Record<string, CampoDaCopia>>;
  omitir?: readonly string[];
}

/** Um tipo de registro da conta. Contagem e páginas usam o mesmo retrato da base. */
export interface ParteDosDadosDaConta<Linha extends object = object> {
  tipo: string;
  leitura?: LeituraDaCopia;
  contar(contexto: Contexto): Promise<number>;
  ler(
    contexto: Contexto,
    depois: string | null,
    limite: number,
  ): Promise<{ linhas: readonly Linha[]; depois: string | null }>;
}

/** Para uma projeção do módulo filtrada pelo titular, com identificador único dentro da conta. */
export function parteDaContaPorId<DB, TB extends keyof DB, Linha extends { id: string }>(
  tipo: string,
  consultar: (contexto: Contexto) => SelectQueryBuilder<DB, TB, Linha>,
  coluna = "id",
  opcoes: { data?: string; leitura?: LeituraDaCopia } = {},
): ParteDosDadosDaConta<Linha> {
  const id = sql.ref<string>(coluna);
  const data = opcoes.data ? sql.ref(opcoes.data) : null;
  return {
    tipo,
    ...(opcoes.leitura && { leitura: opcoes.leitura }),
    async contar(contexto) {
      const resultado = await consultar(contexto)
        .clearSelect()
        .clearOrderBy()
        .select((e) => e.fn.countAll<string>().as("total"))
        .executeTakeFirstOrThrow();
      const contagem = "total" in resultado ? Number(resultado.total) : NaN;
      if (!Number.isSafeInteger(contagem) || contagem < 0) throw new Error("Contagem inválida.");
      return contagem;
    },
    async ler(contexto, depois, limite) {
      if (!Number.isSafeInteger(limite + 1) || limite < 1) throw new Error("Limite inválido.");
      const base = consultar(contexto).clearOrderBy();
      let consulta = data ? base.orderBy(data).orderBy(id) : base.orderBy(id);
      if (depois !== null) {
        if (data) {
          // Releia a data do cursor no mesmo retrato para conservar a precisão do banco.
          const instante = base
            .clearSelect()
            .select(sql`${data}`.as("data"))
            .where(id, "=", depois);
          consulta = consulta.where(sql<boolean>`(${data}, ${id}) > ((${instante}), ${depois})`);
        } else consulta = consulta.where(id, ">", depois);
      }
      const linhas = await consulta.limit(limite + 1).execute();
      const haMais = linhas.length > limite;
      if (haMais) linhas.pop();
      return { linhas, depois: haMais ? (linhas.at(-1)?.id ?? null) : null };
    },
  };
}

export type DadosDaConta = {
  /**
   * Apaga tudo o que é do titular neste módulo, na exclusão da conta, com o papel dela. Repetir
   * não faz mal, e não fala com ninguém de fora.
   */
  excluirDoTitular(contexto: Contexto): Promise<void>;
} & (
  | {
      soNoAplicativo?: never;
      /** Quando declaradas, a exportação lê estas partes no lugar de materializar exportar. */
      partes?: readonly ParteDosDadosDaConta[];
      /** Tipos paginados que complementam a projeção legada de um módulo. */
      partesAdicionais?: readonly ParteDosDadosDaConta[];
      exportar(contexto: Contexto): Promise<unknown>;
      leitura?: Readonly<Record<string, LeituraDaCopia>>;
    }
  | {
      /** Os registros exigem desbloqueio próprio e ficam fora da exportação geral. */
      soNoAplicativo: true;
      motivoDaExclusao: string;
      leitura?: never;
      partes?: never;
      partesAdicionais?: never;
      exportar?: never;
    }
);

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
  /** O trabalho chama serviço de fora: a fila divide as vagas do módulo entre as pessoas. */
  dividePorPessoa?: boolean;
  /** Falso cancela, sem efeito. */
  permitido?(contexto: Contexto, alvo: Alvo): Promise<boolean>;
  preparar?(alvo: Alvo, ler: Ler): Promise<Preparado>;
  /**
   * Trava tomada antes da linha do trabalho, em toda transação que grava por ele. É de quem tem
   * comando que trava o contador do titular e depois a fila: na ordem inversa, os dois se esperam.
   */
  antesDaPosse?(contexto: Contexto): Promise<unknown>;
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
  /** Apaga o que venceu; registros retornados são anotados e avisam os módulos que os acompanham. */
  apagarAnteriores(
    contexto: Contexto,
    instante: Instante,
  ): Promise<void> | Promise<readonly RegistroMudado[]>;
}

/** Quanto dura a posse de um trabalho: de quando ela vence se sabe quando foi tomado. */
export const POSSE_DO_TRABALHO_MS = LIMITES.posseMs;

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
  /** Largura mínima da imagem já orientada, quando exigida pela finalidade. */
  larguraMinima?: number;
  /** Conferência adicional na transação de publicação. Falso só pode recusar a versão. */
  conferirPublicacao?(contexto: {
    banco: Transacao;
    titular: Id;
    objeto: Id;
    versao: Id;
  }): Promise<boolean>;
  /** Autoriza de uma só vez as imagens visíveis da mesma finalidade. Ausência não permite lote. */
  imagensVisiveis?(
    banco: Transacao,
    titular: Id,
    objetos: readonly Id[],
  ): Promise<ReadonlySet<string>>;
  /** A entrada que o módulo mantém para este objeto, quando a finalidade exige uma. */
  lerEntrada?(
    banco: Transacao,
    titular: Id,
    objeto: Id,
  ): Promise<{ nome: string; cancelada: boolean } | null>;
}

/** Os nomes referem-se a campos previamente validados da entrada ou do comando. */
export interface ConfiguracaoDoPasse {
  grupo: string;
  campoRecurso: string;
  campoGeracao: string;
  validadeSegundos: number;
}

export interface ConfiguracaoDasTentativas {
  grupo: string;
  via: string;
  campoRecurso: string;
  limite: number;
  esperaInicialSegundos: number;
  esperaMaximaSegundos: number;
}

/** O banco rejeita gravações mesmo que um módulo contorne a limitação de tipos. */
export type ContextoPrivado = Omit<Contexto, "banco"> & {
  banco: Pick<Transacao, "selectFrom">;
};

/** Leitura privada por POST, com reserva técnica opcional antes da conferência. */
export type OperacaoPrivada<Entrada = unknown> = AcessoDaOperacao & {
  entrada: ZodType<Entrada>;
  tentativas?: ConfiguracaoDasTentativas;
  passe?: ConfiguracaoDoPasse;
  /** Exige passe no corpo antes e depois da leitura, sem dar escrita ao módulo. */
  exigirPasse?: ConfiguracaoDoPasse & { campoAutorizacao: string };
  /** Usa o passe enviado no corpo para invalidar os passes daquele recurso. */
  bloquear?: ConfiguracaoDoPasse & { campoAutorizacao: string };
  /** Com tentativa ou passe, o sucesso exige { comprovada: true, dados }; recusa não concede passe. */
  executar(contexto: ContextoPrivado, entrada: Entrada): Promise<unknown>;
};

/** O que a busca mostra de um registro, lido na fonte na hora de mostrar. */
export interface ItemDaBusca {
  id: Id;
  titulo: string;
  /** Onde o trecho é procurado. Vazio quando só o título se procura. */
  texto: string;
  /** De onde é, como o caderno. Nulo quando não há. */
  origem: string | null;
  /** Campos classificados: valores em dinheiro nunca são pesquisados nem indexados. */
  campos?: readonly ({ tipo: "texto"; valor: string } | { tipo: "dinheiro"; valor: number })[];
  /** Desempata a ordem: o mudado há menos tempo vem antes. */
  mudadoEm: Instante;
  /** Documento que contém a fala encontrada. */
  documento?: Id;
  /** Endereço validado da origem de um vínculo externo. */
  endereco?: string;
  /** Mês civil para localizar um lançamento. */
  periodo?: string;
}

/** Um tipo de registro que se pode achar. A busca não conhece quem o declara (ADR 0098). */
export type FonteDeBusca = AcessoDaOperacao & {
  /** O tipo do registro, o mesmo dos comandos que o mudam. */
  tipo: string;
  /** O nome do grupo na tela. */
  grupo: string;
  /** A posição do grupo entre os outros. */
  ordem: number;
  /** A tela e o parâmetro do endereço que abrem o registro. */
  destino: { tela: string; parametro: string };
  /** Só o que existe agora para o titular. O que saiu não volta. */
  ler(contexto: Contexto, ids: readonly Id[]): Promise<readonly ItemDaBusca[]>;
  /** Identificadores que existem, depois de `depois`, em ordem: é por onde o índice se monta. */
  listar(contexto: Contexto, depois: Id | null, limite: number): Promise<readonly Id[]>;
  /** Áreas necessárias para abrir o resultado, além da área que declara a fonte. */
  requerModulos?: readonly string[];
  /** Tipo do comando que modifica a origem, se tiver nome diferente do tipo de busca. */
  acompanhaTipo?: string;
  /** Fonte com índice próprio, mantido pela transação da origem. */
  candidatos?(
    contexto: Contexto,
    termos: readonly string[],
    limite: number,
  ): Promise<readonly Id[]>;
  /** Quantos registros por vez na montagem do índice. Menos, para os de texto grande. */
  porPagina?: number;
};

/** De onde é um registro de outro módulo, como o projeto de uma tarefa. */
export interface OrigemDaBusca {
  /** Ausente, vale para registro de qualquer tipo. */
  tipo?: string;
  ler(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<Id, string>>;
}

/** O que aparece de um registro ligado. O endereço é o caminho do original nas telas. */
export type RegistroVinculado =
  | { titulo: string; situacao: string | null; destino: string }
  /** `orientacao` diz o que a pessoa pode fazer para voltar a alcançar o original. */
  | {
      indisponivel: "excluido" | "sem_acesso";
      orientacao?: string;
      /** A origem não respondeu a tempo: não se sabe se ele ainda está lá. */
      semResposta?: true;
    };

/**
 * Um tipo de registro que pode ser ligado a outro, como a um projeto (ADR 0099). Quem liga guarda
 * só o tipo e o identificador, e lê o resto por aqui. Toda leitura filtra por `titular`.
 */
export interface TipoVinculavel {
  /** Gravado no vínculo: não muda depois. */
  tipo: string;
  /** No plural, para o grupo e para a escolha. */
  titulo: string;
  /** Nome de um ícone do design. */
  icone: string;
  /** Os que o titular pode ligar agora, do mais recente para o mais antigo. */
  listar(
    contexto: Contexto,
    limite: number,
  ): Promise<readonly { id: Id; titulo: string; situacao: string | null }[]>;
  /** Dos pedidos, o que este titular ainda enxerga. O que faltar foi apagado de vez. */
  ler(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<Id, RegistroVinculado>>;
  /**
   * Para o registro que mora num serviço de fora. `ler` e `listar` respondem pelo que o banco diz,
   * sem chamar ninguém, e isto pergunta o resto à origem, sem transação aberta e com um prazo para
   * o conjunto: quem não respondeu a tempo sai sem acesso.
   */
  lerNaOrigem?(
    ler: Ler,
    gravar: Ler,
    ids: readonly Id[],
  ): Promise<ReadonlyMap<Id, RegistroVinculado>>;
}

/** Uma consulta que o módulo deixa um agente de fora fazer (MC26-01). O Cofre não declara. */
export interface FerramentaDeAgente {
  /** O nome no MCP: letras, números e sublinhado. */
  nome: string;
  /** Em linguagem de gente: o agente lê para decidir quando chamar. */
  descricao: string;
  /** Uma consulta deste módulo, delegável: a entrada e a capacidade são as dela. */
  consulta: string;
  /** Quando o agente pede menos do que a consulta aceita: vale esta, que só leva textos. */
  entrada?: ZodType;
}

export interface ModuloNoServidor {
  id: string;
  /** O que a pessoa autorizou outro aplicativo a fazer, em linguagem de gente. */
  rotulosDeCapacidade?: Readonly<Record<string, string>>;
  /** O interruptor de operação não o alcança: conta e cópia dos dados (ADR 0076). */
  nuncaDesliga?: true;
  /** As consultas dele só vão sozinhas: nunca no lote (ADR 0134). */
  foraDoLote?: true;
  /** Sem declaração, a pessoa não consegue desativar o módulo. */
  desativacao?: Desativacao;
  /** Se faltar, segue o acesso usual. Se recusar o titular, suas operações ficam invisíveis. */
  liberado?(titular: Id): boolean;
  /**
   * O que este módulo prende a registros de outro e sai antes deles, na mesma transação em que o
   * dono os apaga pelo prazo, e com o mesmo corte. A chave é o módulo dono. O banco não tem
   * cascata, e a saída é anotada no diário.
   */
  antesDeApagar?: Readonly<Record<string, Excluidos["apagarAnteriores"]>>;
  finalidadesDeArquivo?: Readonly<Record<string, FinalidadeDeArquivo>>;
  /** Os registros deste módulo que podem ser ligados a um projeto. O Cofre nunca declara. */
  vinculaveis?: readonly TipoVinculavel[];
  /**
   * Se a pessoa ligou algo deste módulo a um registro de outro, como um projeto ou um lembrete a
   * uma tarefa. Quem vai desfazer sozinho o que criou pergunta antes (ADR 0126).
   */
  ligadoA?(contexto: Contexto, tipo: string, id: Id): Promise<boolean>;
  comandos: Record<string, Comando>;
  // biome-ignore lint/suspicious/noExplicitAny: cada operação valida a própria entrada.
  privadas?: Record<string, OperacaoPrivada<any>>;
  // biome-ignore lint/suspicious/noExplicitAny: cada consulta tem os próprios tipos.
  consultas: Record<string, Consulta<any, any>>;
  /** Projeções para a cópia: cada vista filtra pelo titular e expõe owner_id, id, version e fields. */
  copia?: readonly { tipo: string; consulta: string; vista: string }[];
  /** Tipos de registro cuja mudança grava um trabalho para este módulo, na mesma transação. */
  acompanha?: readonly string[];
  /** Executa os trabalhos gravados para este módulo. */
  trabalho?: Trabalho;
  ferramentas?: readonly FerramentaDeAgente[];
  /** As perguntas que este módulo pode responder; o Cofre não declara fontes. */
  perguntas?: readonly FonteDePergunta[];
  /** O que o assistente pode propor aqui. O Cofre não declara. */
  acoes?: readonly AcaoProponivel[];
  /** O que a pessoa pode autorizar a acontecer sozinho aqui (ADR 0126). O Cofre não declara. */
  regras?: readonly ModeloDeRegra[];
  /** O que a pessoa pode achar deste módulo pela busca. O Cofre não declara. */
  busca?: {
    fontes?: readonly FonteDeBusca[];
    origens?: readonly OrigemDaBusca[];
    /** Tipos fora da busca; o nome opcional aparece para a pessoa se a área estiver ativa. */
    recusados?: readonly { tipo: string; motivo: string; nome?: string }[];
  };
  excluidos?: Excluidos;
  /** Obrigatório: cada tabela do módulo, coluna por coluna. Sem ele, não compila. */
  inventario: readonly DeclaracaoDeTabela[];
  /** Obrigatório: módulo que guarda dado e não sabe exportar e excluir não compila. */
  dadosDaConta: DadosDaConta;
  /** O que precisa acontecer fora do serviço antes de os dados saírem. */
  revogacoes?: {
    /** Os tipos de trabalho do módulo que a fila continua atendendo na conta em exclusão. */
    trabalhos: readonly string[];
    /**
     * Planeja o que falta, sem falar com ninguém de fora. Verdadeiro quando não há mais o que
     * esperar. Repetir não faz mal.
     */
    preparar(contexto: Contexto): Promise<boolean>;
  };
}

/**
 * O que a pessoa pode fazer com o módulo em Ajustes (MC04-03, ADR 0095). Ocultar é só do menu;
 * desativar para comandos, trabalhos, blocos, avisos e conexões. Ler e exportar continuam.
 */
export type Desativacao =
  | {
      desativavel: false;
      motivo: string;
      /** Parte do serviço que não é área do produto: nem aparece na lista dos Ajustes. */
      foraDaLista?: true;
    }
  | {
      desativavel: true;
      /** O que acontece antes de desativar, como trancar. */
      antes?: string;
      /** O que a tela mostra antes de confirmar. Lista vazia: nada daquele tipo. */
      para: {
        conexoes: readonly string[];
        avisos: readonly string[];
        trabalhos: readonly string[];
      };
      /** Na transação que desativa, depois de a fila do módulo ser cancelada. */
      pausar(contexto: Contexto): Promise<void>;
      /** Na transação que reativa. */
      retomar(contexto: Contexto): Promise<void>;
      /** Trabalho que segue desativado: limpeza do que já saiu e o que a exclusão da conta pede. */
      segue?(contexto: Pick<Contexto, "banco" | "titular">, alvo: Alvo): Promise<boolean>;
    };

/** Uma resposta pronta traz apenas dados necessários e referências para registros lidos. */
export type FonteDePergunta = AcessoDaOperacao & {
  tipo: string;
  titulo: string;
  ler(contexto: Contexto): Promise<{
    total: number;
    registros: readonly {
      id: Id;
      titulo: string;
      destino: string;
      hora: string | null;
      atrasada?: boolean;
      /** O nome de onde o registro vem, quando não é do próprio módulo. */
      origem?: string;
    }[];
  }>;
};

export type RiscoDaAcao = "reversivel" | "externa" | "financeira";

/**
 * Dinheiro vai em `centavos`, para a tela poder formatar; nunca dentro de um texto. Com os valores
 * ocultos, o número não sai do serviço: o campo diz `oculto`, e sem vê-lo não se confirma.
 */
export type CampoDaProposta = { rotulo: string } & (
  | { texto: string; dia?: never; centavos?: never; oculto?: never }
  | { dia: string; texto?: never; centavos?: never; oculto?: never }
  | { centavos: number; texto?: never; dia?: never; oculto?: never }
  | { oculto: true; texto?: never; dia?: never; centavos?: never }
);

/** Como a proposta se mostra antes de confirmar. Quem escreve é o módulo, nunca quem propõe. */
export interface ResumoDaProposta {
  titulo: string;
  destino: string;
  consequencia: string;
  campos: readonly CampoDaProposta[];
  /** O registro de que a proposta fala, com ligação para ele. */
  fonte?: { titulo: string; destino: string };
}

export type ConferenciaDaProposta =
  /** `chave` é igual para o mesmo pedido: a repetição avisa que já existe. */
  | { resumo: ResumoDaProposta; chave: string; recusa?: never }
  | { recusa: { code: string; message: string }; resumo?: never; chave?: never };

/**
 * O que o assistente e os agentes podem propor em um módulo (ADR 0127). Nada daqui executa sem o
 * clique da pessoa, e o que executa é o mesmo comando da tela.
 */
export interface AcaoProponivel {
  /** Como "tarefas.criar". */
  nome: string;
  risco: RiscoDaAcao;
  /** O que um agente de fora precisa ter para propor. Ausente: só o assistente propõe. */
  capacidadeDeAgente?: string;
  /** Uma frase para quem escolhe a ação: o modelo ou o agente. */
  descricao: string;
  /** Objeto fechado: campo que sobra é recusado. */
  entrada: ZodType<Record<string, unknown>>;
  /** Os registros que a entrada cita, para conferir que foram consultados. */
  registros?(entrada: Record<string, unknown>): readonly Id[];
  /**
   * O estado de agora, ou por que a ação não cabe. Lido de novo na confirmação. `revelar`: a pessoa
   * pediu para ver o que está oculto.
   */
  conferir(
    contexto: Contexto,
    entrada: Record<string, unknown>,
    opcoes?: { revelar?: boolean },
  ): Promise<ConferenciaDaProposta>;
  /**
   * O comando da tela. `id` é o do registro a criar; na externa, o da operação que a janela de
   * confirmação vai mostrar (ADR 0020).
   */
  comando(contexto: Contexto, id: Id, entrada: Record<string, unknown>): Promise<ComandoJunto>;
  /** Só a pessoal e reversível: tira o que a proposta criou, se ninguém mexeu. */
  desfazer?(id: Id): ComandoJunto;
}

/** O que um módulo precisa para criar e desfazer sem sessão, avisando quem acompanha. */
export interface MeiosDaRegra {
  seguidores(): readonly Pick<ModuloNoServidor, "id" | "acompanha" | "ligadoA">[];
  novoId(): Id;
}

export interface CandidatoDaRegra {
  /** O mesmo item dá sempre a mesma chave: processar de novo não cria outro. */
  chave: Id;
  titulo: string;
  /** O registro da fonte de onde saiu, como a reunião. */
  origem: Id;
  quando: string;
  /** Já virou registro, pela pessoa ou por uma regra. */
  feito: boolean;
}

/** As escolhas que o formulário da regra oferece. */
export interface FormularioDaRegra {
  calendarios: readonly { id: Id; nome: string }[];
  /** Ações que a pessoa já confirmou e de que dá para partir. */
  exemplos: readonly { titulo: string; escopo: Record<string, unknown> }[];
}

/**
 * Um modelo de regra pessoal (ADR 0126). O módulo dono diz o que a regra lê, o que cria e como
 * se desfaz; quem guarda a regra, conta o limite e pausa é o Assistente. Só registro pessoal e
 * reversível.
 */
export interface ModeloDeRegra {
  /** Como "reunioes.promessas". */
  nome: string;
  titulo: string;
  descricao: string;
  risco: RiscoDaAcao;
  /** A fonte que a IA lê para a regra: sem a autorização dela, a regra suspende. */
  fonte: string;
  /** Os módulos que precisam estar ligados para a regra agir. */
  modulos: readonly string[];
  /** Objeto fechado: campo que sobra é recusado. */
  escopo: ZodType<Record<string, unknown>>;
  /** Por que este escopo não vale para este titular, ou nada. */
  conferir(
    contexto: Contexto,
    escopo: Record<string, unknown>,
  ): Promise<{ code: string; message: string } | null>;
  formulario(contexto: Contexto): Promise<FormularioDaRegra>;
  /** O escopo em uma frase, para a lista. */
  resumir(contexto: Contexto, escopo: Record<string, unknown>): Promise<string>;
  /** Se este registro, recém-chegado, cabe no escopo. */
  interessa(contexto: Contexto, escopo: Record<string, unknown>, origem: Id): Promise<boolean>;
  /**
   * Os trechos do registro que valem para este escopo, como as falas da própria pessoa. Só eles
   * vão à IA; sem nenhum, nada é pedido nem pago.
   */
  trechosDoEscopo(
    contexto: Contexto,
    escopo: Record<string, unknown>,
    origem: Id,
  ): Promise<readonly string[]>;
  /** Pede a análise paga destes trechos, se ela ainda não existe. */
  analisar(
    contexto: Contexto,
    origem: Id,
    centavos: number,
    novoId: () => Id,
    trechos: readonly string[],
  ): Promise<void>;
  /** O nome de cada item, lido na hora: o histórico da regra não guarda texto da fonte. */
  titulos(contexto: Contexto, chaves: readonly Id[]): Promise<ReadonlyMap<Id, string>>;
  candidatos(
    contexto: Contexto,
    escopo: Record<string, unknown>,
    filtro: { origem: Id } | { desde: string },
  ): Promise<readonly CandidatoDaRegra[]>;
  /** Quantos registros do escopo, desde então, ainda não foram analisados. */
  semAnalise(contexto: Contexto, escopo: Record<string, unknown>, desde: string): Promise<number>;
  executar(
    contexto: Contexto,
    chave: Id,
    meios: MeiosDaRegra,
  ): Promise<{ registro: Id; versao: number } | { recusa: { code: string; message: string } }>;
  /**
   * Tira só o que continua como nasceu. `versao` é a que `executar` devolveu: vale quando a fonte
   * já não diz o que foi decidido.
   */
  desfazer(
    contexto: Contexto,
    chave: Id,
    meios: MeiosDaRegra,
    versao: number | null,
  ): Promise<{ feito: true } | { recusa: { code: string; message: string } }>;
}

/** O registro do produto: todo módulo diz o que a pessoa pode fazer com ele. */
export type ModuloDeclarado = ModuloNoServidor & { desativacao: Desativacao };

/** Para o módulo que não tem nada a parar nem a retomar além dos comandos e dos blocos. */
export const SEM_PENDENCIAS = async () => {};

/**
 * O módulo que, além dos comandos e dos blocos, não tem conexão, aviso nem trabalho próprio a
 * parar: a tela só diz isso, e reativar não precisa retomar nada.
 */
export const SO_COMANDOS_E_BLOCOS = {
  desativavel: true,
  para: { conexoes: [], avisos: [], trabalhos: [] },
  pausar: SEM_PENDENCIAS,
  retomar: SEM_PENDENCIAS,
} satisfies Desativacao;

/** Devolve à fila o que a desativação do módulo cancelou e a limpeza ainda não apagou. */
export async function reabrirCancelados({ banco, titular }: Contexto, modulo: string) {
  await sql`
    UPDATE jobs SET status = 'pending', attempts = 0, finished_at = NULL, version = version + 1,
      error_type = NULL, error_code = NULL
     WHERE owner_id = ${titular} AND kind = ${modulo}
       AND status = 'canceled' AND error_code = 'modulo_desativado'
  `.execute(banco);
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
  ): Promise<{
    fuso: Fuso;
    aceitos?: Readonly<Record<string, number>>;
    cadastro?: Instante;
  } | null>;
}

/** Desvincula objetos privados da finalidade, deixando os gatilhos agendarem suas chaves. */
export async function apagarObjetosPrivados(
  { banco, titular }: Pick<Contexto, "banco" | "titular">,
  ids: readonly string[],
  finalidade: string,
) {
  if (!ids.length) return;
  const alvos = sql`SELECT id FROM stored_objects WHERE owner_id = ${titular}
    AND purpose = ${finalidade} AND id = ANY(${ids}::uuid[])`;
  await sql`UPDATE stored_objects SET current_key = NULL, current_version_id = NULL, current_sequence = NULL
    WHERE owner_id = ${titular} AND id IN (${alvos})`.execute(banco);
  await sql`DELETE FROM stored_versions WHERE owner_id = ${titular} AND object_id IN (${alvos})`.execute(
    banco,
  );
  await sql`DELETE FROM stored_keys WHERE owner_id = ${titular} AND object_id IN (${alvos})`.execute(
    banco,
  );
  await sql`DELETE FROM stored_objects WHERE owner_id = ${titular} AND id IN (${alvos})`.execute(
    banco,
  );
}
