/**
 * O que o ensaio inventa: as versões B e C e a configuração dos dois ambientes. Cada versão é
 * uma mudança completa, como a de verdade: a coluna nova entra no inventário e na cópia da
 * conta, senão a própria verificação a recusa antes de chegar ao banco.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface VersaoDoEnsaio {
  migracao: string;
  sql: string;
  coluna: string;
  classe: "texto" | "tecnico";
  rotulo: string;
  /** O pedaço do `select` da cópia da conta que lê a coluna. */
  leitura: string;
}

export const VERSOES_DO_ENSAIO: Record<"b" | "c", VersaoDoEnsaio> = {
  b: {
    migracao: "202701010000_cor_da_tarefa.sql",
    sql: "ALTER TABLE tasks ADD COLUMN color text;\n",
    coluna: "color",
    classe: "texto",
    rotulo: "Cor",
    leitura: 'sql<string | null>`color`.as("color"),',
  },
  // Passa na recusa e nos testes, e quebra onde há o dado que o ensaio semeou.
  c: {
    migracao: "202701020000_posicao_da_tarefa.sql",
    sql: "ALTER TABLE tasks ADD COLUMN position integer;\nUPDATE tasks SET position = title::integer WHERE title = 'Enviar proposta';\n",
    coluna: "position",
    classe: "tecnico",
    rotulo: "Posição",
    leitura: 'sql<number | null>`tasks.position`.as("position"),',
  },
};

/** Entra logo depois de um trecho que existe uma vez só. Mudou o código, o ensaio para aqui. */
function depoisDe(arquivo: string, trecho: string, linha: string) {
  const partes = readFileSync(arquivo, "utf8").split(trecho);
  if (partes.length !== 2) {
    throw new Error(`O ensaio não achou onde declarar a coluna em ${arquivo}: ${trecho.trim()}`);
  }
  writeFileSync(arquivo, partes.join(`${trecho}${linha}\n`));
}

export function versaoDoEnsaio(repositorio: string, versao: VersaoDoEnsaio) {
  const { migracao, sql, coluna, classe, rotulo, leitura } = versao;
  writeFileSync(join(repositorio, "infra/banco/migracoes", migracao), sql);
  const modulo = join(repositorio, "modules/tarefas");
  depoisDe(
    join(modulo, "lib/inventario.ts"),
    'tabela: "public.tasks",\n    colunas: {\n',
    `      ${coluna}: "${classe}",`,
  );
  const servidor = join(modulo, "servidor.ts");
  depoisDe(servidor, 'tarefasDoTitular(contexto, "todas").select([\n', `    ${leitura}`);
  depoisDe(
    servidor,
    'title: { rotulo: "Título" },\n',
    `        ${coluna}: { rotulo: "${rotulo}" },`,
  );
}

/** O que não é sorteado. Vazio é o que o GitHub entrega de um segredo que ninguém gravou. */
export const configuracaoDoEnsaio = (nome: "ensaio" | "producao") => ({
  // Inventados. O fluxo de publicação os pede, e o ensaio segue o fluxo.
  RESPONSAVEL_PELOS_DADOS: "Quem responde no ensaio",
  CONTATO_PARA_DADOS: "contato@exemplo.invalid",
  CADASTRO_ABERTO: "nao",
  CADASTRO_SO_PARA: "0".repeat(64),
  CABECALHO_DE_REDE: "x-forwarded-for",
  AGENDADOR: nome === "ensaio" ? "desligado" : "",
  // Desligada: o ensaio não fala com a Open Library.
  BUSCA_DE_CAPAS: "",
  OPEN_LIBRARY_CONTATO: "",
});
