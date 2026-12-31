/**
 * Recusa migração que não é só aditiva, com o arquivo e a linha. É um aviso cedo: quem prova a
 * compatibilidade são os testes da versão anterior rodando no esquema novo.
 *
 * O corpo de função e de procedimento não é lido: cada um sai pelo nome, para alguém revisar.
 *
 * `node infra/publicacao/migracoes.ts [pasta]`
 */
import { createHash } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { julgar, type Recusa } from "./lib/regras-de-migracao.ts";
import { type Comando, lerComandos } from "./lib/sql.ts";

export type { Recusa };

export interface RecusaEmArquivo extends Recusa {
  arquivo: string;
}

const PASTA = fileURLToPath(new URL("../banco/migracoes/", import.meta.url));

export const recusasDaMigracao = (texto: string): Recusa[] => julgar(lerComandos(texto));

export interface Funcao {
  tipo: "função" | "procedimento";
  nome: string;
  linha: number;
}

function funcoesDoComando(comando: Comando): Funcao[] {
  const solta = (i: number, texto: string) =>
    comando[i]?.citada === false && comando[i]?.texto === texto;
  return comando.flatMap(({ linha }, i) => {
    if (!solta(i, "create")) return [];
    let j = i + (solta(i + 1, "or") && solta(i + 2, "replace") ? 3 : 1);
    const tipo = solta(j, "function") ? "função" : solta(j, "procedure") ? "procedimento" : null;
    if (!tipo) return [];
    const partes: string[] = [];
    for (j += 1; comando[j] && !solta(j, "("); j += 1) partes.push(comando[j]?.texto as string);
    return [{ tipo, nome: partes.join(""), linha }];
  });
}

/** Cada função ou procedimento que o texto cria ou troca. */
export const funcoesDaMigracao = (texto: string): Funcao[] =>
  lerComandos(texto).flatMap(funcoesDoComando);

interface Aceitas {
  /** Arquivos aceitos apesar da regra. Vale pelo nome e pelo conteúdo exato, juntos. */
  conteudo: { arquivo: string; sha256: string }[];
  /** Os arquivos que podem dividir o horário: exatamente esses. */
  horarioRepetido: { arquivos: string[] }[];
}

const aceitas = (): Aceitas =>
  JSON.parse(readFileSync(new URL("./migracoes-aceitas.json", import.meta.url), "utf8"));

/**
 * O horário é o que ordena a aplicação. Dois iguais dizem que alguém não viu o arquivo do outro.
 */
function horariosRepetidos(todos: string[], exceto: Aceitas["horarioRepetido"]): RecusaEmArquivo[] {
  return todos.flatMap((arquivo, i) => {
    const anterior = todos.slice(0, i).find((outro) => outro.slice(0, 12) === arquivo.slice(0, 12));
    const juntos = todos.filter((outro) => outro.slice(0, 12) === arquivo.slice(0, 12));
    const excecao = exceto.some(({ arquivos }) => juntos.every((nome) => arquivos.includes(nome)));
    if (!anterior || excecao) return [];
    return [{ arquivo, linha: 0, motivo: `repete o horário de ${anterior}` }];
  });
}

/** O que dizer a quem foi recusado. */
export const DUAS_ETAPAS =
  "Regra nova em tabela que já existe vai em duas etapas: um arquivo a cria com NOT VALID, " +
  "outro roda o VALIDATE, como em 202612260405_posse_arquivos.sql e " +
  "202612260406_validar_posse.sql.";

/**
 * Julga os arquivos pedidos, ou a pasta inteira. O horário é comparado com a pasta toda. Com a
 * lista fechada, nenhuma exceção vale.
 */
export function conferirMigracoes(
  pasta = PASTA,
  arquivos?: string[],
  { listaFechada = false } = {},
): RecusaEmArquivo[] {
  const { conteudo, horarioRepetido } = listaFechada
    ? { conteudo: [], horarioRepetido: [] }
    : aceitas();
  const aceitos = new Set(conteudo.map(({ arquivo, sha256 }) => `${arquivo} ${sha256}`));
  const todos = readdirSync(pasta)
    .filter((nome) => nome.endsWith(".sql"))
    .sort();
  const julgados = arquivos ?? todos;
  const repetidos = horariosRepetidos(todos, horarioRepetido).filter(({ arquivo }) =>
    julgados.includes(arquivo),
  );
  const doTexto = julgados.toSorted().flatMap((arquivo) => {
    const texto = readFileSync(join(pasta, arquivo), "utf8");
    if (aceitos.has(`${arquivo} ${createHash("sha256").update(texto).digest("hex")}`)) return [];
    return recusasDaMigracao(texto).map((recusa) => ({ arquivo, ...recusa }));
  });
  return [...repetidos, ...doTexto];
}

/**
 * Diz o nome de cada função dos arquivos pedidos, ou da pasta inteira. No GitHub, o mesmo aviso
 * vai para o resumo do workflow.
 */
export function avisarDasFuncoes(
  dizer: (linha: string) => void,
  pasta = PASTA,
  arquivos = readdirSync(pasta).filter((nome) => nome.endsWith(".sql")),
): void {
  const avisos = arquivos
    .toSorted()
    .flatMap((arquivo) =>
      funcoesDaMigracao(readFileSync(join(pasta, arquivo), "utf8")).map(
        ({ tipo, nome, linha }) =>
          `${arquivo}:${linha} ${tipo} ${nome}: o corpo não foi lido e precisa de revisão de gente.`,
      ),
    );
  if (!avisos.length) return;
  for (const aviso of avisos) dizer(`⚠ ${aviso}`);
  const resumo = process.env.GITHUB_STEP_SUMMARY;
  if (resumo) {
    const lista = avisos.map((aviso) => `- ${aviso}`).join("\n");
    appendFileSync(resumo, `### Funções que o comando não leu\n\n${lista}\n`);
  }
}

if (import.meta.main) {
  const pasta = resolve(process.argv[2] ?? PASTA);
  avisarDasFuncoes(console.log, pasta);
  const recusas = conferirMigracoes(pasta);
  for (const { arquivo, linha, motivo } of recusas) {
    console.error(`✖ ${arquivo}:${linha} ${motivo}`);
  }
  if (recusas.length) {
    console.error(DUAS_ETAPAS);
    process.exitCode = 1;
  } else console.log("Migrações: só mudanças aditivas.");
}
