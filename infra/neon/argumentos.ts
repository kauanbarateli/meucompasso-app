/**
 * O que o comando recebe, lido e recusado antes de ele fazer qualquer coisa. `--local` é o
 * ensaio no contêiner: não aceita nada que leve ao CLI do Neon.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Recusa } from "./cli.ts";

export type Parte = "suites" | "sono" | "uso";
const PARTES: readonly string[] = ["suites", "sono", "uso"];

/** Só algarismos, com ponto: `Number("")` é zero e `Number("abc")` faria o teto sumir. */
function numero(nome: string, texto: string, { inteiro = false, zero = false } = {}) {
  const valor = /^\d+(\.\d+)?$/.test(texto) ? Number(texto) : Number.NaN;
  // Algarismos demais viram infinito, ou um inteiro que já não é o que foi escrito.
  const exato = Number.isInteger(valor) ? Number.isSafeInteger(valor) : Number.isFinite(valor);
  if (!(exato && (zero ? valor >= 0 : valor > 0) && (!inteiro || Number.isInteger(valor)))) {
    const tipo = inteiro ? "um número inteiro" : "um número";
    throw new Recusa(`--${nome} pede ${tipo} ${zero ? "de zero para cima" : "maior que zero"}`);
  }
  return valor;
}

export const VARIAVEL_DA_ESPERA = "PR03_ESPERA_MS";

/**
 * A espera curta dos testes do comando inteiro. Sem a variável, `null`: vale a espera de sempre.
 * O comando ainda a recusa quando o CLI não é o de mentira.
 */
export function lerEsperaDeTeste(texto: string | undefined, local: boolean) {
  if (texto === undefined) return null;
  if (local) {
    throw new Recusa(
      `${VARIAVEL_DA_ESPERA} é só dos testes com o CLI de mentira, e --local não tem CLI`,
    );
  }
  if (!/^\d{1,4}$/.test(texto)) {
    throw new Recusa(`${VARIAVEL_DA_ESPERA} pede milissegundos inteiros, até 9999`);
  }
  return Number(texto);
}

/**
 * O que veio do Neon custa franquia para medir de novo: não se grava por cima, e não há opção
 * de forçar. Resultado é qualquer JSON da pasta, menos o registro de recuperação.
 */
export function recusarSaidaComResultado(pasta: string, registro: string) {
  if (!existsSync(pasta)) return;
  const resultados = readdirSync(pasta)
    .filter((nome) => nome.endsWith(".json"))
    .filter((nome) => resolve(pasta, nome) !== resolve(registro));
  if (resultados.length) {
    const quais = resultados.sort().join(", ");
    throw new Recusa(
      `a pasta ${join(pasta)} já tem resultado (${quais}): escolha outra pasta com --saida`,
    );
  }
}

export function lerArgumentos(argumentos: readonly string[], saidaPadrao: string) {
  const { values: dados } = parseArgs({
    args: [...argumentos],
    options: {
      projeto: { type: "string" },
      "nome-do-projeto": { type: "string" },
      local: { type: "boolean", default: false },
      parte: { type: "string" },
      "so-arquivo": { type: "string" },
      saida: { type: "string" },
      "so-listar": { type: "boolean", default: false },
      limpar: { type: "boolean", default: false },
      registro: { type: "string" },
      ciclos: { type: "string", default: "3" },
      "espera-s": { type: "string", default: "360" },
      pessoas: { type: "string" },
      dias: { type: "string", default: "7" },
      "teto-cu": { type: "string", default: "5" },
    },
  });
  const doNeon = [dados.projeto, dados["nome-do-projeto"], dados.registro].some(
    (valor) => valor !== undefined,
  );
  if (dados.local && (doNeon || dados["so-listar"] || dados.limpar)) {
    throw new Recusa(
      "--local não aceita --projeto, --nome-do-projeto, --registro nem opção de manutenção",
    );
  }

  const manutencao = dados.limpar
    ? ("limpar" as const)
    : dados["so-listar"]
      ? ("listar" as const)
      : null;
  // Uma ou mais, na ordem dada e na mesma branch: `suites,sono`.
  const partes = manutencao ? [] : (dados.parte ?? "").split(",");
  if (!partes.every((parte) => PARTES.includes(parte))) {
    throw new Error("Informe --parte suites, sono ou uso.");
  }
  if (!dados.local && !dados.projeto) {
    throw new Error("Informe --projeto, ou --local para o ensaio.");
  }
  const lidos = {
    local: dados.local,
    projeto: dados.projeto,
    nomeDoProjeto: dados["nome-do-projeto"],
    registro: dados.registro,
    manutencao,
    partes: partes as Parte[],
    soArquivo: dados["so-arquivo"],
    // Só a execução no Neon tem a pasta da prova como padrão: o ensaio não passa por cima dela.
    saida: dados.saida ?? (dados.local ? null : saidaPadrao),
    ciclos: numero("ciclos", dados.ciclos, { inteiro: true }),
    esperaS: numero("espera-s", dados["espera-s"]),
    pessoas:
      dados.pessoas === undefined
        ? null
        : numero("pessoas", dados.pessoas, { inteiro: true, zero: true }),
    dias: numero("dias", dados.dias, { inteiro: true }),
    tetoCu: numero("teto-cu", dados["teto-cu"]),
  };
  // Listar não escreve. O resto, no Neon, pede quem saiba o nome do projeto.
  if (!dados.local && manutencao !== "listar" && !lidos.nomeDoProjeto) {
    throw new Recusa("escrever no Neon pede --nome-do-projeto, o nome que o Neon dá ao projeto");
  }
  return lidos;
}

export type Argumentos = ReturnType<typeof lerArgumentos>;
