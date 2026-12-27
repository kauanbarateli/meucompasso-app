import type { Id } from "@app/base/identificadores";
import type { ProvedorDeIa } from "@app/conectores/ia";
import type { Contexto } from "@app/servidor/modulo";
import type { FonteDoModulo } from "../dominio.ts";

export type FonteRegistrada = FonteDoModulo & {
  titulo: string;
  dados: string;
  ler?(contexto: Contexto, registros: readonly Id[]): Promise<string | readonly string[] | null>;
};

export interface ContaRegistrada {
  servico: string;
  permissao: string;
  dados: string;
  /** Cruza titular, conexão e os identificadores pedidos na consulta dos registros. */
  ler(contexto: Contexto, fonte: { conexao: Id; registros: readonly Id[] }): Promise<string | null>;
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
