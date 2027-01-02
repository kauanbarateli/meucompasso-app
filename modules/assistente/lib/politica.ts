import type { Id } from "@app/base/identificadores";
import type { ProvedorDeIa } from "@app/conectores/ia";
import type { AcessoDaOperacao, Contexto } from "@app/servidor/modulo";
import type { FonteDoModulo } from "../dominio.ts";

export type ResultadoDaProcura = readonly Id[] | { registros: readonly Id[]; parcial: boolean };

export type FonteRegistrada = FonteDoModulo & {
  titulo: string;
  dados: string;
  /** Capacidade da sessão exigida antes de descobrir ou ler conteúdo livre. */
  acesso?: AcessoDaOperacao;
  ler?(
    contexto: Contexto,
    registros: readonly Id[],
    pergunta?: string,
  ): Promise<string | readonly string[] | null>;
  /** Só é chamado depois de conferir a autorização desta fonte. */
  procurar?(contexto: Contexto, pergunta: string): Promise<ResultadoDaProcura>;
  referenciar?(
    contexto: Contexto,
    registro: Id,
  ): Promise<{ titulo: string; destino: string } | null>;
};

export interface ContaRegistrada {
  servico: string;
  /** Módulo que controla a conexão para a pergunta livre. */
  modulo?: string;
  permissao: string;
  dados: string;
  acesso?: AcessoDaOperacao;
  /** Cruza titular, conexão e os identificadores pedidos na consulta dos registros. */
  ler(contexto: Contexto, fonte: { conexao: Id; registros: readonly Id[] }): Promise<string | null>;
  procurar?(
    contexto: Contexto,
    fonte: { conexao: Id; pergunta: string },
  ): Promise<ResultadoDaProcura>;
  referenciar?(
    contexto: Contexto,
    fonte: { conexao: Id; registro: Id },
  ): Promise<{ titulo: string; destino: string } | null>;
}

export interface ConfiguracaoDaIa {
  fornecedor: string;
  retencao: string;
  /** Muda ao mudar fornecedor, retenção, finalidade ou categorias de dados. */
  politica: string;
  tetoEmCentavos: number | null;
  provedor: ProvedorDeIa;
  prazoMs?: number;
}

export interface PoliticaDaIa {
  fontes: readonly FonteRegistrada[];
  conexoes: readonly ContaRegistrada[];
  configuracao?: ConfiguracaoDaIa;
}
