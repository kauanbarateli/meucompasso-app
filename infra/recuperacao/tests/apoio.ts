/**
 * O ambiente da suíte: bases no contêiner desta cópia, fazendo de origem e de destino, com
 * duas contas e as tarefas delas gravadas pelo caminho dos comandos.
 */
import { randomBytes } from "node:crypto";
import type { BancoLocal } from "../../../packages/testes/banco-local.ts";
import { conteiner } from "../../banco/conteiner.ts";
import { conectar } from "../../banco/local.ts";
import { semear } from "../../banco/sementes.ts";
import { ACESSOS_DESCARTADOS_NA_RESTAURACAO, MUDADAS_NA_RESTAURACAO } from "../catalogo.ts";
import type { Resumo } from "../resumo.ts";
import { type Servidor, servidorEmConteiner } from "../servidor.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";
import { aparelho, entrar, sql } from "../sinteticos.ts";

/**
 * Para os casos lentos por natureza: cada um faz várias cópias e voltas, e cada uma restaura a
 * base inteira com `pg_restore`. Sozinhos levam de 4 a 7 s; na máquina do GitHub, com outros
 * arquivos ao mesmo tempo, passam dos 20 s do prazo geral.
 */
export const VARIAS_VOLTAS = 60_000;

export type Cenario = Awaited<ReturnType<typeof criarCenario>>;

export async function criarCenario(modelo: BancoLocal) {
  const docker = conteiner();
  const id = docker.composicao("ps", "--quiet", "banco").trim();
  const bases: string[] = [];
  const baseNova = () => {
    const nome = `recuperacao_${randomBytes(6).toString("hex")}`;
    bases.push(nome);
    return nome;
  };
  const servidor = (base: string): Servidor => servidorEmConteiner({ ...modelo, banco: base }, id);
  const admin = await conectar(modelo, modelo.usuario, "postgres");

  return {
    baseNova,
    servidor,
    /** A base como o serviço a usa. */
    servico: (base: string): BancoLocal => ({ ...modelo, banco: base, usuario: "app_service" }),
    /** O armazenamento de arquivos sintético, um para a suíte. */
    arquivos: criarArmazenamentoSimulado(),
    /**
     * Uma origem migrada, com a captura ligada e as contas sintéticas A e B. Com `de`, é a cópia
     * de uma origem já preparada, em que ninguém está ligado.
     */
    async origem(opcoes: { semear?: boolean; de?: string } = {}) {
      const base = baseNova();
      const molde = opcoes.de ?? modelo.banco;
      await admin.query(`CREATE DATABASE ${base} TEMPLATE ${molde} OWNER app_migrator`);
      if (opcoes.semear !== false && !opcoes.de) {
        await semear({ ...modelo, banco: base, usuario: "app_service" });
      }
      return { base, servidor: servidor(base) };
    },
    sql: <T = Record<string, unknown>>(base: string, texto: string, valores: unknown[] = []) =>
      sql<T>(servidor(base), texto, valores),
    aparelho: (base: string, titular: string) => aparelho(servidor(base), titular),
    conectarComoServico: (base: string) => conectar(modelo, "app_service", base),
    entrar: (base: string, email: string) => entrar({ ...modelo, banco: base }, email),
    async fechar() {
      for (const base of bases) await admin.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
      await admin.end();
    },
  };
}

/**
 * Sessões, tokens e códigos não voltam, e a época do diário muda: ficam fora da comparação, e há
 * teste só para eles.
 */
export function semAcessos(resumo: Resumo) {
  return Object.fromEntries(
    Object.entries(resumo).filter(
      ([tabela]) =>
        !ACESSOS_DESCARTADOS_NA_RESTAURACAO.includes(tabela) &&
        !MUDADAS_NA_RESTAURACAO.includes(tabela),
    ),
  );
}
