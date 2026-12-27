/** O inventário inteiro: o que cada módulo declara, o do serviço e o da própria base. */
import { inventarioDasOperacoes, inventarioDoServico } from "@app/servidor/inventario";
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";
import { MODULOS } from "./montagem.ts";

/** A tabela que o migrador cria em `infra/banco`, que o aplicativo não importa. */
const DA_BASE: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "migrations.applied",
    colunas: { name: "tecnico", checksum: "tecnico", applied_at: "tecnico" },
    semDadoPessoal: "Quais mudanças de estrutura do banco já foram aplicadas.",
  },
];

export const INVENTARIO: readonly DeclaracaoDeTabela[] = [
  ...MODULOS.flatMap((modulo) => modulo.inventario),
  ...inventarioDoServico,
  // Sai quando o módulo das operações for montado, com o primeiro conector que grava: até lá a
  // tabela fica vazia. Se ficar, o teste do catálogo acusa a tabela declarada duas vezes.
  ...inventarioDasOperacoes,
  ...DA_BASE,
];

export interface TabelaDoCatalogo {
  tabela: string;
  colunas: string[];
}

/** O que não bate entre o declarado e o que existe no banco. Vazio quer dizer que bate. */
export function diferencas(
  inventario: readonly DeclaracaoDeTabela[],
  catalogo: readonly TabelaDoCatalogo[],
): string[] {
  const achados: string[] = [];
  const declaradas = new Map<string, DeclaracaoDeTabela>();
  for (const declaracao of inventario) {
    if (declaradas.has(declaracao.tabela)) {
      achados.push(`${declaracao.tabela}: declarada duas vezes`);
    }
    declaradas.set(declaracao.tabela, declaracao);
  }
  for (const { tabela, colunas } of catalogo) {
    const declaracao = declaradas.get(tabela);
    if (!declaracao) {
      achados.push(`${tabela}: sem declaração`);
      continue;
    }
    for (const coluna of colunas) {
      if (!Object.hasOwn(declaracao.colunas, coluna)) {
        achados.push(`${tabela}.${coluna}: coluna sem declaração`);
      }
    }
    for (const coluna of Object.keys(declaracao.colunas)) {
      if (!colunas.includes(coluna)) {
        achados.push(`${tabela}.${coluna}: coluna declarada e não existe`);
      }
    }
  }
  const existentes = new Set(catalogo.map((linha) => linha.tabela));
  for (const tabela of declaradas.keys()) {
    if (!existentes.has(tabela)) achados.push(`${tabela}: declarada e não existe`);
  }
  return achados;
}
